import { Buffer } from "node:buffer";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import {
  CUSTOMER_TEST_TMP_PREFIX,
  CustomerTestInputError,
  applyUnifiedDiff,
  cloneConsumer,
  parseCustomerTestManifest,
  planCustomerTestRuns,
  presenceIn,
  runCustomerTests,
  treeDigest,
  validateCustomerTestManifest,
  type CustomerTestResult,
} from "./customer-test.js";
import { runCli, type CliIO } from "./cli.js";
import { FETCH_PATH, FIXTURES, PINNED_FIXTURE, SCENARIO_PREFIX, buildScenario, fixtureBytes, sha256, type Json, type Scenario, type ScenarioOptions } from "./customer-test.fixtures/scenario.js";
import { fixtureCommit, fixtureGit } from "./test-support/fixture-repo.js";

const REPOSITORY_ROOT = fileURLToPath(new URL("..", import.meta.url));

const environment = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" };
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function decodeBytes(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function scenario(options: ScenarioOptions = {}): Scenario {
  const built = buildScenario(options);
  roots.push(built.root);
  return built;
}


async function runScenario(
  setup: Scenario,
  extra: { readonly currentPath?: string; readonly clock?: () => number } = {},
): Promise<CustomerTestResult> {
  const report = await runCustomerTests({
    consumer: setup.consumer,
    upstream: setup.upstream,
    manifestPaths: [setup.manifestPath],
    currentPath: extra.currentPath ?? null,
    environment,
    ...(extra.clock === undefined ? {} : { clock: extra.clock }),
  });
  expect(report.results).toHaveLength(1);
  return report.results[0] as CustomerTestResult;
}

function head(repository: string): string {
  return fixtureGit(repository, ["rev-parse", "HEAD"]);
}

function leftovers(): string[] {
  return readdirSync(tmpdir()).filter((name) => name.startsWith(CUSTOMER_TEST_TMP_PREFIX));
}

function regularFiles(root: string): string[] {
  const files: string[] = [];
  const pending = [root];
  for (let directory = pending.pop(); directory !== undefined; directory = pending.pop()) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile()) files.push(path);
    }
  }
  return files.sort();
}

function expectNeutralGitFiles(gitDirectory: string, consumer: string): void {
  const files = regularFiles(gitDirectory);
  expect(files.some((path) => path.endsWith(`${sep}config`) || path.includes(`${sep}logs${sep}`))).toBe(true);
  const consumerPaths = new Set([consumer, realpathSync(consumer)]);
  for (const file of files) {
    const bytes = readFileSync(file);
    for (const consumerPath of consumerPaths) expect(bytes.includes(Buffer.from(consumerPath)), `${file} names the real consumer`).toBe(false);
  }
}

const REAL_MANIFEST = join(REPOSITORY_ROOT, "customer-tests", "model-atlas", "registry-join.json");

function realManifest(): Json {
  return JSON.parse(readFileSync(REAL_MANIFEST, "utf8")) as Json;
}

function problemsOf(value: unknown, directoryName = "model-atlas"): Array<readonly [string, string]> {
  const result = validateCustomerTestManifest(value, { directoryName, present: presenceIn(REPOSITORY_ROOT) });
  return result.problems.map((problem) => [problem.path, problem.code] as const);
}

function edited(edit: (manifest: Json) => void): Json {
  const manifest = realManifest();
  edit(manifest);
  return manifest;
}

function mutantEntries(manifest: Json): Json[] {
  return manifest.mutant as Json[];
}

describe("customer-test manifest grammar", () => {
  it("accepts the real model-atlas manifest in this repository with no problem", () => {
    expect(validateCustomerTestManifest(realManifest(), { directoryName: "model-atlas", present: presenceIn(REPOSITORY_ROOT) })).toEqual({
      valid: true,
      problems: [],
    });
  });

  it("accepts one mutant object in place of a list, and whole placeholders as env values", () => {
    const manifest = edited((value) => {
      value.mutant = mutantEntries(value)[0];
      (value.run as Json).env = { ARTIFACT_PATH: "{artifact}", PIN: "{sha256}", PLAIN: "text" };
    });
    expect(problemsOf(manifest)).toEqual([]);
  });

  const single: ReadonlyArray<readonly [string, (manifest: Json) => void, readonly [string, string]]> = [
    ["an unknown key", (manifest) => { manifest.extra = 1; }, ["$.extra", "unknown_key"]],
    ["an unknown key inside run", (manifest) => { (manifest.run as Json).shell = true; }, ["$.run.shell", "unknown_key"]],
    ["a missing writes", (manifest) => { delete manifest.writes; }, ["$.writes", "missing_key"]],
    ["a missing expect", (manifest) => { delete manifest.expect; }, ["$.expect", "missing_key"]],
    ["a missing run key", (manifest) => { delete (manifest.run as Json).timeout_s; }, ["$.run.timeout_s", "missing_key"]],
    ["writes repo", (manifest) => { manifest.writes = "repo"; }, ["$.writes", "not_in_set"]],
    ["expect fail", (manifest) => { manifest.expect = "fail"; }, ["$.expect", "not_in_set"]],
    ["another schema", (manifest) => { manifest.schema = "customer-test/2"; }, ["$.schema", "not_in_set"]],
    ["an argv given as a string", (manifest) => { (manifest.run as Json).argv = "bun registry-join.ts"; }, ["$.run.argv", "wrong_type"]],
    ["an empty argv", (manifest) => { (manifest.run as Json).argv = []; }, ["$.run.argv", "too_few_items"]],
    [
      "a placeholder embedded inside a longer argument",
      (manifest) => { (manifest.run as Json).argv = ["bun", "x.ts", "--file={artifact}"]; },
      ["$.run.argv[2]", "placeholder_embedded"],
    ],
    [
      "a placeholder embedded inside a longer env value",
      (manifest) => { (manifest.run as Json).env = { FILE: "dir/{artifact}" }; },
      ["$.run.env.FILE", "placeholder_embedded"],
    ],
    [
      "an unknown placeholder",
      (manifest) => { (manifest.run as Json).argv = ["bun", "x.ts", "{pin}"]; },
      ["$.run.argv[2]", "placeholder_unknown"],
    ],
    [
      "a placeholder as the executable",
      (manifest) => { (manifest.run as Json).argv = ["{artifact}"]; },
      ["$.run.argv[0]", "placeholder_executable"],
    ],
    ["a .. in run.cwd", (manifest) => { (manifest.run as Json).cwd = "customer-tests/../.."; }, ["$.run.cwd", "path_not_relative"]],
    ["an absolute run.cwd", (manifest) => { (manifest.run as Json).cwd = "/tmp"; }, ["$.run.cwd", "path_not_relative"]],
    ["a run.cwd that is not in the checkout", (manifest) => { (manifest.run as Json).cwd = "no-such-directory"; }, ["$.run.cwd", "not_present"]],
    ["an absolute mutant ref", (manifest) => { mutantEntries(manifest)[0]!.ref = "/tmp/mutant.patch"; }, ["$.mutant[0].ref", "path_not_relative"]],
    ["a home mutant ref", (manifest) => { mutantEntries(manifest)[0]!.ref = "~/mutant.patch"; }, ["$.mutant[0].ref", "path_not_relative"]],
    ["a mutant ref that does not exist", (manifest) => { mutantEntries(manifest)[1]!.ref = "customer-tests/model-atlas/mutants/absent.patch"; }, ["$.mutant[1].ref", "not_present"]],
    ["a fixture with a .. segment", (manifest) => { manifest.fixture = "customer-tests/../README.md"; }, ["$.fixture", "path_not_relative"]],
    ["a fixture that does not exist", (manifest) => { manifest.fixture = "customer-tests/model-atlas/fixtures/absent.json"; }, ["$.fixture", "not_present"]],
    ["timeout_s 0", (manifest) => { (manifest.run as Json).timeout_s = 0; }, ["$.run.timeout_s", "out_of_range"]],
    ["timeout_s 601", (manifest) => { (manifest.run as Json).timeout_s = 601; }, ["$.run.timeout_s", "out_of_range"]],
    ["timeout_s as a string", (manifest) => { (manifest.run as Json).timeout_s = "60"; }, ["$.run.timeout_s", "wrong_type"]],
    ["an env value that is not a string", (manifest) => { (manifest.run as Json).env = { LIMIT: 3 }; }, ["$.run.env.LIMIT", "wrong_type"]],
    ["a mutant with expect pass", (manifest) => { mutantEntries(manifest)[0]!.expect = "pass"; }, ["$.mutant[0].expect", "not_in_set"]],
    ["run.env PATH", (manifest) => { (manifest.run as Json).env = { PATH: "/bin" }; }, ["$.run.env.PATH", "reserved_env_name"]],
    ["run.env HOME", (manifest) => { (manifest.run as Json).env = { HOME: "/home-fixture" }; }, ["$.run.env.HOME", "reserved_env_name"]],
    ["run.env TMPDIR", (manifest) => { (manifest.run as Json).env = { TMPDIR: "/tmp-fixture" }; }, ["$.run.env.TMPDIR", "reserved_env_name"]],
    ["a mutant with another kind", (manifest) => { mutantEntries(manifest)[0]!.kind = "fixture_patch"; }, ["$.mutant[0].kind", "not_in_set"]],
    ["an empty mutant list", (manifest) => { manifest.mutant = []; }, ["$.mutant", "too_few_items"]],
    ["a pin in capitals", (manifest) => { (manifest.artifact as Json).sha256 = String((manifest.artifact as Json).sha256).toUpperCase(); }, ["$.artifact.sha256", "bad_format"]],
    ["an empty artifact version", (manifest) => { (manifest.artifact as Json).version = ""; }, ["$.artifact.version", "bad_format"]],
    ["an id of the wrong form", (manifest) => { manifest.id = "mister-clean.model-atlas"; }, ["$.id", "bad_format"]],
    ["a created date of the wrong form", (manifest) => { manifest.created = "01/11/2026"; }, ["$.created", "bad_format"]],
  ];

  for (const [name, edit, expected] of single) {
    it(`reports ${name} at its path with its code`, () => {
      expect(problemsOf(edited(edit))).toEqual([expected]);
    });
  }

  it("reports a focus that differs from the manifest directory at $.focus", () => {
    const manifest = edited((value) => { value.focus = "other-atlas"; });
    expect(problemsOf(manifest)).toContainEqual(["$.focus", "focus_directory_mismatch"]);
    expect(problemsOf(realManifest(), "other-directory")).toEqual([["$.focus", "focus_directory_mismatch"]]);
  });

  it("reports an id whose focus segment is not the focus", () => {
    expect(problemsOf(edited((value) => { value.id = "mister-clean.other.1"; }))).toEqual([["$.id", "id_focus_mismatch"]]);
  });

  it("reports every problem at once, in a stable order", () => {
    const manifest = edited((value) => {
      value.extra = true;
      delete value.writes;
      (value.run as Json).timeout_s = 0;
      mutantEntries(value)[1]!.ref = "/etc/passwd";
    });
    expect(problemsOf(manifest)).toEqual([
      ["$.extra", "unknown_key"],
      ["$.writes", "missing_key"],
      ["$.run.timeout_s", "out_of_range"],
      ["$.mutant[1].ref", "path_not_relative"],
    ]);
  });

  it("refuses a fixture, a run.cwd and a mutant ref whose symlink leads outside the consumer, and accepts one that stays inside", () => {
    const setup = scenario();
    const focus = join(setup.consumer, "customer-tests", "demo");
    const outsideFile = join(setup.root, "outside.patch");
    const outsideFixture = join(setup.root, "outside.json");
    const outsideDirectory = join(setup.root, "outside-directory");
    copyFileSync(join(FIXTURES, "field-change.patch"), outsideFile);
    copyFileSync(join(FIXTURES, PINNED_FIXTURE), outsideFixture);
    mkdirSync(outsideDirectory);
    symlinkSync(outsideFile, join(focus, "mutants", "outside.patch"));
    symlinkSync("field-change.patch", join(focus, "mutants", "inside.patch"));
    symlinkSync(outsideFixture, join(focus, "fixtures", "outside.json"));
    symlinkSync(outsideDirectory, join(focus, "outside-directory"));
    const context = { directoryName: "demo", present: presenceIn(setup.consumer) };
    expect(validateCustomerTestManifest(setup.manifest, context).problems).toEqual([]);
    const linked = {
      ...setup.manifest,
      fixture: "customer-tests/demo/fixtures/outside.json",
      run: { ...(setup.manifest.run as Json), cwd: "customer-tests/demo/outside-directory" },
      mutant: [
        { kind: "artifact_patch", ref: "customer-tests/demo/mutants/outside.patch", expect: "fail" },
        { kind: "artifact_patch", ref: "customer-tests/demo/mutants/inside.patch", expect: "fail" },
      ],
    };
    expect(validateCustomerTestManifest(linked, context).problems.map((problem) => [problem.path, problem.code])).toEqual([
      ["$.run.cwd", "path_outside_checkout"],
      ["$.mutant[0].ref", "path_outside_checkout"],
      ["$.fixture", "path_outside_checkout"],
    ]);
  });

  it("refuses a value that is not an object", () => {
    expect(problemsOf([])).toEqual([["$", "wrong_type"]]);
    expect(problemsOf(null)).toEqual([["$", "wrong_type"]]);
  });
});

describe("customer-test run planning", () => {
  const manifest = parseCustomerTestManifest(
    edited((value) => {
      (value.run as Json).env = { ARTIFACT_PATH: "{artifact}", PIN: "{sha256}", MODE: "strict" };
    }),
  );
  const pinned = new Uint8Array(readFileSync(join(REPOSITORY_ROOT, manifest.fixture as string)));

  function plan(overrides: { readonly pinnedBytes?: Uint8Array; readonly currentBytes?: Uint8Array | null; readonly patches?: ReadonlyMap<string, string> } = {}) {
    return planCustomerTestRuns({
      manifest,
      pinnedBytes: overrides.pinnedBytes ?? pinned,
      currentBytes: overrides.currentBytes === undefined ? new Uint8Array([123, 125]) : overrides.currentBytes,
      currentName: "exports/model-atlas.export.json",
      patches: overrides.patches ?? new Map(manifest.mutants.map((entry) => [entry.ref, readFileSync(join(REPOSITORY_ROOT, entry.ref), "utf8")] as const)),
      workRoot: "/work",
      environment: { PATH: "/bin", HOME: "/home-fixture" },
    });
  }

  it("expands {artifact} and {sha256} on the pinned run and drops {sha256} on every other run", () => {
    const planned = plan();
    expect(planned.refusal).toBeNull();
    const run = planned.pinned!;
    expect(run.argv).toEqual(["bun", "customer-tests/model-atlas/registry-join.ts", run.artifactPath, manifest.artifact.sha256]);
    expect(run.env).toEqual({ PATH: "/bin", HOME: "/home-fixture", TMPDIR: `${run.directory}/tmp`, ARTIFACT_PATH: run.artifactPath, PIN: manifest.artifact.sha256, MODE: "strict" });
    for (const other of [planned.current!, planned.neutralControl!, ...planned.mutants.map((entry) => entry.run!)]) {
      expect(other.argv).toEqual(["bun", "customer-tests/model-atlas/registry-join.ts", other.artifactPath]);
      expect(other.env.PIN).toBe("");
      expect(other.env.ARTIFACT_PATH).toBe(other.artifactPath);
    }
  });

  it("gives every run its own directory and the neutral control the pinned bytes plus one LF", () => {
    const planned = plan();
    const runs = [planned.pinned!, planned.current!, planned.neutralControl!, ...planned.mutants.map((entry) => entry.run!)];
    expect(new Set(runs.map((entry) => entry.directory)).size).toBe(runs.length);
    expect(Buffer.from(planned.neutralControl!.bytes)).toEqual(Buffer.concat([Buffer.from(pinned), Buffer.from("\n")]));
    expect(Buffer.from(planned.pinned!.bytes)).toEqual(Buffer.from(pinned));
  });

  it("applies each patch to the pinned bytes and plans no current run when upstream has none", () => {
    const planned = plan({ currentBytes: null });
    expect(planned.current).toBeNull();
    expect(planned.mutants).toHaveLength(mutantEntries(realManifest()).length);
    for (const entry of planned.mutants) expect(Buffer.from(entry.run!.bytes)).not.toEqual(Buffer.from(pinned));
  });

  it("plans nothing when the pinned bytes do not match the pin", () => {
    const changed = new Uint8Array(pinned);
    changed[0] = 32;
    const planned = plan({ pinnedBytes: changed });
    expect(planned.refusal).toBe("pinned_sha_mismatch");
    expect(planned.pinned).toBeNull();
    expect(planned.mutants.every((entry) => entry.run === null)).toBe(true);
  });

  it("plans nothing when a patch does not apply", () => {
    const planned = plan({ patches: new Map(manifest.mutants.map((entry) => [entry.ref, "@@ -1,1 +1,1 @@\n-nothing\n+else\n"] as const)) });
    expect(planned.refusal).toBe("mutant_not_applicable");
    expect(planned.pinned).toBeNull();
  });

  it("applies the real model-atlas mutant patches to the real fixture", () => {
    for (const entry of plan().mutants) expect(entry.reason).toBeNull();
  });
});

describe("customer-test run", () => {
  it("passes on both mains and records both commits", async () => {
    const setup = scenario();
    let tick = 0;
    const result = await runScenario(setup, { clock: () => (tick += 5) });
    expect(result).toEqual({
      schema: "mister-clean.customer-test-result/1",
      id: "consumer.demo.1",
      consumer_commit: head(setup.consumer),
      upstream_commit: head(setup.upstream),
      current_path: FETCH_PATH,
      pass_pinned: true,
      pass_current: true,
      neutral_control_pass: true,
      mutants: [{ ref: "customer-tests/demo/mutants/field-change.patch", red: true, exit: 1 }],
      exit: { pinned: 0, current: 0, neutral_control: 0 },
      duration_ms: 5,
      refusal: null,
      pass: true,
    });
    expect(result.consumer_commit).toMatch(/^[0-9a-f]{40}$/u);
    expect(result.upstream_commit).toMatch(/^[0-9a-f]{40}$/u);
  });

  it("refuses a pinned fixture with one changed byte, and runs nothing", async () => {
    const argvLog = join(mkdtempSync(join(tmpdir(), SCENARIO_PREFIX)), "argv.log");
    roots.push(dirname(argvLog));
    const setup = scenario({
      env: { ARGV_LOG: argvLog },
      pinnedEdit: (bytes) => {
        const changed = Buffer.from(bytes);
        changed[changed.indexOf(Buffer.from("alpha"))] = "A".charCodeAt(0);
        return changed;
      },
    });
    const result = await runScenario(setup);
    expect(result.refusal).toBe("pinned_sha_mismatch");
    expect(result.pass).toBe(false);
    expect(result.pass_pinned).toBe(false);
    expect(result.pass_current).toBe(false);
    expect(result.exit).toEqual({ pinned: null, current: null, neutral_control: null });
    expect(result.mutants).toEqual([{ ref: "customer-tests/demo/mutants/field-change.patch", red: false, exit: null }]);
    expect(existsSync(argvLog)).toBe(false);
  });

  it("fails the current run, not the pinned run, when upstream breaks the checked field", async () => {
    const result = await runScenario(scenario({ upstream: "demo.export-2-broken.json" }));
    expect(result.pass_pinned).toBe(true);
    expect(result.pass_current).toBe(false);
    expect(result.exit.current).toBe(1);
    expect(result.neutral_control_pass).toBe(true);
    expect(result.refusal).toBeNull();
    expect(result.pass).toBe(false);
  });

  it("passes when upstream's current artifact differs from the pin by an additive field", async () => {
    const setup = scenario({ upstream: "demo.export-2.json" });
    expect(sha256(fixtureBytes("demo.export-2.json"))).not.toBe(setup.pin);
    expect((await runScenario(setup)).pass).toBe(true);
  });

  it("reads the upstream file named by --current-path", async () => {
    const setup = scenario({ upstreamExtra: { "other/broken.json": "demo.export-2-broken.json", "other/good.json": "demo.export-2.json" } });
    const named = await runScenario(setup, { currentPath: "other/broken.json" });
    expect(named.current_path).toBe("other/broken.json");
    expect(named.pass_current).toBe(false);
    expect(named.pass).toBe(false);
    const good = await runScenario(setup, { currentPath: "other/good.json" });
    expect(good.current_path).toBe("other/good.json");
    expect(good.pass).toBe(true);
  });

  it("fails the current run, with no refusal, when upstream no longer holds the artifact", async () => {
    const result = await runScenario(scenario(), { currentPath: "exports/gone.json" });
    expect(result.pass_current).toBe(false);
    expect(result.exit.current).toBeNull();
    expect(result.refusal).toBeNull();
    expect(result.pass).toBe(false);
  });

  it("refuses a consumer that is not on main, and runs nothing", async () => {
    const argvLog = join(mkdtempSync(join(tmpdir(), SCENARIO_PREFIX)), "argv.log");
    roots.push(dirname(argvLog));
    const setup = scenario({ env: { ARGV_LOG: argvLog } });
    fixtureGit(setup.consumer, ["checkout", "-q", "-b", "feature"]);
    writeFileSync(join(setup.consumer, "feature.txt"), "feature\n");
    fixtureCommit(setup.consumer, "feature");
    const result = await runScenario(setup);
    expect(result.refusal).toBe("consumer_not_on_main");
    expect(result.consumer_commit).toBe(head(setup.consumer));
    expect(result.pass).toBe(false);
    expect(existsSync(argvLog)).toBe(false);
  });

  it("refuses a consumer with an uncommitted change, and runs nothing", async () => {
    const argvLog = join(mkdtempSync(join(tmpdir(), SCENARIO_PREFIX)), "argv.log");
    roots.push(dirname(argvLog));
    const setup = scenario({ env: { ARGV_LOG: argvLog } });
    writeFileSync(join(setup.consumer, "customer-tests", "demo", "check-levels.ts"), "process.exit(0);\n");
    const result = await runScenario(setup);
    expect(result.refusal).toBe("consumer_dirty");
    expect(result.pass).toBe(false);
    expect(existsSync(argvLog)).toBe(false);
  });

  it("refuses a consumer with an untracked file", async () => {
    const setup = scenario();
    writeFileSync(join(setup.consumer, "untracked.txt"), "x\n");
    expect((await runScenario(setup)).refusal).toBe("consumer_dirty");
  });

  it("summarizes tests, passed, failed and refused over several manifests", async () => {
    const setup = scenario({ upstreamExtra: { "other/broken.json": "demo.export-2-broken.json" } });
    const directory = join(setup.consumer, "customer-tests", "demo");
    copyFileSync(join(FIXTURES, "unchecked-field.patch"), join(directory, "mutants", "unchecked-field.patch"));
    const variants: Array<readonly [string, Json]> = [
      ["consumer.demo.2", {}],
      ["consumer.demo.3", { artifact: { ...(setup.manifest.artifact as Json), fetch: "other/broken.json" } }],
      ["consumer.demo.4", { mutant: [{ kind: "artifact_patch", ref: "customer-tests/demo/mutants/unchecked-field.patch", expect: "fail" }] }],
    ];
    for (const [id, change] of variants) {
      writeFileSync(join(directory, `${id}.json`), `${JSON.stringify({ ...setup.manifest, id, ...change }, null, 2)}\n`);
    }
    fixtureCommit(setup.consumer, "more manifests");
    const report = await runCustomerTests({
      consumer: setup.consumer,
      upstream: setup.upstream,
      manifestPaths: [setup.manifestPath, ...variants.map(([id]) => join(directory, `${id}.json`))],
      currentPath: null,
      environment,
    });
    expect(report.results.map((entry) => [entry.id, entry.pass, entry.refusal])).toEqual([
      ["consumer.demo.1", true, null],
      ["consumer.demo.2", true, null],
      ["consumer.demo.3", false, null],
      ["consumer.demo.4", false, "mutant_not_red"],
    ]);
    expect(report.summary).toEqual({ schema: "mister-clean.customer-test-summary/1", tests: 4, passed: 2, failed: 1, refused: 1 });
  });
});

describe("customer-test mutant", () => {
  it("is red on the changed field and receives no sha256 argument", async () => {
    const directory = mkdtempSync(join(tmpdir(), SCENARIO_PREFIX));
    roots.push(directory);
    const argvLog = join(directory, "argv.log");
    const setup = scenario({ env: { ARGV_LOG: argvLog } });
    const result = await runScenario(setup);
    expect(result.mutants).toEqual([{ ref: "customer-tests/demo/mutants/field-change.patch", red: true, exit: 1 }]);
    const received = readFileSync(argvLog, "utf8")
      .split("\n")
      .filter((line) => line.length > 0)
      .map((line) => JSON.parse(line) as string[]);
    expect(received.map((args) => args.length)).toEqual([2, 1, 1, 1]);
    expect(received[0]![1]).toBe(setup.pin);
    for (const args of received.slice(1)) expect(args).not.toContain(setup.pin);
  });

  it("that changes only an unchecked field is not red", async () => {
    const result = await runScenario(scenario({ mutants: ["unchecked-field.patch"] }));
    expect(result.refusal).toBe("mutant_not_red");
    expect(result.mutants).toEqual([{ ref: "customer-tests/demo/mutants/unchecked-field.patch", red: false, exit: 0 }]);
    expect(result.pass).toBe(false);
  });

  it("whose context does not match is not applicable", async () => {
    const result = await runScenario(scenario({ mutants: ["context-mismatch.patch"] }));
    expect(result.refusal).toBe("mutant_not_applicable");
    expect(result.pass).toBe(false);
    expect(result.exit).toEqual({ pinned: null, current: null, neutral_control: null });
  });

  it("whose hunk sits at the wrong line is not applicable, with no offset search", async () => {
    const result = await runScenario(scenario({ mutants: ["shifted-hunk.patch"] }));
    expect(result.refusal).toBe("mutant_not_applicable");
    expect(result.pass).toBe(false);
  });

  it("does not hide a test that reads the hash: the neutral control fails", async () => {
    const result = await runScenario(
      scenario({
        script: "hash-reader.ts",
        argv: ["bun", "customer-tests/demo/hash-reader.ts", "{artifact}"],
        upstream: PINNED_FIXTURE,
      }),
    );
    expect(result.pass_pinned).toBe(true);
    expect(result.pass_current).toBe(true);
    expect(result.neutral_control_pass).toBe(false);
    expect(result.exit.neutral_control).toBe(1);
    expect(result.refusal).toBe("hash_sensitive");
    expect(result.pass).toBe(false);
  });

  it("whose executable does not exist is an ordinary failure, never hash_sensitive", async () => {
    const result = await runScenario(scenario({ argv: ["no-such-executable-for-customer-test", "{artifact}"] }));
    expect(result.refusal).toBeNull();
    expect(result.pass).toBe(false);
    expect(result.pass_pinned).toBe(false);
    expect(result.neutral_control_pass).toBe(false);
    expect(result.exit).toEqual({ pinned: null, current: null, neutral_control: null });
    expect(result.mutants).toEqual([{ ref: "customer-tests/demo/mutants/field-change.patch", red: false, exit: null }]);
  });

  it("list of two reports both, each on its own content", async () => {
    const result = await runScenario(scenario({ mutants: ["field-change.patch", "unchecked-field.patch"] }));
    expect(result.mutants).toEqual([
      { ref: "customer-tests/demo/mutants/field-change.patch", red: true, exit: 1 },
      { ref: "customer-tests/demo/mutants/unchecked-field.patch", red: false, exit: 0 },
    ]);
    expect(result.refusal).toBe("mutant_not_red");
  });

  it("patch applier changes only the lines the hunk names, and keeps the final newline", () => {
    const original = fixtureBytes(PINNED_FIXTURE);
    const outcome = applyUnifiedDiff(original, readFileSync(join(FIXTURES, "field-change.patch"), "utf8"));
    expect(outcome.applied).toBe(true);
    if (!outcome.applied) return;
    const before = decodeBytes(original).split("\n");
    const after = decodeBytes(outcome.bytes).split("\n");
    expect(after).toHaveLength(before.length);
    const differing = before.map((line, index) => (line === after[index] ? -1 : index)).filter((index) => index >= 0);
    expect(differing).toEqual([11]);
    expect(after[11]).toBe('      "leve": "high",');
  });

  it("patch applier refuses a malformed patch, a truncated hunk and a count that does not fit", () => {
    const original = fixtureBytes(PINNED_FIXTURE);
    const header = "--- a/x\n+++ b/x\n";
    expect(applyUnifiedDiff(original, "no hunk here\n")).toEqual({ applied: false, reason: "the patch has no hunk" });
    expect(applyUnifiedDiff(original, `${header}@@ -1,2 +1,2 @@\n {\n`).applied).toBe(false);
    expect(applyUnifiedDiff(original, `${header}@@ -1,1 +1,1 @@\n {\n-extra\n`).applied).toBe(false);
    expect(applyUnifiedDiff(original, `${header}@@ -900,1 +900,1 @@\n-x\n+y\n`).applied).toBe(false);
  });

  it("patch applier refuses a target that is not UTF-8", () => {
    expect(applyUnifiedDiff(new Uint8Array([0xff, 0xfe]), "@@ -1,1 +1,1 @@\n-a\n+b\n")).toEqual({ applied: false, reason: "the artifact is not valid UTF-8" });
  });
});

describe("customer-test containment", () => {
  it("runs the test from a clone outside the real consumer, and the clone names no remote", async () => {
    const directory = mkdtempSync(join(tmpdir(), SCENARIO_PREFIX));
    roots.push(directory);
    const reportFile = join(directory, "report.json");
    const setup = scenario({
      script: "report-location.ts",
      argv: ["bun", "customer-tests/demo/report-location.ts", "{artifact}"],
      env: { REPORT_FILE: reportFile },
    });
    const result = await runScenario(setup);
    expect(result.refusal).toBeNull();
    expect(result.pass).toBe(true);
    const report = JSON.parse(readFileSync(reportFile, "utf8")) as { cwd: string; gitConfig: string };
    const consumer = realpathSync(setup.consumer);
    expect(report.cwd).not.toBe(consumer);
    expect(report.cwd.startsWith(`${consumer}${sep}`)).toBe(false);
    expect(report.cwd.startsWith(`${realpathSync(tmpdir())}${sep}`)).toBe(true);
    expect(report.gitConfig).toContain("[core]");
    expect(report.gitConfig).not.toContain("[remote");
  });

  it("lets a test write .git, an ignored path and a transient file relative to its working directory without touching the real consumer", async () => {
    const setup = scenario({
      script: "write-relative.ts",
      argv: ["bun", "customer-tests/demo/write-relative.ts", "{artifact}"],
      files: { ".gitignore": "ignored/\n" },
    });
    const result = await runScenario(setup);
    expect(result.refusal).toBeNull();
    expect(result.pass).toBe(true);
    for (const path of [".git/qa-pwned", "ignored/pwned.txt", "ignored", "stray.txt"]) {
      expect(existsSync(join(setup.consumer, path))).toBe(false);
    }
  });

  const absoluteWrites: ReadonlyArray<readonly [string, string, (consumer: string) => boolean]> = [
    ["a new file under the consumer's .git", "git-file", (consumer) => existsSync(join(consumer, ".git", "qa-pwned"))],
    ["a new file under a gitignored path", "ignored-file", (consumer) => existsSync(join(consumer, "ignored", "pwned.txt"))],
    ["a new empty directory under the consumer's .git", "git-directory", (consumer) => existsSync(join(consumer, ".git", "qa-empty"))],
    ["changed bytes in a tracked file", "tracked-bytes", (consumer) => readFileSync(join(consumer, "tracked.txt"), "utf8") === "changed by a customer test\n"],
    ["a changed permission bit on a tracked file", "tracked-mode", (consumer) => (statSync(join(consumer, "tracked.txt")).mode & 0o111) !== 0],
  ];

  for (const [name, mode, happened] of absoluteWrites) {
    it(`refuses a test given the real consumer's path that makes ${name}`, async () => {
      const setup = scenario({
        script: "write-absolute.ts",
        argv: ["bun", "customer-tests/demo/write-absolute.ts", mode, "{artifact}"],
        envFor: (consumer) => ({ CONSUMER_ROOT: consumer }),
        files: { ".gitignore": "ignored/\n", "tracked.txt": "tracked\n" },
      });
      const result = await runScenario(setup);
      expect(result.refusal).toBe("wrote_outside_temp");
      expect(result.pass).toBe(false);
      expect(happened(setup.consumer)).toBe(true);
    });
  }

  it("does not detect a file created and deleted in the real consumer within one run: the recorded limitation", async () => {
    const setup = scenario({
      script: "write-absolute.ts",
      argv: ["bun", "customer-tests/demo/write-absolute.ts", "transient", "{artifact}"],
      envFor: (consumer) => ({ CONSUMER_ROOT: consumer }),
    });
    const result = await runScenario(setup);
    expect(result.refusal).toBeNull();
    expect(result.pass).toBe(true);
    expect(existsSync(join(setup.consumer, "stray.txt"))).toBe(false);
  });

  it("kills a test that sleeps past timeout_s, and its process is gone afterwards", async () => {
    const directory = mkdtempSync(join(tmpdir(), SCENARIO_PREFIX));
    roots.push(directory);
    const pidFile = join(directory, "pid");
    const setup = scenario({
      script: "sleep-past-deadline.ts",
      argv: ["bun", "customer-tests/demo/sleep-past-deadline.ts"],
      env: { PID_FILE: pidFile },
      timeoutSeconds: 1,
    });
    let pid = 0;
    try {
      const result = await runScenario(setup);
      pid = Number(readFileSync(pidFile, "utf8"));
      expect(result.refusal).toBe("timeout");
      expect(result.pass).toBe(false);
      expect(result.pass_pinned).toBe(false);
      expect(result.exit.pinned).toBeNull();
      expect(Number.isInteger(pid) && pid > 0).toBe(true);
      expect(() => process.kill(pid, 0)).toThrow(/ESRCH/u);
    } finally {
      if (pid > 0) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          pid = 0;
        }
      }
    }
  });

  it("gives the test only PATH, HOME, TMPDIR and its run.env", async () => {
    const directory = mkdtempSync(join(tmpdir(), SCENARIO_PREFIX));
    roots.push(directory);
    const dump = join(directory, "environment.json");
    process.env.CUSTOMER_TEST_LEAK = "must not reach the test";
    try {
      const setup = scenario({ script: "print-environment.ts", argv: ["bun", "customer-tests/demo/print-environment.ts"], env: { ENV_FILE: dump, EXTRA: "one" } });
      await runScenario(setup);
    } finally {
      delete process.env.CUSTOMER_TEST_LEAK;
    }
    expect(JSON.parse(readFileSync(dump, "utf8"))).toEqual(["ENV_FILE", "EXTRA", "HOME", "PATH", "TMPDIR"]);
  });

  it("removes every temporary directory after a passing, a failing and a timed-out run", async () => {
    const before = leftovers();
    expect((await runScenario(scenario())).pass).toBe(true);
    expect((await runScenario(scenario({ upstream: "demo.export-2-broken.json" }))).pass).toBe(false);
    const directory = mkdtempSync(join(tmpdir(), SCENARIO_PREFIX));
    roots.push(directory);
    const pidFile = join(directory, "pid");
    let pid = 0;
    try {
      const slow = await runScenario(
        scenario({ script: "sleep-past-deadline.ts", argv: ["bun", "customer-tests/demo/sleep-past-deadline.ts"], env: { PID_FILE: pidFile }, timeoutSeconds: 1 }),
      );
      pid = Number(readFileSync(pidFile, "utf8"));
      expect(slow.refusal).toBe("timeout");
    } finally {
      if (pid > 0) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          pid = 0;
        }
      }
    }
    expect(leftovers()).toEqual(before);
  });

  it("digests a tree so that a new file under .git, a new file under a gitignored path, a new empty directory, a permission change and a symlink retarget each change it", () => {
    const setup = scenario({ files: { ".gitignore": "ignored/\n", "tracked.txt": "tracked\n" } });
    const seen = [treeDigest(setup.consumer)];
    const change = (apply: () => void): void => {
      apply();
      const next = treeDigest(setup.consumer);
      expect(seen).not.toContain(next);
      seen.push(next);
    };
    change(() => writeFileSync(join(setup.consumer, ".git", "qa-pwned"), "x\n"));
    mkdirSync(join(setup.consumer, "ignored"));
    change(() => writeFileSync(join(setup.consumer, "ignored", "pwned.txt"), "x\n"));
    change(() => mkdirSync(join(setup.consumer, "empty")));
    change(() => chmodSync(join(setup.consumer, "tracked.txt"), 0o755));
    change(() => symlinkSync("tracked.txt", join(setup.consumer, "link")));
    change(() => {
      rmSync(join(setup.consumer, "link"));
      symlinkSync("ignored", join(setup.consumer, "link"));
    });
    change(() => writeFileSync(join(setup.consumer, "tracked.txt"), "changed\n"));
  });

  it("digests the same tree to the same value, ignoring times, following no symlink and calling no git", () => {
    const directory = mkdtempSync(join(tmpdir(), SCENARIO_PREFIX));
    roots.push(directory);
    const tree = join(directory, "tree");
    const outside = join(directory, "outside");
    mkdirSync(join(tree, "nested"), { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(tree, "nested", "file.txt"), "one\n");
    writeFileSync(join(outside, "file.txt"), "outside one\n");
    symlinkSync(outside, join(tree, "leads-outside"));
    const first = treeDigest(tree);
    expect(first).toMatch(/^[0-9a-f]{64}$/u);
    expect(treeDigest(tree)).toBe(first);
    utimesSync(join(tree, "nested", "file.txt"), new Date(0), new Date(1000));
    utimesSync(join(tree, "nested"), new Date(0), new Date(1000));
    expect(treeDigest(tree)).toBe(first);
    writeFileSync(join(outside, "file.txt"), "outside two\n");
    expect(treeDigest(tree)).toBe(first);
  });

  it("leaves the digest of the real consumer unchanged after a passing run whose test only reads", async () => {
    const setup = scenario();
    const before = treeDigest(setup.consumer);
    const result = await runScenario(setup);
    expect(result.pass).toBe(true);
    expect(treeDigest(setup.consumer)).toBe(before);
  });
});

describe("customer-test neutral clone", () => {
  it("finds neither consumer path form in any regular file under the clone's .git", () => {
    const setup = scenario();
    const clone = join(setup.root, "direct-clone");
    expect(cloneConsumer(setup.consumer, head(setup.consumer), clone)).toBe(true);
    expectNeutralGitFiles(join(clone, ".git"), setup.consumer);
  });

  it("lets a child copy its own git metadata without receiving or copying the consumer path", async () => {
    const directory = mkdtempSync(join(tmpdir(), SCENARIO_PREFIX));
    roots.push(directory);
    const copiedGit = join(directory, "copied-git");
    const setup = scenario({
      script: "copy-git.test-fixture.ts",
      argv: ["bun", "customer-tests/demo/copy-git.test-fixture.ts", "{artifact}"],
      env: { GIT_COPY: copiedGit },
    });
    const result = await runScenario(setup);
    expect(result.refusal).toBeNull();
    expect(result.pass).toBe(true);
    expectNeutralGitFiles(copiedGit, setup.consumer);
  });

  it("keeps the clone HEAD at consumer_commit and removes every remote", () => {
    const setup = scenario();
    const clone = join(setup.root, "head-clone");
    const consumerCommit = head(setup.consumer);
    expect(cloneConsumer(setup.consumer, consumerCommit, clone)).toBe(true);
    expect(head(clone)).toBe(consumerCommit);
    expect(fixtureGit(clone, ["remote"])).toBe("");
  });

  it("returns exit 2 for a neutralisation failure and never runs the customer child", async () => {
    const directory = mkdtempSync(join(tmpdir(), SCENARIO_PREFIX));
    roots.push(directory);
    const argvLog = join(directory, "argv.log");
    const setup = scenario({ env: { ARGV_LOG: argvLog } });
    const shimDirectory = join(directory, "git-shim");
    mkdirSync(shimDirectory);
    writeFileSync(join(shimDirectory, "git"), "#!/bin/sh\nfor argument in \"$@\"; do\n  if [ \"$argument\" = \"reflog\" ]; then\n    printf '%s\\n' 'injected reflog failure' >&2\n    exit 1\n  fi\ndone\nexec /usr/bin/git \"$@\"\n", { mode: 0o755 });
    const previousPath = process.env.PATH;
    let inputError: unknown;
    let exit: number | undefined;
    const stderr: string[] = [];
    try {
      process.env.PATH = `${shimDirectory}:${previousPath ?? ""}`;
      try {
        await runScenario(setup);
      } catch (error) {
        inputError = error;
      }
      const io: CliIO = { stdout: () => {}, stderr: (line) => { stderr.push(line); } };
      exit = await runCli(["customer-test", "run", "--consumer", setup.consumer, "--upstream", setup.upstream, "--focus", "demo", "--out", join(directory, "result.jsonl")], io);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
    }
    expect(inputError).toBeInstanceOf(CustomerTestInputError);
    expect((inputError as Error).message).toContain("reflog");
    expect((inputError as Error).message).toContain("injected reflog failure");
    expect(exit).toBe(2);
    expect(stderr.join("\n")).toContain("injected reflog failure");
    expect(existsSync(argvLog)).toBe(false);
  });
});

describe("customer-test consumer spelling", () => {
  const plantedName = "qa-source";

  function plantSourceRecord(consumer: string, content: string): void {
    const infoDirectory = join(consumer, ".git", "objects", "info");
    mkdirSync(infoDirectory, { recursive: true });
    writeFileSync(join(infoDirectory, plantedName), `${content}\n`);
  }

  async function expectSpellingRefused(consumerSpelling: string, plantedContent: string): Promise<void> {
    const directory = mkdtempSync(join(tmpdir(), SCENARIO_PREFIX));
    roots.push(directory);
    const argvLog = join(directory, "argv.log");
    const setup = scenario({ env: { ARGV_LOG: argvLog } });
    const passed = consumerSpelling.replace("<parent>", dirname(setup.consumer)).replace("<name>", basename(setup.consumer));
    const planted = plantedContent.replace("<parent>", dirname(setup.consumer)).replace("<name>", basename(setup.consumer));
    plantSourceRecord(setup.consumer, planted);

    let inputError: unknown;
    try {
      await runCustomerTests({
        consumer: passed,
        upstream: setup.upstream,
        manifestPaths: [setup.manifestPath],
        currentPath: null,
        environment,
      });
    } catch (error) {
      inputError = error;
    }

    const stderr: string[] = [];
    const io: CliIO = { stdout: () => {}, stderr: (line) => { stderr.push(line); } };
    const exit = await runCli(
      ["customer-test", "run", "--consumer", passed, "--upstream", setup.upstream, "--focus", "demo", "--out", join(directory, "result.jsonl"), "--json"],
      io,
    );

    expect(inputError).toBeInstanceOf(CustomerTestInputError);
    expect((inputError as Error).message).toContain(join("clone", ".git", "objects", "info", plantedName));
    expect((inputError as Error).message).toContain("names the real consumer");
    expect(exit).toBe(2);
    expect(stderr.join("\n")).toContain(join("clone", ".git", "objects", "info", plantedName));
    expect(stderr.join("\n")).toContain("names the real consumer");
    expect(existsSync(argvLog)).toBe(false);
  }

  it("(a) refuses a consumer whose .git/objects/info file names the absolute ./ spelling passed to --consumer", async () => {
    await expectSpellingRefused("<parent>/./<name>", "<parent>/./<name>");
  });

  it("(b) refuses a consumer whose .git/objects/info file names the absolute // spelling passed to --consumer", async () => {
    await expectSpellingRefused("<parent>//<name>", "<parent>//<name>");
  });

  it("(c) refuses a consumer passed with ./ and a trailing slash when the planted file omits the trailing slash", async () => {
    await expectSpellingRefused("<parent>/./<name>/", "<parent>/./<name>");
  });

  it("(d) refuses a relative --consumer before any clone directory is created and runs no child", async () => {
    const directory = mkdtempSync(join(tmpdir(), SCENARIO_PREFIX));
    roots.push(directory);
    const argvLog = join(directory, "argv.log");
    const gitLog = join(directory, "git.log");
    const setup = scenario({ env: { ARGV_LOG: argvLog } });
    const relativeConsumer = relative(process.cwd(), setup.consumer);
    expect(isAbsolute(relativeConsumer)).toBe(false);
    expect(realpathSync(relativeConsumer)).toBe(realpathSync(setup.consumer));

    const shimDirectory = join(directory, "git-shim");
    mkdirSync(shimDirectory);
    const quotedGitLog = `'${gitLog.replace(/'/gu, "'\\''")}'`;
    writeFileSync(
      join(shimDirectory, "git"),
      `#!/bin/sh\nfor argument in "$@"; do\n  if [ "$argument" = "clone" ]; then\n    printf 'clone\\n' >> ${quotedGitLog}\n  fi\ndone\nexec /usr/bin/git "$@"\n`,
      { mode: 0o755 },
    );

    const previousPath = process.env.PATH;
    const beforeLeftovers = leftovers();
    let inputError: unknown;
    let exit: number | undefined;
    const stderr: string[] = [];
    try {
      process.env.PATH = `${shimDirectory}:${previousPath ?? ""}`;
      try {
        await runCustomerTests({
          consumer: relativeConsumer,
          upstream: setup.upstream,
          manifestPaths: [setup.manifestPath],
          currentPath: null,
          environment,
        });
      } catch (error) {
        inputError = error;
      }
      const io: CliIO = { stdout: () => {}, stderr: (line) => { stderr.push(line); } };
      exit = await runCli(
        ["customer-test", "run", "--consumer", relativeConsumer, "--upstream", setup.upstream, "--focus", "demo", "--out", join(directory, "result.jsonl"), "--json"],
        io,
      );
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
    }

    expect(inputError).toBeInstanceOf(CustomerTestInputError);
    expect((inputError as Error).message).toContain(relativeConsumer);
    expect((inputError as Error).message).toContain("absolute path");
    expect(exit).toBe(2);
    expect(stderr.join("\n")).toContain(relativeConsumer);
    expect(stderr.join("\n")).toContain("absolute path");
    expect(existsSync(gitLog)).toBe(false);
    expect(existsSync(argvLog)).toBe(false);
    expect(leftovers()).toEqual(beforeLeftovers);
  });

  it("(e) passes with refusal null for the canonical absolute consumer without the planted file", async () => {
    const directory = mkdtempSync(join(tmpdir(), SCENARIO_PREFIX));
    roots.push(directory);
    const argvLog = join(directory, "argv.log");
    const outFile = join(directory, "result.jsonl");
    const setup = scenario({ env: { ARGV_LOG: argvLog } });
    const canonicalConsumer = realpathSync(setup.consumer);
    const stdout: string[] = [];
    const io: CliIO = { stdout: (line) => { stdout.push(line); }, stderr: () => {} };
    const exit = await runCli(
      ["customer-test", "run", "--consumer", canonicalConsumer, "--upstream", setup.upstream, "--focus", "demo", "--out", outFile, "--json"],
      io,
    );
    expect(exit).toBe(0);
    const result = JSON.parse(stdout[0] as string) as CustomerTestResult;
    expect(result.pass).toBe(true);
    expect(result.refusal).toBeNull();
    expect(existsSync(argvLog)).toBe(true);
  });
});
