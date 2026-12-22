import { Buffer } from "node:buffer";
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { sha256Bytes } from "./canonical-digest.js";
import { gitSpawnSync } from "./closeout/git-hardening.js";
import { canonicalJson } from "./canonical-json.js";
import {
  RELATIVE_PATH_FORBIDDEN_PATTERNS,
  enumOf,
  field,
  isRecord,
  shown,
  typeName,
  validateKind,
  type Field,
  type Kind,
  type Row,
  type ValueProblemRole,
} from "./eval-row.js";

export const CUSTOMER_TEST_SCHEMA_ID = "customer-test/1";
export const CUSTOMER_TEST_RESULT_SCHEMA_ID = "mister-clean.customer-test-result/1";
export const CUSTOMER_TEST_SUMMARY_SCHEMA_ID = "mister-clean.customer-test-summary/1";
export const CUSTOMER_TEST_TMP_PREFIX = "mister-clean-customer-test-";

export const CUSTOMER_TEST_MIN_TIMEOUT_S = 1;
export const CUSTOMER_TEST_MAX_TIMEOUT_S = 600;
export const CUSTOMER_TEST_KILL_GRACE_MS = 1000;
const GIT_DEADLINE_MS = 30_000;
const CLONE_BRANCH = "main";
const CLONE_ORIGIN_REMOTE = "origin";
const DIGEST_CHUNK_BYTES = 1024 * 1024;
const DRAIN_MS = 1000;
const GIT_OUTPUT_LIMIT_BYTES = 256 * 1024 * 1024;
const STDERR_TAIL_BYTES = 4096;

export const PLACEHOLDER_ARTIFACT = "{artifact}";
export const PLACEHOLDER_SHA256 = "{sha256}";
const PLACEHOLDERS: readonly string[] = [PLACEHOLDER_ARTIFACT, PLACEHOLDER_SHA256];

export type CustomerTestProblemCode =
  | ValueProblemRole
  | "focus_directory_mismatch"
  | "id_focus_mismatch"
  | "placeholder_embedded"
  | "placeholder_unknown"
  | "placeholder_executable"
  | "not_present"
  | "path_outside_checkout"
  | "reserved_env_name";

export type PathState = "present" | "absent" | "outside";

const RESERVED_ENV_NAMES: readonly string[] = ["PATH", "HOME", "TMPDIR"];

export interface CustomerTestProblem {
  readonly path: string;
  readonly code: CustomerTestProblemCode;
  readonly detail: string;
}

export interface CustomerTestValidation {
  readonly valid: boolean;
  readonly problems: readonly CustomerTestProblem[];
}

export interface CustomerTestContext {
  readonly directoryName: string;
  readonly present: (path: string, type: "file" | "directory") => PathState;
}

const TEST_ID_PATTERN = "^[a-z0-9][a-z0-9-]*\\.[a-z0-9][a-z0-9-]*\\.[1-9][0-9]*$";
const TEXT: Kind = { type: "string" };
const NONEMPTY: Kind = { type: "pattern", pattern: "^[\\s\\S]+$", expected: "a non-empty string" };
const PATH: Kind = { type: "relative_path" };
const DATE: Kind = { type: "pattern", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$", expected: "a date YYYY-MM-DD" };
const TEST_ID: Kind = { type: "pattern", pattern: TEST_ID_PATTERN, expected: "an id of the form <consumer>.<focus>.<n>" };
const ENV_NAME: Kind = { type: "pattern", pattern: "^[A-Za-z_][A-Za-z0-9_]*$", expected: "an environment variable name" };

const MUTANT_KINDS = ["artifact_patch"] as const;
const MUTANT_EXPECTATIONS = ["fail"] as const;

const ARTIFACT_KIND: Kind = {
  type: "object",
  fields: [field("name", NONEMPTY), field("version", NONEMPTY), field("sha256", { type: "sha256" }), field("fetch", NONEMPTY)],
};

const MUTANT_KIND: Kind = {
  type: "object",
  fields: [field("kind", enumOf(MUTANT_KINDS)), field("ref", PATH), field("expect", enumOf(MUTANT_EXPECTATIONS))],
};

const REQUIRED_FIELDS: readonly Field[] = [
  field("schema", enumOf([CUSTOMER_TEST_SCHEMA_ID])),
  field("id", TEST_ID),
  field("focus", NONEMPTY),
  field("owner", NONEMPTY),
  field("created", DATE),
  field("artifact", ARTIFACT_KIND),
  field("expect", enumOf(["pass"])),
  field("writes", enumOf(["none"])),
];

const OPTIONAL_FIELDS: readonly Field[] = [field("fixture", PATH), field("updated", DATE)];
const RUN_KEYS = ["argv", "cwd", "timeout_s", "env"] as const;
const COMPOSITE_KEYS = ["run", "mutant"] as const;
const DECLARED_KEYS: ReadonlySet<string> = new Set([
  ...REQUIRED_FIELDS.map((entry) => entry.name),
  ...OPTIONAL_FIELDS.map((entry) => entry.name),
  ...COMPOSITE_KEYS,
]);

const FORBIDDEN_PATHS = RELATIVE_PATH_FORBIDDEN_PATTERNS.map((pattern) => new RegExp(pattern, "u"));
const TEST_ID_SHAPE = new RegExp(TEST_ID_PATTERN, "u");
const PLACEHOLDER_SHAPE = /\{[A-Za-z_][A-Za-z0-9_]*\}/gu;

export function isRelativePath(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !FORBIDDEN_PATHS.some((forbidden) => forbidden.test(value));
}

function placeholderProblem(text: string): { readonly code: CustomerTestProblemCode; readonly detail: string } | undefined {
  if (PLACEHOLDERS.includes(text)) return undefined;
  const found = text.match(PLACEHOLDER_SHAPE);
  if (found === null) return undefined;
  if (found.some((entry) => PLACEHOLDERS.includes(entry))) {
    return { code: "placeholder_embedded", detail: `a placeholder is the whole value, never part of a longer one; got ${shown(text)}` };
  }
  return { code: "placeholder_unknown", detail: `the only placeholders are ${PLACEHOLDERS.join(" and ")}; got ${shown(text)}` };
}

type Emit = (path: string, code: CustomerTestProblemCode, detail: string) => void;

function checkPresent(context: CustomerTestContext, path: unknown, type: "file" | "directory", jsonPath: string, emit: Emit): void {
  if (!isRelativePath(path)) return;
  const state = context.present(path, type);
  if (state === "absent") emit(jsonPath, "not_present", `${shown(path)} is not a ${type} in the consumer checkout`);
  else if (state === "outside") emit(jsonPath, "path_outside_checkout", `${shown(path)} resolves outside the consumer checkout`);
}

export function validateCustomerTestManifest(value: unknown, context: CustomerTestContext): CustomerTestValidation {
  const problems: CustomerTestProblem[] = [];
  const emit: Emit = (path, code, detail) => {
    problems.push({ path, code, detail });
  };

  if (!isRecord(value)) {
    emit("$", "wrong_type", `expected an object, got ${typeName(value)}`);
    return { valid: false, problems };
  }

  for (const key of Object.keys(value)) {
    if (!DECLARED_KEYS.has(key)) emit(`$.${key}`, "unknown_key", "key is not declared for customer-test/1");
  }
  for (const entry of REQUIRED_FIELDS) {
    if (Object.hasOwn(value, entry.name)) validateKind(value[entry.name], entry.kind, entry.nullable, `$.${entry.name}`, emit);
  }
  for (const name of [...REQUIRED_FIELDS.map((entry) => entry.name), ...COMPOSITE_KEYS]) {
    if (!Object.hasOwn(value, name)) emit(`$.${name}`, "missing_key", "required key is absent");
  }
  for (const entry of OPTIONAL_FIELDS) {
    if (Object.hasOwn(value, entry.name)) validateKind(value[entry.name], entry.kind, entry.nullable, `$.${entry.name}`, emit);
  }

  if (Object.hasOwn(value, "run")) validateRun(value.run, emit, context);
  if (Object.hasOwn(value, "mutant")) validateMutants(value.mutant, emit, context);

  const focus = value.focus;
  if (typeof focus === "string" && focus.length > 0 && focus !== context.directoryName) {
    emit("$.focus", "focus_directory_mismatch", `focus must equal the manifest's directory name ${shown(context.directoryName)}, got ${shown(focus)}`);
  }
  const id = value.id;
  if (typeof id === "string" && typeof focus === "string" && TEST_ID_SHAPE.test(id)) {
    const segment = id.split(".")[1];
    if (segment !== focus) emit("$.id", "id_focus_mismatch", `the focus segment of the id must equal focus ${shown(focus)}, got ${shown(segment)}`);
  }
  const fixture = value.fixture;
  checkPresent(context, fixture, "file", "$.fixture", emit);

  return { valid: problems.length === 0, problems };
}

function validateRun(value: unknown, emit: Emit, context: CustomerTestContext): void {
  if (!isRecord(value)) {
    emit("$.run", "wrong_type", `expected an object, got ${typeName(value)}`);
    return;
  }
  for (const key of Object.keys(value)) {
    if (!(RUN_KEYS as readonly string[]).includes(key)) emit(`$.run.${key}`, "unknown_key", "key is not declared for customer-test/1");
  }
  for (const key of RUN_KEYS) {
    if (!Object.hasOwn(value, key)) emit(`$.run.${key}`, "missing_key", "required key is absent");
  }

  if (Object.hasOwn(value, "argv")) {
    validateKind(value.argv, { type: "array", items: TEXT, minItems: 1 }, false, "$.run.argv", emit);
    if (Array.isArray(value.argv)) {
      value.argv.forEach((entry: unknown, index) => {
        if (typeof entry !== "string") return;
        const problem = placeholderProblem(entry);
        if (problem !== undefined) emit(`$.run.argv[${index}]`, problem.code, problem.detail);
        else if (index === 0 && PLACEHOLDERS.includes(entry)) {
          emit("$.run.argv[0]", "placeholder_executable", "the executable is never a placeholder");
        }
      });
    }
  }

  if (Object.hasOwn(value, "cwd")) {
    validateKind(value.cwd, PATH, false, "$.run.cwd", emit);
    checkPresent(context, value.cwd, "directory", "$.run.cwd", emit);
  }

  if (Object.hasOwn(value, "timeout_s")) {
    validateKind(value.timeout_s, { type: "integer", minimum: CUSTOMER_TEST_MIN_TIMEOUT_S }, false, "$.run.timeout_s", emit);
    if (typeof value.timeout_s === "number" && Number.isSafeInteger(value.timeout_s) && value.timeout_s > CUSTOMER_TEST_MAX_TIMEOUT_S) {
      emit("$.run.timeout_s", "out_of_range", `expected an integer of at most ${CUSTOMER_TEST_MAX_TIMEOUT_S}, got ${value.timeout_s}`);
    }
  }

  if (Object.hasOwn(value, "env")) {
    const env = value.env;
    if (!isRecord(env)) {
      emit("$.run.env", "wrong_type", `expected an object, got ${typeName(env)}`);
      return;
    }
    for (const [name, entry] of Object.entries(env)) {
      const path = `$.run.env.${name}`;
      validateKind(name, ENV_NAME, false, path, emit);
      if (RESERVED_ENV_NAMES.includes(name)) emit(path, "reserved_env_name", `the runner sets ${RESERVED_ENV_NAMES.join(", ")} itself; run.env may not name ${name}`);
      validateKind(entry, TEXT, false, path, emit);
      if (typeof entry === "string") {
        const problem = placeholderProblem(entry);
        if (problem !== undefined) emit(path, problem.code, problem.detail);
      }
    }
  }
}

function validateMutants(value: unknown, emit: Emit, context: CustomerTestContext): void {
  const check = (entry: unknown, path: string): void => {
    validateKind(entry, MUTANT_KIND, false, path, emit);
    if (isRecord(entry)) checkPresent(context, entry.ref, "file", `${path}.ref`, emit);
  };
  if (Array.isArray(value)) {
    if (value.length === 0) emit("$.mutant", "too_few_items", "expected at least 1 entries, got 0");
    value.forEach((entry: unknown, index) => check(entry, `$.mutant[${index}]`));
  } else {
    check(value, "$.mutant");
  }
}

export interface CustomerTestManifest {
  readonly id: string;
  readonly focus: string;
  readonly artifact: { readonly name: string; readonly version: string; readonly sha256: string; readonly fetch: string };
  readonly fixture: string | null;
  readonly updated: string | null;
  readonly run: {
    readonly argv: readonly string[];
    readonly cwd: string;
    readonly timeout_s: number;
    readonly env: Readonly<Record<string, string>>;
  };
  readonly mutants: readonly { readonly ref: string }[];
}

export function parseCustomerTestManifest(value: unknown): CustomerTestManifest {
  const manifest = value as Row;
  const artifact = manifest.artifact as Row;
  const run = manifest.run as Row;
  const mutant = manifest.mutant as Row | readonly Row[];
  const entries: readonly Row[] = Array.isArray(mutant) ? (mutant as readonly Row[]) : [mutant as Row];
  return {
    id: manifest.id as string,
    focus: manifest.focus as string,
    artifact: {
      name: artifact.name as string,
      version: artifact.version as string,
      sha256: artifact.sha256 as string,
      fetch: artifact.fetch as string,
    },
    fixture: typeof manifest.fixture === "string" ? manifest.fixture : null,
    updated: typeof manifest.updated === "string" ? manifest.updated : null,
    run: {
      argv: run.argv as readonly string[],
      cwd: run.cwd as string,
      timeout_s: run.timeout_s as number,
      env: run.env as Readonly<Record<string, string>>,
    },
    mutants: entries.map((entry) => ({ ref: entry.ref as string })),
  };
}

export class CustomerTestInputError extends Error {}

function realpathWithin(root: string, path: string): boolean {
  const within = relative(realpathSync(root), realpathSync(path));
  return within !== ".." && !within.startsWith(`..${sep}`) && !isAbsolute(within);
}

export function presenceIn(root: string): CustomerTestContext["present"] {
  return (path, type) => {
    try {
      const entry = statSync(join(root, path));
      if (!(type === "file" ? entry.isFile() : entry.isDirectory())) return "absent";
      return realpathWithin(root, join(root, path)) ? "present" : "outside";
    } catch {
      return "absent";
    }
  };
}

export function readManifestJson(path: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    throw new CustomerTestInputError(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new CustomerTestInputError(`${path}: not valid JSON`);
  }
}

export function validateManifestFile(path: string, consumerRoot: string): CustomerTestValidation {
  const absolute = resolve(path);
  return validateCustomerTestManifest(readManifestJson(absolute), {
    directoryName: basename(dirname(absolute)),
    present: presenceIn(consumerRoot),
  });
}

export function problemLines(path: string, problems: readonly CustomerTestProblem[]): string[] {
  return problems.map((problem) => `${path} ${problem.path} ${problem.code}: ${problem.detail}`);
}

export function discoverManifests(consumerRoot: string, focus: string): string[] {
  const directory = join(consumerRoot, "customer-tests", focus);
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch (error) {
    throw new CustomerTestInputError(`${directory}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const manifests = names.filter((name) => name.endsWith(".json")).sort().map((name) => join(directory, name));
  if (manifests.length === 0) throw new CustomerTestInputError(`${directory}: no customer-test manifests (*.json)`);
  return manifests;
}

export type PatchOutcome =
  | { readonly applied: true; readonly bytes: Uint8Array }
  | { readonly applied: false; readonly reason: string };

interface Hunk {
  readonly oldStart: number;
  readonly oldCount: number;
  readonly oldLines: readonly string[];
  readonly newLines: readonly string[];
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u;

function parseHunks(patchText: string): { readonly hunks: readonly Hunk[] } | { readonly reason: string } {
  const lines = patchText.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  let index = lines.findIndex((line) => line.startsWith("@@ "));
  if (index < 0) return { reason: "the patch has no hunk" };
  const hunks: Hunk[] = [];
  while (index < lines.length) {
    const header = (lines[index] ?? "").match(HUNK_HEADER);
    if (header === null) return { reason: `line ${index + 1} of the patch is not a hunk header` };
    const oldStart = Number(header[1]);
    const oldCount = header[2] === undefined ? 1 : Number(header[2]);
    const newCount = header[4] === undefined ? 1 : Number(header[4]);
    let oldRemaining = oldCount;
    let newRemaining = newCount;
    const oldLines: string[] = [];
    const newLines: string[] = [];
    index += 1;
    while (oldRemaining > 0 || newRemaining > 0) {
      const line = lines[index];
      if (line === undefined) return { reason: "the patch ends inside a hunk" };
      const text = line.slice(1);
      if (line.startsWith(" ") && oldRemaining > 0 && newRemaining > 0) {
        oldLines.push(text);
        newLines.push(text);
        oldRemaining -= 1;
        newRemaining -= 1;
      } else if (line.startsWith("-") && oldRemaining > 0) {
        oldLines.push(text);
        oldRemaining -= 1;
      } else if (line.startsWith("+") && newRemaining > 0) {
        newLines.push(text);
        newRemaining -= 1;
      } else {
        return { reason: `line ${index + 1} of the patch does not fit its hunk header` };
      }
      index += 1;
    }
    hunks.push({ oldStart, oldCount, oldLines, newLines });
  }
  return { hunks };
}

export function applyUnifiedDiff(target: Uint8Array, patchText: string): PatchOutcome {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(target);
  } catch {
    return { applied: false, reason: "the artifact is not valid UTF-8" };
  }
  const parsed = parseHunks(patchText);
  if ("reason" in parsed) return { applied: false, reason: parsed.reason };
  const lines = text.split("\n");
  const finalNewline = text.endsWith("\n");
  if (finalNewline) lines.pop();
  const output: string[] = [];
  let cursor = 0;
  for (const [number, hunk] of parsed.hunks.entries()) {
    const start = hunk.oldCount === 0 ? hunk.oldStart : hunk.oldStart - 1;
    if (start < cursor || start + hunk.oldLines.length > lines.length) {
      return { applied: false, reason: `hunk ${number + 1} lies outside the artifact at line ${hunk.oldStart}` };
    }
    for (const [offset, expected] of hunk.oldLines.entries()) {
      if (lines[start + offset] !== expected) {
        return { applied: false, reason: `hunk ${number + 1}: line ${start + offset + 1} of the artifact does not match the patch` };
      }
    }
    output.push(...lines.slice(cursor, start), ...hunk.newLines);
    cursor = start + hunk.oldLines.length;
  }
  output.push(...lines.slice(cursor));
  const joined = output.join("\n");
  return { applied: true, bytes: new TextEncoder().encode(finalNewline ? `${joined}\n` : joined) };
}

export type RunKey = "pinned" | "current" | "neutral_control" | "mutant";

export interface PlannedRun {
  readonly key: RunKey;
  readonly ref: string | null;
  readonly directory: string;
  readonly artifactPath: string;
  readonly bytes: Uint8Array;
  readonly cwd: string;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
}

export interface PlannedMutant {
  readonly ref: string;
  readonly run: PlannedRun | null;
  readonly reason: string | null;
}

export type PlanRefusal = "pinned_sha_mismatch" | "mutant_not_applicable";

export interface RunPlan {
  readonly refusal: PlanRefusal | null;
  readonly pinned: PlannedRun | null;
  readonly current: PlannedRun | null;
  readonly neutralControl: PlannedRun | null;
  readonly mutants: readonly PlannedMutant[];
}

export interface BaseEnvironment {
  readonly PATH: string;
  readonly HOME: string;
}

export interface PlanInput {
  readonly manifest: CustomerTestManifest;
  readonly pinnedBytes: Uint8Array;
  readonly currentBytes: Uint8Array | null;
  readonly currentName: string;
  readonly patches: ReadonlyMap<string, string>;
  readonly workRoot: string;
  readonly environment: BaseEnvironment;
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes);
}

function safeName(name: string): string {
  const leaf = basename(name);
  return leaf === "" || leaf === "." || leaf === ".." ? "artifact" : leaf;
}

function expandArgv(argv: readonly string[], artifactPath: string, pin: string | null): string[] {
  const expanded: string[] = [];
  for (const entry of argv) {
    if (entry === PLACEHOLDER_ARTIFACT) expanded.push(artifactPath);
    else if (entry === PLACEHOLDER_SHA256) {
      if (pin !== null) expanded.push(pin);
    } else expanded.push(entry);
  }
  return expanded;
}

function scrubbedEnvironment(
  base: BaseEnvironment,
  runEnv: Readonly<Record<string, string>>,
  artifactPath: string,
  pin: string | null,
  temporaryDirectory: string,
): Record<string, string> {
  const environment: Record<string, string> = { PATH: base.PATH, HOME: base.HOME, TMPDIR: temporaryDirectory };
  for (const [name, entry] of Object.entries(runEnv)) {
    if (entry === PLACEHOLDER_ARTIFACT) environment[name] = artifactPath;
    else if (entry === PLACEHOLDER_SHA256) environment[name] = pin ?? "";
    else environment[name] = entry;
  }
  return environment;
}

export function planCustomerTestRuns(input: PlanInput): RunPlan {
  const { manifest } = input;
  const pin = manifest.artifact.sha256;
  const mutantRefs = manifest.mutants.map((entry) => entry.ref);
  const refused = (refusal: PlanRefusal, mutants: readonly PlannedMutant[]): RunPlan => ({
    refusal,
    pinned: null,
    current: null,
    neutralControl: null,
    mutants: mutants.map((entry) => ({ ref: entry.ref, run: null, reason: entry.reason })),
  });
  if (sha256Bytes(input.pinnedBytes) !== pin) {
    return refused("pinned_sha_mismatch", mutantRefs.map((ref) => ({ ref, run: null, reason: null })));
  }

  let counter = 0;
  const build = (key: RunKey, ref: string | null, name: string, bytes: Uint8Array, withPin: boolean): PlannedRun => {
    const directory = join(input.workRoot, `run-${counter}`);
    counter += 1;
    const artifactPath = join(directory, "artifact", safeName(name));
    const runPin = withPin ? pin : null;
    return {
      key,
      ref,
      directory,
      artifactPath,
      bytes,
      cwd: manifest.run.cwd,
      argv: expandArgv(manifest.run.argv, artifactPath, runPin),
      env: scrubbedEnvironment(input.environment, manifest.run.env, artifactPath, runPin, join(directory, "tmp")),
      timeoutMs: manifest.run.timeout_s * 1000,
    };
  };

  const pinnedName = manifest.fixture ?? manifest.artifact.fetch;
  const pinned = build("pinned", null, pinnedName, input.pinnedBytes, true);
  const current = input.currentBytes === null ? null : build("current", null, input.currentName, input.currentBytes, false);
  const withLf = new Uint8Array(input.pinnedBytes.length + 1);
  withLf.set(input.pinnedBytes);
  withLf[input.pinnedBytes.length] = 0x0a;
  const neutralControl = build("neutral_control", null, pinnedName, withLf, false);

  const mutants: PlannedMutant[] = [];
  let unapplicable = false;
  for (const ref of mutantRefs) {
    const patch = input.patches.get(ref);
    const outcome: PatchOutcome = patch === undefined ? { applied: false, reason: "the patch was not read" } : applyUnifiedDiff(input.pinnedBytes, patch);
    if (outcome.applied) {
      mutants.push({ ref, run: build("mutant", ref, pinnedName, outcome.bytes, false), reason: null });
    } else {
      unapplicable = true;
      mutants.push({ ref, run: null, reason: outcome.reason });
    }
  }
  if (unapplicable) return refused("mutant_not_applicable", mutants);
  return { refusal: null, pinned, current, neutralControl, mutants };
}

export interface ProcessOutcome {
  readonly exit: number | null;
  readonly timedOut: boolean;
  readonly stderrTail: string;
  readonly spawnError: string | null;
}

interface ProcessSpec {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly deadlineMs: number;
  readonly killGraceMs: number;
}

function runProcess(spec: ProcessSpec): Promise<ProcessOutcome> {
  return new Promise((resolveOutcome) => {
    let child: ChildProcess;
    try {
      child = spawn(spec.file, [...spec.args], {
        cwd: spec.cwd,
        env: { ...spec.env },
        stdio: ["ignore", "ignore", "pipe"],
        detached: true,
        shell: false,
      });
    } catch (error) {
      resolveOutcome({ exit: null, timedOut: false, stderrTail: "", spawnError: error instanceof Error ? error.message : String(error) });
      return;
    }

    let stderrTail = "";
    let timedOut = false;
    let settled = false;
    let exitCode: number | null = null;
    let spawnError: string | null = null;
    let deadlineTimer: NodeJS.Timeout | undefined;
    let graceTimer: NodeJS.Timeout | undefined;
    let drainTimer: NodeJS.Timeout | undefined;

    child.stderr?.on("data", (chunk: Buffer) => {
      stderrTail = (stderrTail + decodeText(chunk)).slice(-STDERR_TAIL_BYTES);
    });

    const killGroup = (signal: NodeJS.Signals): void => {
      const pid = child.pid;
      if (pid === undefined) return;
      try {
        process.kill(-pid, signal);
      } catch {
        try {
          child.kill(signal);
        } catch {
          return;
        }
      }
    };

    const settle = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(deadlineTimer);
      clearTimeout(graceTimer);
      clearTimeout(drainTimer);
      child.stdout?.destroy();
      child.stderr?.destroy();
      resolveOutcome({ exit: timedOut ? null : exitCode, timedOut, stderrTail, spawnError });
    };

    const terminate = (): void => {
      killGroup("SIGTERM");
      graceTimer = setTimeout(() => killGroup("SIGKILL"), spec.killGraceMs);
    };

    child.on("error", (error) => {
      spawnError = error.message;
      settle();
    });
    child.on("exit", (code) => {
      exitCode = code;
      clearTimeout(deadlineTimer);
      clearTimeout(graceTimer);
      if (timedOut) killGroup("SIGKILL");
      drainTimer = setTimeout(settle, DRAIN_MS);
    });
    child.on("close", settle);

    deadlineTimer = setTimeout(() => {
      timedOut = true;
      terminate();
    }, spec.deadlineMs);
  });
}

interface GitOutcome {
  readonly exit: number | null;
  readonly stdout: Uint8Array;
  readonly detail: string;
}

function runGit(root: string, args: readonly string[]): GitOutcome {
  const result = gitSpawnSync(root, args, {
    timeout: GIT_DEADLINE_MS,
    killSignal: "SIGKILL",
    maxBuffer: GIT_OUTPUT_LIMIT_BYTES,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const timedOut = result.error !== undefined && "code" in result.error && result.error.code === "ETIMEDOUT";
  const detail = timedOut ? "timed out" : result.error?.message ?? decodeText(result.stderr ?? new Uint8Array()).trim();
  return { exit: result.status, stdout: result.stdout ?? new Uint8Array(), detail };
}

function gitText(root: string, args: readonly string[]): string {
  const outcome = runGit(root, args);
  if (outcome.exit !== 0) {
    throw new CustomerTestInputError(`git ${args.join(" ")} in ${root}: ${outcome.detail || `exit ${String(outcome.exit)}`}`);
  }
  return decodeText(outcome.stdout);
}

export const CUSTOMER_TEST_REFUSALS = [
  "consumer_not_on_main",
  "consumer_dirty",
  "pinned_sha_mismatch",
  "hash_sensitive",
  "mutant_not_applicable",
  "mutant_not_red",
  "timeout",
  "wrote_outside_temp",
] as const;
export type CustomerTestRefusal = (typeof CUSTOMER_TEST_REFUSALS)[number];

export interface MutantResult {
  readonly ref: string;
  readonly red: boolean;
  readonly exit: number | null;
}

export interface CustomerTestResult {
  readonly schema: typeof CUSTOMER_TEST_RESULT_SCHEMA_ID;
  readonly id: string;
  readonly consumer_commit: string;
  readonly upstream_commit: string;
  readonly current_path: string;
  readonly pass_pinned: boolean;
  readonly pass_current: boolean;
  readonly neutral_control_pass: boolean;
  readonly mutants: readonly MutantResult[];
  readonly exit: {
    readonly pinned: number | null;
    readonly current: number | null;
    readonly neutral_control: number | null;
  };
  readonly duration_ms: number;
  readonly refusal: CustomerTestRefusal | null;
  readonly pass: boolean;
}

export interface CustomerTestSummary {
  readonly schema: typeof CUSTOMER_TEST_SUMMARY_SCHEMA_ID;
  readonly tests: number;
  readonly passed: number;
  readonly failed: number;
  readonly refused: number;
}

export interface CustomerTestReport {
  readonly results: readonly CustomerTestResult[];
  readonly summary: CustomerTestSummary;
}

export interface RunCustomerTestsOptions {
  readonly consumer: string;
  readonly upstream: string;
  readonly manifestPaths: readonly string[];
  readonly currentPath: string | null;
  readonly environment: BaseEnvironment;
  readonly clock?: () => number;
  readonly killGraceMs?: number;
  readonly onDiagnostic?: (id: string, label: string, stderrTail: string) => void;
}

interface RunWorld {
  readonly consumer: string;
  readonly consumerAsPassed: string;
  readonly upstream: string;
  readonly consumerCommit: string;
  readonly upstreamCommit: string;
  readonly currentPath: string | null;
  readonly environment: BaseEnvironment;
  readonly clock: () => number;
  readonly killGraceMs: number;
  readonly runRefusal: CustomerTestRefusal | null;
  readonly onDiagnostic: ((id: string, label: string, stderrTail: string) => void) | undefined;
}

function consumerStatus(consumer: string): string {
  return gitText(consumer, ["-c", "status.showUntrackedFiles=all", "status", "--porcelain"]);
}

type TreeEntryType = "file" | "directory" | "symlink" | "other" | "unreadable";

interface TreeEntry {
  readonly path: string;
  readonly type: TreeEntryType;
  readonly mode: number;
  readonly content: string;
}

function errorCode(error: unknown): string {
  return error instanceof Error && "code" in error ? String(error.code) : "error";
}

function fileSha256(path: string): string {
  const hash = createHash("sha256");
  const buffer = Buffer.allocUnsafe(DIGEST_CHUNK_BYTES);
  const descriptor = openSync(path, "r");
  try {
    for (let read = readSync(descriptor, buffer, 0, buffer.length, null); read > 0; read = readSync(descriptor, buffer, 0, buffer.length, null)) {
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    closeSync(descriptor);
  }
  return hash.digest("hex");
}

function treeEntry(absolute: string, path: string): TreeEntry {
  try {
    const stats = lstatSync(absolute);
    const mode = stats.mode & 0o7777;
    if (stats.isSymbolicLink()) return { path, type: "symlink", mode, content: readlinkSync(absolute) };
    if (stats.isDirectory()) return { path, type: "directory", mode, content: "" };
    if (stats.isFile()) return { path, type: "file", mode, content: fileSha256(absolute) };
    return { path, type: "other", mode, content: "" };
  } catch (error) {
    return { path, type: "unreadable", mode: 0, content: errorCode(error) };
  }
}

function collectTree(root: string): TreeEntry[] {
  const entries: TreeEntry[] = [];
  const pending: string[] = [""];
  for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
    const absolute = path === "" ? root : join(root, path);
    const entry = treeEntry(absolute, path === "" ? "." : path);
    if (entry.type !== "directory") {
      entries.push(entry);
      continue;
    }
    try {
      for (const name of readdirSync(absolute)) pending.push(path === "" ? name : join(path, name));
      entries.push(entry);
    } catch (error) {
      entries.push({ path: entry.path, type: "unreadable", mode: 0, content: errorCode(error) });
    }
  }
  return entries;
}

export function treeDigest(root: string): string {
  const entries = collectTree(root).sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return sha256Bytes(canonicalJson(entries.map((entry) => [entry.path, entry.type, entry.mode, entry.content])));
}

function fileContainsBytes(path: string, needle: Uint8Array): boolean {
  const buffer = Buffer.allocUnsafe(DIGEST_CHUNK_BYTES + needle.length - 1);
  const descriptor = openSync(path, "r");
  let carried = 0;
  try {
    for (let read = readSync(descriptor, buffer, carried, DIGEST_CHUNK_BYTES, null); read > 0; read = readSync(descriptor, buffer, carried, DIGEST_CHUNK_BYTES, null)) {
      const total = carried + read;
      if (buffer.subarray(0, total).includes(needle)) return true;
      carried = Math.min(needle.length - 1, total);
      buffer.copy(buffer, 0, total - carried, total);
    }
    return false;
  } finally {
    closeSync(descriptor);
  }
}

function neutralizeClone(consumer: string, clone: string, consumerAsPassed: string): void {
  gitText(clone, ["reflog", "expire", "--expire=now", "--all"]);
  try {
    const needles = [
      ...new Set([consumerAsPassed, consumerAsPassed.replace(/(?!^)\/+$/u, ""), resolve(consumer), realpathSync(consumer)]),
    ].map((path) => Buffer.from(path));
    const pending = [join(clone, ".git")];
    let scanned = 0;
    for (let directory = pending.pop(); directory !== undefined; directory = pending.pop()) {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
          pending.push(path);
        } else if (entry.isFile()) {
          scanned += 1;
          if (needles.some((needle) => fileContainsBytes(path, needle))) {
            throw new CustomerTestInputError(`clone neutralisation failed: ${path} names the real consumer`);
          }
        }
      }
    }
    if (scanned === 0) throw new CustomerTestInputError(`clone neutralisation failed: no regular files under ${join(clone, ".git")}`);
  } catch (error) {
    if (error instanceof CustomerTestInputError) throw error;
    throw new CustomerTestInputError(`clone neutralisation failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function cloneConsumer(consumer: string, consumerCommit: string, clone: string, consumerAsPassed = consumer): boolean {
  gitText(dirname(clone), ["clone", "--quiet", "--no-hardlinks", "--branch", CLONE_BRANCH, "--", consumer, clone]);
  gitText(clone, ["remote", "remove", CLONE_ORIGIN_REMOTE]);
  neutralizeClone(consumer, clone, consumerAsPassed);
  return gitText(clone, ["rev-parse", "--verify", "HEAD^{commit}"]).trim() === consumerCommit;
}

function cloneWorkingDirectory(clone: string, cwd: string): string {
  const target = join(clone, cwd);
  let inside = false;
  try {
    inside = statSync(target).isDirectory() && realpathWithin(clone, target);
  } catch {
    inside = false;
  }
  if (!inside) throw new CustomerTestInputError(`run.cwd ${shown(cwd)} is not a directory inside the clone of the consumer's main`);
  return target;
}

function gitShow(upstream: string, commit: string, path: string): Uint8Array | null {
  const outcome = runGit(upstream, ["show", `${commit}:${path}`]);
  return outcome.exit === 0 ? outcome.stdout : null;
}

function readConsumerFile(consumer: string, path: string): Buffer {
  try {
    return readFileSync(join(consumer, path));
  } catch (error) {
    throw new CustomerTestInputError(`${join(consumer, path)}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function runOneTest(manifest: CustomerTestManifest, world: RunWorld): Promise<CustomerTestResult> {
  const started = world.clock();
  const currentPath = world.currentPath ?? manifest.artifact.fetch;
  let passPinned = false;
  let passCurrent = false;
  let neutralPass = false;
  let exits: CustomerTestResult["exit"] = { pinned: null, current: null, neutral_control: null };
  let mutantResults: readonly MutantResult[] = manifest.mutants.map((entry) => ({ ref: entry.ref, red: false, exit: null }));
  let refusal: CustomerTestRefusal | null = world.runRefusal;

  const finish = (): CustomerTestResult => ({
    schema: CUSTOMER_TEST_RESULT_SCHEMA_ID,
    id: manifest.id,
    consumer_commit: world.consumerCommit,
    upstream_commit: world.upstreamCommit,
    current_path: currentPath,
    pass_pinned: passPinned,
    pass_current: passCurrent,
    neutral_control_pass: neutralPass,
    mutants: mutantResults,
    exit: exits,
    duration_ms: world.clock() - started,
    refusal,
    pass: refusal === null && passPinned && passCurrent && neutralPass && mutantResults.every((entry) => entry.red),
  });

  if (refusal !== null) return finish();
  if (manifest.fixture === null) {
    throw new CustomerTestInputError(`${manifest.id}: the manifest has no fixture, so the runner has no pinned bytes`);
  }

  const pinnedBytes = readConsumerFile(world.consumer, manifest.fixture);
  const currentBytes = gitShow(world.upstream, world.upstreamCommit, currentPath);
  const patches = new Map<string, string>();
  for (const entry of manifest.mutants) patches.set(entry.ref, decodeText(readConsumerFile(world.consumer, entry.ref)));

  const workRoot = mkdtempSync(join(tmpdir(), CUSTOMER_TEST_TMP_PREFIX));
  try {
    const plan = planCustomerTestRuns({
      manifest,
      pinnedBytes,
      currentBytes,
      currentName: currentPath,
      patches,
      workRoot,
      environment: world.environment,
    });
    if (plan.refusal !== null || plan.pinned === null || plan.neutralControl === null) {
      refusal = plan.refusal ?? "pinned_sha_mismatch";
      return finish();
    }

    let halted = false;
    const step = async (run: PlannedRun, label: string): Promise<ProcessOutcome> => {
      const before = treeDigest(world.consumer);
      mkdirSync(dirname(run.artifactPath), { recursive: true });
      mkdirSync(run.env.TMPDIR ?? join(run.directory, "tmp"), { recursive: true });
      writeFileSync(run.artifactPath, run.bytes);
      const clone = join(run.directory, "clone");
      let outcome: ProcessOutcome = { exit: null, timedOut: false, stderrTail: "", spawnError: null };
      let cloned = false;
      try {
        cloned = cloneConsumer(world.consumer, world.consumerCommit, clone, world.consumerAsPassed);
        if (cloned) {
          outcome = await runProcess({
            file: run.argv[0] ?? "",
            args: run.argv.slice(1),
            cwd: cloneWorkingDirectory(clone, run.cwd),
            env: run.env,
            deadlineMs: run.timeoutMs,
            killGraceMs: world.killGraceMs,
          });
        }
      } finally {
        rmSync(run.directory, { recursive: true, force: true });
      }
      const after = treeDigest(world.consumer);
      if (before !== after) {
        refusal ??= "wrote_outside_temp";
        halted = true;
      } else if (!cloned) {
        refusal ??= "consumer_not_on_main";
        halted = true;
      } else if (outcome.timedOut) {
        refusal ??= "timeout";
        halted = true;
      }
      const detail = outcome.spawnError ?? outcome.stderrTail;
      if (outcome.exit !== 0 && detail.length > 0) world.onDiagnostic?.(manifest.id, label, detail);
      return outcome;
    };

    const pinnedOutcome = await step(plan.pinned, "pinned");
    exits = { ...exits, pinned: pinnedOutcome.exit };
    passPinned = pinnedOutcome.exit === 0;

    if (!halted && plan.current !== null) {
      const outcome = await step(plan.current, "current");
      exits = { ...exits, current: outcome.exit };
      passCurrent = outcome.exit === 0;
    }

    if (!halted) {
      const outcome = await step(plan.neutralControl, "neutral control");
      exits = { ...exits, neutral_control: outcome.exit };
      neutralPass = outcome.exit === 0;
      if (!halted && !neutralPass && passPinned) {
        refusal ??= "hash_sensitive";
        halted = true;
      }
    }

    const results: MutantResult[] = [];
    for (const entry of plan.mutants) {
      if (halted || entry.run === null) {
        results.push({ ref: entry.ref, red: false, exit: null });
        continue;
      }
      const outcome = await step(entry.run, `mutant ${entry.ref}`);
      if (outcome.exit === 0) refusal ??= "mutant_not_red";
      results.push({ ref: entry.ref, red: outcome.exit !== null && outcome.exit !== 0, exit: outcome.exit });
    }
    mutantResults = results;
    return finish();
  } finally {
    rmSync(workRoot, { recursive: true, force: true });
  }
}

function insideDirectory(root: string, path: string): boolean {
  try {
    return realpathSync(root) !== realpathSync(path) && realpathWithin(root, path);
  } catch {
    return false;
  }
}

export async function runCustomerTests(options: RunCustomerTestsOptions): Promise<CustomerTestReport> {
  if (!isAbsolute(options.consumer)) {
    throw new CustomerTestInputError(`--consumer ${JSON.stringify(options.consumer)} must be an absolute path`);
  }
  const consumer = resolve(options.consumer);
  const upstream = resolve(options.upstream);
  const manifests: CustomerTestManifest[] = [];
  const failures: string[] = [];
  for (const path of options.manifestPaths) {
    const absolute = resolve(path);
    if (!insideDirectory(consumer, absolute)) {
      failures.push(`${path}: the manifest is not inside the consumer checkout`);
      continue;
    }
    const validation = validateManifestFile(absolute, consumer);
    if (validation.valid) manifests.push(parseCustomerTestManifest(readManifestJson(absolute)));
    else failures.push(...problemLines(path, validation.problems));
  }
  if (failures.length > 0) throw new CustomerTestInputError(failures.join("\n"));

  const environment = options.environment;
  const consumerCommit = gitText(consumer, ["rev-parse", "--verify", "HEAD^{commit}"]).trim();
  const upstreamCommit = gitText(upstream, ["rev-parse", "--verify", "refs/heads/main^{commit}"]).trim();
  const head = runGit(consumer, ["symbolic-ref", "-q", "HEAD"]);
  const onMain = head.exit === 0 && decodeText(head.stdout).trim() === "refs/heads/main";
  let runRefusal: CustomerTestRefusal | null = null;
  if (!onMain) runRefusal = "consumer_not_on_main";
  else if (consumerStatus(consumer).length > 0) runRefusal = "consumer_dirty";

  const world: RunWorld = {
    consumer,
    consumerAsPassed: options.consumer,
    upstream,
    consumerCommit,
    upstreamCommit,
    currentPath: options.currentPath,
    environment,
    clock: options.clock ?? Date.now,
    killGraceMs: options.killGraceMs ?? CUSTOMER_TEST_KILL_GRACE_MS,
    runRefusal,
    onDiagnostic: options.onDiagnostic,
  };
  const results: CustomerTestResult[] = [];
  for (const manifest of manifests) results.push(await runOneTest(manifest, world));
  const passed = results.filter((entry) => entry.pass).length;
  const refused = results.filter((entry) => entry.refusal !== null).length;
  return {
    results,
    summary: {
      schema: CUSTOMER_TEST_SUMMARY_SCHEMA_ID,
      tests: results.length,
      passed,
      failed: results.length - passed - refused,
      refused,
    },
  };
}

export function reportLines(report: CustomerTestReport): string[] {
  return [...report.results.map((entry) => canonicalJson(entry)), canonicalJson(report.summary)];
}
