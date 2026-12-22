import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { PLACEHOLDER_ARTIFACT, PLACEHOLDER_SHA256, type CustomerTestManifest } from "../src/customer-test.js";
import {
  CUSTOMER_TESTS_MANIFEST_PATH,
  CUSTOMER_TESTS_README_COMMAND,
  CUSTOMER_TESTS_README_PATH,
  checkCustomerTestsReadme,
  customerTestsReadmeDifference,
  customerTestsReadmeProblems,
  decodeCustomerTestsReadmeFixture,
  renderCustomerTestsReadme,
  writeCustomerTestsReadme,
  type CustomerTestsReadmeFixture,
  type CustomerTestsReadmeFixtureRead,
} from "./generate_customer_tests_readme.js";

const scratch: string[] = [];
const baseFixture = fixtureFor("2027.01.02-10");
const olderFixture = fixtureFor("2026.12.31-2");
const laterFixture = fixtureFor("2027.02.03-11");

function fixtureFor(version: string): CustomerTestsReadmeFixture {
  const match = /^(\d{4})\.(\d{2})\.(\d{2})-(\d+)$/u.exec(version);
  if (match === null) throw new Error(`bad test fixture version ${version}`);
  const date = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    text: `${match[1]}-${match[2]}-${match[3]}`,
  };
  return {
    path: `customer-tests/model-atlas/fixtures/model-atlas.export-${version}.json`,
    schema: "model-atlas.export/2",
    exportVersion: version,
    version: { date, sequence: Number(match[4]) },
    day: date,
  };
}

function fixtureReadFor(fixtures: readonly CustomerTestsReadmeFixture[]): CustomerTestsReadmeFixtureRead {
  return {
    fixtures,
    presence: fixtures.map((fixture) => ({ path: fixture.path, declaredVersion: fixture.exportVersion })),
    problems: [],
    complete: true,
  };
}

function manifestFor(fixture: CustomerTestsReadmeFixture): CustomerTestManifest {
  return {
    id: "mister-clean.model-atlas.1",
    focus: "model-atlas",
    artifact: {
      name: fixture.schema,
      version: fixture.exportVersion,
      sha256: "0".repeat(64),
      fetch: `exports/${basename(fixture.path)}`,
    },
    fixture: fixture.path,
    updated: fixture.day.text,
    run: {
      argv: ["bun", "customer-tests/model-atlas/registry-join.ts", PLACEHOLDER_ARTIFACT, PLACEHOLDER_SHA256],
      cwd: ".",
      timeout_s: 60,
      env: {},
    },
    mutants: [],
  };
}

function scratchModelAtlas(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  scratch.push(root);
  cpSync(join(import.meta.dirname, "..", "customer-tests", "model-atlas"), join(root, "customer-tests", "model-atlas"), { recursive: true });
  return root;
}

function changeFixture(root: string, relative: string, change: (fixture: Record<string, unknown>) => void): void {
  const path = join(root, relative);
  const fixture = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  change(fixture);
  writeFileSync(path, `${JSON.stringify(fixture, null, 2)}\n`);
}

function changeFixtureVersion(root: string, oldVersion: string, newVersion: string): string {
  const oldRelative = `customer-tests/model-atlas/fixtures/model-atlas.export-${oldVersion}.json`;
  const newRelative = `customer-tests/model-atlas/fixtures/model-atlas.export-${newVersion}.json`;
  renameSync(join(root, oldRelative), join(root, newRelative));
  changeFixture(root, newRelative, (fixture) => {
    fixture.export_version = newVersion;
  });
  return newRelative;
}

function withArtifact(change: Partial<CustomerTestManifest["artifact"]>): CustomerTestManifest {
  const manifest = manifestFor(baseFixture);
  return { ...manifest, artifact: { ...manifest.artifact, ...change } };
}

function expectProblem(problems: readonly string[], file: string, value: string, needed: string): void {
  expect(problems.some((problem) => problem.includes(file) && problem.includes(value) && problem.includes(needed))).toBe(true);
}

afterEach(() => {
  for (const root of scratch.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("derived readme", () => {
  it("derived readme: a later edition supplies the artifact, command and current history entry", () => {
    const manifest = manifestFor(laterFixture);
    const rendered = renderCustomerTestsReadme(manifest, [laterFixture], {});
    expect(rendered).toContain(`| \`${laterFixture.schema}\` ${laterFixture.exportVersion} |`);
    expect(rendered).toContain(`Run one: \`bun customer-tests/model-atlas/registry-join.ts ${laterFixture.path} <sha256>\`.`);
    expect(rendered).toContain(`${laterFixture.exportVersion} (${laterFixture.day.text}, the pin tested here)`);
  });

  it("derived readme: history sorts version dates and sequence numbers numerically", () => {
    const sequenceTwo = fixtureFor("2027.01.02-2");
    const rendered = renderCustomerTestsReadme(manifestFor(baseFixture), [baseFixture, sequenceTwo, olderFixture], {});
    const history = rendered.slice(rendered.indexOf("Pin history:"));
    const olderIndex = history.indexOf(olderFixture.exportVersion);
    const twoIndex = history.indexOf(sequenceTwo.exportVersion);
    const tenIndex = history.indexOf(baseFixture.exportVersion);
    expect(olderIndex).toBeGreaterThanOrEqual(0);
    expect(twoIndex).toBeGreaterThan(olderIndex);
    expect(tenIndex).toBeGreaterThan(twoIndex);
  });

  it("derived readme: a schema-invalid manifest is refused without replacing the README", () => {
    const root = scratchModelAtlas("derived-readme-invalid-manifest-");
    const manifestPath = join(root, CUSTOMER_TESTS_MANIFEST_PATH);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { artifact: { version: unknown } };
    manifest.artifact.version = [];
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const outputPath = join(root, CUSTOMER_TESTS_README_PATH);
    writeFileSync(outputPath, "keep these bytes\n");
    const problems = writeCustomerTestsReadme(root);
    expectProblem(problems, CUSTOMER_TESTS_MANIFEST_PATH, "$.artifact.version", "wrong_type");
    expect(problems.join("\n")).toContain("array");
    expect(readFileSync(outputPath, "utf8")).toBe("keep these bytes\n");
  });

  it("derived readme: a fixture missing export_version reports the field and writes nothing", () => {
    const root = scratchModelAtlas("derived-readme-invalid-fixture-");
    const fixtureRelative = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.16-2.json";
    const fixturePath = join(root, fixtureRelative);
    const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as { export_version?: string };
    delete fixture.export_version;
    writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`);
    const outputPath = join(root, CUSTOMER_TESTS_README_PATH);
    writeFileSync(outputPath, "keep these bytes\n");
    const problems = writeCustomerTestsReadme(root);
    expectProblem(problems, fixtureRelative, "export_version is <absent>", "expected a string");
    expect(problems.join("\n")).not.toContain('"records"');
    expect(readFileSync(outputPath, "utf8")).toBe("keep these bytes\n");
  });

  it("derived readme: artifact.version must equal the pinned fixture export_version", () => {
    const manifest = withArtifact({ version: olderFixture.exportVersion });
    expectProblem(customerTestsReadmeProblems(manifest, fixtureReadFor([baseFixture]), {}), CUSTOMER_TESTS_MANIFEST_PATH, olderFixture.exportVersion, baseFixture.exportVersion);
  });

  it("derived readme: artifact.name must equal the pinned fixture schema", () => {
    const manifest = withArtifact({ name: "wrong.schema/1" });
    expectProblem(customerTestsReadmeProblems(manifest, fixtureReadFor([baseFixture]), {}), CUSTOMER_TESTS_MANIFEST_PATH, "wrong.schema/1", baseFixture.schema);
  });

  it("derived readme: artifact.fetch must name the pinned fixture export", () => {
    const manifest = withArtifact({ fetch: `exports/${basename(olderFixture.path)}` });
    expectProblem(customerTestsReadmeProblems(manifest, fixtureReadFor([baseFixture]), {}), CUSTOMER_TESTS_MANIFEST_PATH, basename(olderFixture.path), basename(baseFixture.path));
  });

  it("derived readme: an absent updated value is refused", () => {
    const manifest = { ...manifestFor(baseFixture), updated: null };
    expectProblem(customerTestsReadmeProblems(manifest, fixtureReadFor([baseFixture]), {}), CUSTOMER_TESTS_MANIFEST_PATH, "updated is <absent>", baseFixture.day.text);
  });

  it("derived readme: updated must equal the pinned fixture as_of day", () => {
    const manifest = { ...manifestFor(baseFixture), updated: olderFixture.day.text };
    expectProblem(customerTestsReadmeProblems(manifest, fixtureReadFor([baseFixture]), {}), CUSTOMER_TESTS_MANIFEST_PATH, olderFixture.day.text, baseFixture.day.text);
  });

  it("derived readme: the pinned fixture must be the newest vendored fixture", () => {
    const problems = customerTestsReadmeProblems(manifestFor(olderFixture), fixtureReadFor([olderFixture, baseFixture]), {});
    expectProblem(problems, CUSTOMER_TESTS_MANIFEST_PATH, `fixture is "${olderFixture.path}"`, baseFixture.path);
  });

  it("derived readme: a fixture file name must carry its export_version", () => {
    const path = "customer-tests/model-atlas/fixtures/wrong-name.json";
    const decoded = decodeCustomerTestsReadmeFixture(path, {
      schema: baseFixture.schema,
      export_version: baseFixture.exportVersion,
      as_of: "2027-01-02T00:00:00Z",
    });
    expect(decoded.fixture).toBeNull();
    expectProblem(decoded.problems, path, "wrong-name.json", `model-atlas.export-${baseFixture.exportVersion}.json`);
  });

  it("derived readme: a fixture export_version must have the version form", () => {
    const decoded = decodeCustomerTestsReadmeFixture(baseFixture.path, {
      schema: baseFixture.schema,
      export_version: "not-a-version",
      as_of: "2027-01-02T00:00:00Z",
    });
    expect(decoded.fixture).toBeNull();
    expectProblem(decoded.problems, baseFixture.path, "not-a-version", "YYYY.MM.DD-N");
  });

  it("derived readme: a note without its fixture is refused", () => {
    const notes = { "2027.03.04-1": "orphan" };
    expectProblem(customerTestsReadmeProblems(manifestFor(baseFixture), fixtureReadFor([baseFixture]), notes), "scripts/generate_customer_tests_readme.ts", "2027.03.04-1", "has no fixture");
  });

  it("derived readme: independent manifest disagreements are reported together", () => {
    const manifest = {
      ...withArtifact({ version: "wrong-version", name: "wrong-name", fetch: "wrong-fetch" }),
      updated: "wrong-date",
    };
    const problems = customerTestsReadmeProblems(manifest, fixtureReadFor([baseFixture]), {});
    expect(problems).toHaveLength(4);
    for (const field of ["artifact.version", "artifact.name", "artifact.fetch", "updated"]) {
      expect(problems.some((problem) => problem.includes(field))).toBe(true);
    }
  });

  it("derived readme: a manifest naming a missing fixture names the manifest and missing path", () => {
    const missingPath = "customer-tests/model-atlas/fixtures/model-atlas.export-2027.03.04-1.json";
    const manifest = { ...manifestFor(baseFixture), fixture: missingPath };
    expectProblem(
      customerTestsReadmeProblems(manifest, fixtureReadFor([baseFixture]), {}),
      CUSTOMER_TESTS_MANIFEST_PATH,
      missingPath,
      "expected the path of a vendored fixture",
    );
  });

  it("derived readme: a note appears only in its own version entry", () => {
    const note = "a note unique to the older entry";
    const rendered = renderCustomerTestsReadme(
      manifestFor(baseFixture),
      [baseFixture, olderFixture],
      { [olderFixture.exportVersion]: note },
    );
    const olderEntry = `${olderFixture.exportVersion} (${olderFixture.day.text}; ${note})`;
    const currentEntry = `${baseFixture.exportVersion} (${baseFixture.day.text}, the pin tested here)`;
    expect(rendered).toContain(`Pin history: ${olderEntry} → ${currentEntry}.`);
    expect(rendered.indexOf(note)).toBe(rendered.lastIndexOf(note));
  });

  it("derived readme: check mode reports changed README bytes without writing them", () => {
    const root = scratchModelAtlas("derived-readme-check-changed-");
    const outputPath = join(root, CUSTOMER_TESTS_README_PATH);
    expect(writeCustomerTestsReadme(root)).toEqual([]);
    writeFileSync(outputPath, "# Customer Tests\n");
    const changed = readFileSync(outputPath, "utf8");
    const problems = checkCustomerTestsReadme(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`${CUSTOMER_TESTS_README_PATH}:1:`);
    expect(problems[0]).toContain("expected ");
    expect(problems[0]).toContain("found ");
    expect(problems[0]).toContain(CUSTOMER_TESTS_README_COMMAND);
    expect(readFileSync(outputPath, "utf8")).toBe(changed);
  });

  it("derived readme: check mode names a missing README and its generator without creating it", () => {
    const root = scratchModelAtlas("derived-readme-check-missing-");
    const outputPath = join(root, CUSTOMER_TESTS_README_PATH);
    const problems = checkCustomerTestsReadme(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(CUSTOMER_TESTS_README_PATH);
    expect(problems[0]).toContain(CUSTOMER_TESTS_README_COMMAND);
    expect(existsSync(outputPath)).toBe(false);
  });

  it("derived readme: malformed fixtures are reported together without replacing the README", () => {
    const root = scratchModelAtlas("derived-readme-malformed-fixtures-");
    const invalidJsonPath = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.03-1.json";
    const arrayPath = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.16-2.json";
    writeFileSync(join(root, invalidJsonPath), "{not json\n");
    writeFileSync(join(root, arrayPath), "[]\n");
    const outputPath = join(root, CUSTOMER_TESTS_README_PATH);
    writeFileSync(outputPath, "keep these bytes\n");
    const problems = writeCustomerTestsReadme(root);
    expect(problems.some((problem) => problem.includes(invalidJsonPath) && problem.includes("expected readable JSON"))).toBe(true);
    expect(problems.some((problem) => problem.includes(arrayPath) && problem.includes("found array"))).toBe(true);
    expect(readFileSync(outputPath, "utf8")).toBe("keep these bytes\n");
  });

  it("derived readme: a malformed manifest is refused without replacing the README", () => {
    const root = scratchModelAtlas("derived-readme-malformed-manifest-");
    writeFileSync(join(root, CUSTOMER_TESTS_MANIFEST_PATH), "{not json\n");
    const outputPath = join(root, CUSTOMER_TESTS_README_PATH);
    writeFileSync(outputPath, "keep these bytes\n");
    const problems = writeCustomerTestsReadme(root);
    expect(problems.join("\n")).toContain(CUSTOMER_TESTS_MANIFEST_PATH);
    expect(readFileSync(outputPath, "utf8")).toBe("keep these bytes\n");
  });
});

describe("derived readme QA refusals", () => {
  const manifest = manifestFor(baseFixture);
  const valid = renderCustomerTestsReadme(manifest, [baseFixture], {});
  const command = `bun customer-tests/model-atlas/registry-join.ts ${baseFixture.path} <sha256>`;
  const runLine = `Run one: \`${command}\`.`;
  const currentEntry = `${baseFixture.exportVersion} (${baseFixture.day.text}, the pin tested here)`;
  const laterEntry = `${laterFixture.exportVersion} (${laterFixture.day.text})`;
  const cases: readonly { readonly name: string; readonly edit: (text: string) => string }[] = [
    {
      name: "QA-AT-D1 stale Run one command with the right command only in later prose",
      edit: (text) => `${text.replace(runLine, runLine.replace(baseFixture.path, olderFixture.path))}\nLater prose names \`${command}\`.\n`,
    },
    {
      name: "QA-AT-D2 empty artifact cell and a further column",
      edit: (text) => text.replace(
        `| \`${baseFixture.schema}\` ${baseFixture.exportVersion} |`,
        `|  | \`${baseFixture.schema}\` ${baseFixture.exportVersion} |`,
      ),
    },
    {
      name: "QA-AT-D3 later history entry after a soft wrap",
      edit: (text) => text.replace(currentEntry, `${currentEntry}\n→ ${laterEntry}`),
    },
    {
      name: "QA-AT-D4 mistyped jsn argument",
      edit: (text) => text.replace(runLine, runLine.replace(".json", ".jsn")),
    },
    {
      name: "QA-AT-D5 command inside a link title",
      edit: (text) => text.replace(runLine, `Run one: [command](https://example.invalid "\`${command}\`").`),
    },
    {
      name: "QA-AT-D6 one-space indented duplicate row",
      edit: (text) => text.replace(
        `| \`${baseFixture.schema}\` ${baseFixture.exportVersion} |`,
        `| \`${baseFixture.schema}\` ${baseFixture.exportVersion} |\n | \`model-atlas/registry-join\` | duplicate | duplicate | \`${olderFixture.schema}\` ${olderFixture.exportVersion} |`,
      ),
    },
    {
      name: "QA-AT-D6 one-space indented duplicate Run one paragraph",
      edit: (text) => text.replace(runLine, `${runLine}\n ${runLine.replace(baseFixture.path, olderFixture.path)}`),
    },
    {
      name: "QA-AT-D6 one-space indented duplicate history paragraph",
      edit: (text) => text.replace("The publisher cleared", ` Pin history: ${olderFixture.exportVersion} (${olderFixture.day.text}).\n\nThe publisher cleared`),
    },
    {
      name: "QA-AT-D7 later entry separated by an arrow entity",
      edit: (text) => text.replace(currentEntry, `${currentEntry} &rarr; ${laterEntry}`),
    },
    {
      name: "QA-AT-D8 unmatched double backtick",
      edit: (text) => text.replace(runLine, runLine.replace("Run one: `", "Run one: `` unmatched `")),
    },
  ];

  it.each(cases)("derived readme: $name", ({ edit }) => {
    const changed = edit(valid);
    expect(changed).not.toBe(valid);
    const actualLines = changed.split("\n");
    const expectedLines = valid.split("\n");
    let index = 0;
    while (actualLines[index] === expectedLines[index]) index += 1;
    const difference = customerTestsReadmeDifference(Buffer.from(changed), Buffer.from(valid));
    expect(difference).toContain(`${CUSTOMER_TESTS_README_PATH}:${index + 1}:`);
    expect(difference).toContain(`expected ${JSON.stringify(expectedLines[index] ?? "<missing line>")}`);
    expect(difference).toContain(`found ${JSON.stringify(actualLines[index] ?? "<missing line>")}`);
    expect(difference).toContain(CUSTOMER_TESTS_README_COMMAND);
  });
});

describe("derived readme repair", () => {
  it("derived readme: the largest supported version sequence is accepted", () => {
    const root = scratchModelAtlas("derived-readme-largest-sequence-");
    changeFixtureVersion(root, "2026.11.01-2", "2026.11.01-999999999");
    expect(writeCustomerTestsReadme(root)).toEqual([]);
  });

  it.each([
    "2026.11.01-1000000000",
    "2026.11.01-0",
    "2026.11.01-01",
    "2026.02.30-1",
  ])("derived readme: inexact fixture version %s is refused", (version) => {
    const root = scratchModelAtlas("derived-readme-inexact-version-");
    const oldVersion = version.startsWith("2026.11.01-") ? "2026.11.01-2" : "2026.11.02-3";
    const relative = changeFixtureVersion(root, oldVersion, version);
    const problems = writeCustomerTestsReadme(root);
    expectProblem(problems, relative, version, "N from 1 to 999999999 with no leading zero");
    expect(problems.join("\n")).toContain("real calendar day");
  });

  it.each([
    "not-a-day",
    "2026-02-30T00:00:00Z",
  ])("derived readme: fixture as_of %s is refused by value and needed form", (asOf) => {
    const root = scratchModelAtlas("derived-readme-invalid-day-");
    const relative = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.16-2.json";
    changeFixture(root, relative, (fixture) => {
      fixture.as_of = asOf;
    });
    const problems = writeCustomerTestsReadme(root);
    expectProblem(problems, relative, `as_of is "${asOf}"`, "YYYY-MM-DD");
    expect(problems.join("\n")).toContain("real calendar day");
  });

  it("derived readme: a run argument with a space is refused by argument and index", () => {
    const manifest = manifestFor(baseFixture);
    const changed = {
      ...manifest,
      run: { ...manifest.run, argv: ["bun", "customer-tests/model-atlas/registry join.ts", PLACEHOLDER_ARTIFACT, PLACEHOLDER_SHA256] },
    };
    const problems = customerTestsReadmeProblems(changed, fixtureReadFor([baseFixture]), {});
    expectProblem(problems, CUSTOMER_TESTS_MANIFEST_PATH, "run.argv[1]", "one shell word");
    expect(problems.join("\n")).toContain("customer-tests/model-atlas/registry join.ts");
  });

  it("derived readme: an invalid byte that decodes as U+FFFD is refused with differing hex", () => {
    const rendered = renderCustomerTestsReadme(manifestFor(baseFixture), [baseFixture], {
      [baseFixture.exportVersion]: "a note with \uFFFD",
    });
    const expected = Buffer.from(rendered, "utf8");
    const offset = expected.indexOf(Buffer.from("\uFFFD", "utf8"));
    expect(offset).toBeGreaterThanOrEqual(0);
    const actual = Buffer.concat([
      expected.subarray(0, offset),
      Buffer.from([0xff]),
      expected.subarray(offset + 3),
    ]);
    const difference = customerTestsReadmeDifference(actual, expected);
    expect(difference).toContain(`${CUSTOMER_TESTS_README_PATH}:15:`);
    expect(difference).toContain("expected differing bytes efbfbd, found differing bytes ff");
  });

  it("derived readme: check mode refuses one committed README byte changed to FF", () => {
    const root = scratchModelAtlas("derived-readme-file-invalid-byte-");
    expect(writeCustomerTestsReadme(root)).toEqual([]);
    const outputPath = join(root, CUSTOMER_TESTS_README_PATH);
    const bytes = readFileSync(outputPath);
    bytes[0] = 0xff;
    writeFileSync(outputPath, bytes);
    const problems = checkCustomerTestsReadme(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`${CUSTOMER_TESTS_README_PATH}:1:`);
    expect(problems[0]).toContain(CUSTOMER_TESTS_README_COMMAND);
  });

  it("derived readme: an unreadable manifest and two bad fixtures are all reported", () => {
    const root = scratchModelAtlas("derived-readme-unreadable-manifest-all-");
    const manifestPath = join(root, CUSTOMER_TESTS_MANIFEST_PATH);
    rmSync(manifestPath);
    mkdirSync(manifestPath);
    const invalidJson = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.02-3.json";
    const array = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.03-1.json";
    writeFileSync(join(root, invalidJson), "{not json\n");
    writeFileSync(join(root, array), "[]\n");
    const outputPath = join(root, CUSTOMER_TESTS_README_PATH);
    writeFileSync(outputPath, "keep these bytes\n");
    const problems = writeCustomerTestsReadme(root);
    expect(problems).toHaveLength(3);
    expect(problems[0]).toContain(CUSTOMER_TESTS_MANIFEST_PATH);
    expect(problems[1]).toContain(invalidJson);
    expect(problems[2]).toContain(array);
    expect(readFileSync(outputPath, "utf8")).toBe("keep these bytes\n");
  });

  it("derived readme: schema, version, file-name and orphan-note problems are independent", () => {
    const root = scratchModelAtlas("derived-readme-independent-problems-");
    const manifestPath = join(root, CUSTOMER_TESTS_MANIFEST_PATH);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { artifact: { version: unknown } };
    manifest.artifact.version = [];
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const badVersion = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.03-1.json";
    changeFixture(root, badVersion, (fixture) => {
      fixture.export_version = "bad-version";
    });
    rmSync(join(root, "customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.16-2.json"));
    const problems = writeCustomerTestsReadme(root);
    expect(problems).toHaveLength(4);
    expect(problems[0]).toContain("$.artifact.version");
    expect(problems[1]).toContain('export_version is "bad-version"');
    expect(problems[2]).toContain("file name is");
    expect(problems[3]).toContain('pin note "2026.12.16-2" has no fixture');
    expect(problems.join("\n")).not.toContain('pin note "2026.11.03-1"');
  });

  it("derived readme: a refused pinned fixture is not also missing or compared", () => {
    const root = scratchModelAtlas("derived-readme-refused-pinned-");
    const relative = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.20-3.json";
    changeFixture(root, relative, (fixture) => {
      fixture.export_version = "bad-version";
    });
    const problems = writeCustomerTestsReadme(root);
    expect(problems).toHaveLength(2);
    expect(problems.join("\n")).not.toContain("expected the path of a vendored fixture");
    expect(problems.join("\n")).not.toContain("artifact.version");
    expect(problems.join("\n")).not.toContain("pin note");
  });

  it("derived readme: an unreadable fixture does not make its note an orphan", () => {
    const root = scratchModelAtlas("derived-readme-unreadable-note-");
    const relative = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.16-2.json";
    writeFileSync(join(root, relative), "{not json\n");
    const problems = writeCustomerTestsReadme(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(relative);
    expect(problems[0]).toContain("expected readable JSON");
    expect(problems.join("\n")).not.toContain("pin note");
  });

  it("derived readme: two bad fixtures report every problem in exact path and rule order", () => {
    const root = scratchModelAtlas("derived-readme-problem-order-");
    const first = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.02-3.json";
    const second = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.03-1.json";
    changeFixture(root, first, (fixture) => {
      fixture.export_version = "2026.02.30-01";
      fixture.as_of = "not-a-day";
    });
    changeFixture(root, second, (fixture) => {
      fixture.export_version = "2026.11.03-1000000000";
      fixture.as_of = "2026-02-30T00:00:00Z";
    });
    const versionNeed = "expected YYYY.MM.DD-N with a real calendar day and N from 1 to 999999999 with no leading zero";
    const dayNeed = "expected a whole timestamp accepted by the record profile; its first ten characters are a real calendar day in YYYY-MM-DD form";
    expect(writeCustomerTestsReadme(root)).toEqual([
      `${first}: export_version is "2026.02.30-01"; ${versionNeed}`,
      `${first}: file name is "model-atlas.export-2026.11.02-3.json"; expected "model-atlas.export-2026.02.30-01.json" to carry its export_version`,
      `${first}: as_of is "not-a-day"; ${dayNeed}`,
      `${second}: export_version is "2026.11.03-1000000000"; ${versionNeed}`,
      `${second}: file name is "model-atlas.export-2026.11.03-1.json"; expected "model-atlas.export-2026.11.03-1000000000.json" to carry its export_version`,
      `${second}: as_of is "2026-02-30T00:00:00Z"; ${dayNeed}`,
    ]);
  });

  it("derived readme: the command line names the whole missing fixture path", () => {
    const root = scratchModelAtlas("derived-readme-command-missing-path-");
    cpSync(join(import.meta.dirname, "..", "src"), join(root, "src"), { recursive: true });
    cpSync(join(import.meta.dirname, "generate_customer_tests_readme.ts"), join(root, "scripts", "generate_customer_tests_readme.ts"));
    const missing = "customer-tests/model-atlas/fixtures/a-missing-fixture-whose-whole-path-must-remain-visible.json";
    const manifestPath = join(root, CUSTOMER_TESTS_MANIFEST_PATH);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { fixture: string };
    manifest.fixture = missing;
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const result = spawnSync("bun", [join(root, "scripts", "generate_customer_tests_readme.ts"), "--check"], {
      cwd: root,
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(missing);
  });

  it("derived readme: an unknown command option exits 2 with a timeout and writes nothing", () => {
    const root = scratchModelAtlas("derived-readme-command-unknown-option-");
    cpSync(join(import.meta.dirname, "..", "src"), join(root, "src"), { recursive: true });
    cpSync(join(import.meta.dirname, "generate_customer_tests_readme.ts"), join(root, "scripts", "generate_customer_tests_readme.ts"));
    const outputPath = join(root, CUSTOMER_TESTS_README_PATH);
    writeFileSync(outputPath, "keep these bytes\n");
    const result = spawnSync("bun", [join(root, "scripts", "generate_customer_tests_readme.ts"), "--unknown"], {
      cwd: root,
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("unknown argument");
    expect(readFileSync(outputPath, "utf8")).toBe("keep these bytes\n");
  });

  it("derived readme: the command checks the repository successfully", () => {
    const root = join(import.meta.dirname, "..");
    const result = spawnSync("bun", [join(root, "scripts", "generate_customer_tests_readme.ts"), "--check"], {
      cwd: root,
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stderr).toContain(`Verified ${CUSTOMER_TESTS_README_PATH}`);
  });

  it("derived readme: package scripts derive from the one generator command", () => {
    const packageJson = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")) as { scripts: Record<string, string> };
    expect(packageJson.scripts["build:customer-tests-readme"]).toBe(CUSTOMER_TESTS_README_COMMAND);
    expect(packageJson.scripts["build:customer-tests-readme:check"]).toBe(`${CUSTOMER_TESTS_README_COMMAND} --check`);
  });
});

describe("derived readme follow-up exactness", () => {
  it.each([
    "2026/11/03",
    "2026x11y03",
    "2026-11-0399",
    "2026-11-03",
  ])("derived readme: as_of %s must be a whole record timestamp", (asOf) => {
    const root = scratchModelAtlas("derived-readme-whole-as-of-");
    const relative = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.03-1.json";
    changeFixture(root, relative, (fixture) => {
      fixture.as_of = asOf;
    });
    const problems = writeCustomerTestsReadme(root);
    expectProblem(problems, relative, `as_of is ${JSON.stringify(asOf)}`, "record profile");
  });

  it.each([
    { name: "no-break space", value: "registry\u00a0join.ts", shown: "\"registry\\u00a0join.ts\"" },
    { name: "line separator", value: "registry\u2028join.ts", shown: "\"registry\\u2028join.ts\"" },
    { name: "right-to-left override", value: "registry\u202ejoin.ts", shown: "\"registry\\u202ejoin.ts\"" },
  ])("derived readme: argument $name is not an ASCII display word", ({ value, shown }) => {
    const manifest = manifestFor(baseFixture);
    const changed = {
      ...manifest,
      run: { ...manifest.run, argv: ["bun", value, PLACEHOLDER_ARTIFACT, PLACEHOLDER_SHA256] },
    };
    const problems = customerTestsReadmeProblems(changed, fixtureReadFor([baseFixture]), {});
    expectProblem(problems, CUSTOMER_TESTS_MANIFEST_PATH, "run.argv[1]", "ASCII letters, digits and _@%+=:,./-");
    expect(problems.join("\n")).toContain(`run.argv[1] is ${shown};`);
  });

  it.each([
    { name: "pipe and backtick", value: "a|b`c", shown: "\"a|b`c\"" },
    { name: "newline", value: "a\nb", shown: "\"a\\u000ab\"" },
    { name: "non-ASCII", value: "model-atlas.export/\u00fc", shown: "\"model-atlas.export/\\u00fc\"" },
    { name: "empty", value: "", shown: "\"\"" },
  ])("derived readme: schema $name is refused by fixture path and value", ({ value, shown }) => {
    const decoded = decodeCustomerTestsReadmeFixture(baseFixture.path, {
      schema: value,
      export_version: baseFixture.exportVersion,
      as_of: "2027-01-02T00:00:00Z",
    });
    expect(decoded.fixture).toBeNull();
    expectProblem(decoded.problems, baseFixture.path, `schema is ${shown}`, "ASCII letters, digits and _@%+=:,./-");
  });

  it("derived readme: an invalid UTF-8 byte after fixture JSON is named as UTF-8", () => {
    const root = scratchModelAtlas("derived-readme-utf8-after-json-");
    const relative = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.03-1.json";
    const path = join(root, relative);
    writeFileSync(path, Buffer.concat([readFileSync(path), Buffer.from([0xff])]));
    const problems = writeCustomerTestsReadme(root);
    expectProblem(problems, relative, "valid UTF-8", "valid UTF-8");
  });

  it("derived readme: an invalid UTF-8 byte inside a fixture string is named as UTF-8", () => {
    const root = scratchModelAtlas("derived-readme-utf8-inside-string-");
    const relative = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.03-1.json";
    const path = join(root, relative);
    const bytes = readFileSync(path);
    const offset = bytes.indexOf(Buffer.from("model-atlas.export/1", "ascii"));
    expect(offset).toBeGreaterThanOrEqual(0);
    const changed = Buffer.concat([
      bytes.subarray(0, offset + "model-atlas.export/".length),
      Buffer.from([0xff]),
      bytes.subarray(offset + "model-atlas.export/1".length),
    ]);
    writeFileSync(path, changed);
    const problems = writeCustomerTestsReadme(root);
    expectProblem(problems, relative, "valid UTF-8", "valid UTF-8");
  });
});

describe("derived readme second ablation refusals", () => {
  it("derived readme: an absent fixture gives one refusal and no artifact argument refusal", () => {
    const manifest = { ...manifestFor(baseFixture), fixture: null };
    const problems = customerTestsReadmeProblems(manifest, fixtureReadFor([baseFixture]), {});
    expect(problems).toEqual([
      `${CUSTOMER_TESTS_MANIFEST_PATH}: fixture is <absent>; expected the path of a vendored fixture`,
    ]);
  });

  it("derived readme: an invalid fixture path is refused as the artifact argument by index and value", () => {
    const invalidFixture = {
      ...baseFixture,
      path: "customer-tests/model-atlas/fixtures/bad\u00a0path.json",
    };
    const problems = customerTestsReadmeProblems(manifestFor(invalidFixture), fixtureReadFor([invalidFixture]), {});
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`run.argv[2] is "{artifact}" as "customer-tests/model-atlas/fixtures/bad\\u00a0path.json";`);
  });

  it("derived readme: a missing fixtures directory adds no orphan-note or missing-fixture problem", () => {
    const root = scratchModelAtlas("derived-readme-missing-fixtures-directory-");
    const fixturesPath = "customer-tests/model-atlas/fixtures";
    rmSync(join(root, fixturesPath), { recursive: true, force: true });
    const problems = writeCustomerTestsReadme(root);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain(CUSTOMER_TESTS_MANIFEST_PATH);
    expect(problems[0]).toContain("not_present");
    expect(problems[1]).toContain(`${fixturesPath}:`);
    expect(problems.join("\n")).not.toContain("pin note");
    expect(problems.join("\n")).not.toContain("expected the path of a vendored fixture");
  });

  it("derived readme: an unavailable fixture listing suppresses dependent manifest checks", () => {
    const manifest = manifestFor(baseFixture);
    const changed = {
      ...manifest,
      run: { ...manifest.run, argv: ["bun", "registry join.ts", PLACEHOLDER_ARTIFACT, PLACEHOLDER_SHA256] },
    };
    const fixtureRead: CustomerTestsReadmeFixtureRead = {
      fixtures: [],
      presence: null,
      problems: ["directory unavailable"],
      complete: false,
    };
    const problems = customerTestsReadmeProblems(changed, fixtureRead);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("run.argv[1]");
  });

  it("derived readme: a noted fixture with a wrong file name is not an orphan note", () => {
    const root = scratchModelAtlas("derived-readme-wrong-name-not-orphan-");
    const original = "customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.16-2.json";
    const wrongName = "customer-tests/model-atlas/fixtures/wrong-name.json";
    renameSync(join(root, original), join(root, wrongName));
    const problems = writeCustomerTestsReadme(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(wrongName);
    expect(problems[0]).toContain("file name is");
    expect(problems.join("\n")).not.toContain("pin note");
  });

  it("derived readme: an older pin beside a refused fixture gives no newest problem", () => {
    const fixtureRead = {
      ...fixtureReadFor([olderFixture, baseFixture]),
      problems: ["refused fixture"],
      complete: false,
    };
    expect(customerTestsReadmeProblems(manifestFor(olderFixture), fixtureRead, {})).toEqual([]);
  });

  it("derived readme: a leading README byte-order mark is refused with differing bytes", () => {
    const expected = Buffer.from(renderCustomerTestsReadme(manifestFor(baseFixture), [baseFixture], {}), "utf8");
    const actual = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), expected]);
    const difference = customerTestsReadmeDifference(actual, expected);
    expect(difference).toContain(`${CUSTOMER_TESTS_README_PATH}:1:`);
    expect(difference).toContain("expected differing bytes <none>, found differing bytes efbbbf");
  });

  it("derived readme: a cut-short README reports the missing found line", () => {
    const valid = renderCustomerTestsReadme(manifestFor(baseFixture), [baseFixture], {});
    const actual = Buffer.from(valid.slice(0, -1), "utf8");
    const difference = customerTestsReadmeDifference(actual, Buffer.from(valid, "utf8"));
    expect(difference).toContain(`found "<missing line>"`);
  });

  it("derived readme: an extra README line reports the missing expected line", () => {
    const valid = renderCustomerTestsReadme(manifestFor(baseFixture), [baseFixture], {});
    const actual = Buffer.from(`${valid}\nextra`, "utf8");
    const difference = customerTestsReadmeDifference(actual, Buffer.from(valid, "utf8"));
    expect(difference).toContain(`expected "<missing line>", found "extra"`);
  });

  it("derived readme: a directory inside fixtures is refused by path", () => {
    const root = scratchModelAtlas("derived-readme-directory-fixture-");
    const directory = "customer-tests/model-atlas/fixtures/model-atlas.export-2027.01.01-1.json";
    mkdirSync(join(root, directory));
    const problems = writeCustomerTestsReadme(root);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(`${directory}:`);
    expect(problems[0]).toContain("expected readable JSON");
  });
});
