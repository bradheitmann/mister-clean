import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  PLACEHOLDER_ARTIFACT,
  PLACEHOLDER_SHA256,
  parseCustomerTestManifest,
  problemLines,
  readManifestJson,
  validateManifestFile,
  type CustomerTestManifest,
  type CustomerTestProblem,
} from "../src/customer-test.js";
import { isRecord, typeName } from "../src/eval-row.js";
import { isTimestamp } from "../src/timestamp.js";

export const CUSTOMER_TESTS_README_PATH = "customer-tests/README.md";
export const CUSTOMER_TESTS_MANIFEST_PATH = "customer-tests/model-atlas/registry-join.json";
const GENERATOR_PATH = "scripts/generate_customer_tests_readme.ts";
export const CUSTOMER_TESTS_README_COMMAND = `bun ${GENERATOR_PATH}`;
const CUSTOMER_TESTS_README_MAX_SEQUENCE = 999999999;
const FIXTURES_PATH = "customer-tests/model-atlas/fixtures";
const FIXTURE_PREFIX = "model-atlas.export-";
const VERSION_PATTERN = /^(\d{4})\.(\d{2})\.(\d{2})-(\d+)$/u;
const README_DISPLAY_WORD_PATTERN = /^[A-Za-z0-9_@%+=:,./-]+$/u;
const README_DISPLAY_WORD_NEED = "one README display word using ASCII letters, digits and _@%+=:,./-";
const FIXTURE_UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });
const VERSION_NEED = `expected YYYY.MM.DD-N with a real calendar day and N from 1 to ${CUSTOMER_TESTS_README_MAX_SEQUENCE} with no leading zero`;
const DAY_NEED = "expected a whole timestamp accepted by the record profile; its first ten characters are a real calendar day in YYYY-MM-DD form";

interface CalendarDay {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly text: string;
}

interface ParsedVersion {
  readonly date: CalendarDay;
  readonly sequence: number;
}

export interface CustomerTestsReadmeFixture {
  readonly path: string;
  readonly schema: string;
  readonly exportVersion: string;
  readonly version: ParsedVersion;
  readonly day: CalendarDay;
}

interface CustomerTestsReadmeFixturePresence {
  readonly path: string;
  readonly declaredVersion: string | null;
}

type FixtureDecode =
  | { readonly fixture: CustomerTestsReadmeFixture; readonly problems: readonly []; readonly declaredVersion: string }
  | { readonly fixture: null; readonly problems: readonly string[]; readonly declaredVersion: string | null };

type Preparation =
  | { readonly rendered: string; readonly problems: null }
  | { readonly rendered: null; readonly problems: readonly string[] };

const CUSTOMER_TESTS_README_NOTES: Readonly<Record<string, string>> = {
  "2026.11.03-1": "deepseek-flash re-identified as deepseek-v4.1-flash",
  "2026.12.16-2": "2026.12.16-1 was an intermediate pin and is skipped",
  "2026.12.20-3": "schema `model-atlas.export/2`, which adds route tariff money; 2026.12.20-1 and 2026.12.20-2 were intermediate pins and are skipped",
};

function shown(value: string | null | undefined): string {
  return value === undefined || value === null ? "<absent>" : JSON.stringify(value);
}

function shownDisplayWord(value: string): string {
  let result = '"';
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const character = value[index]!;
    if (code < 0x20 || code > 0x7e) result += `\\u${code.toString(16).padStart(4, "0")}`;
    else if (character === '"' || character === "\\") result += `\\${character}`;
    else result += character;
  }
  return `${result}"`;
}

function calendarDay(yearText: string, monthText: string, dayText: string): CalendarDay | undefined {
  const text = `${yearText}-${monthText}-${dayText}`;
  if (!isTimestamp(`${text}T00:00:00Z`, "record")) return undefined;
  return { year: Number(yearText), month: Number(monthText), day: Number(dayText), text };
}

function parseVersion(version: string): ParsedVersion | undefined {
  const match = VERSION_PATTERN.exec(version);
  if (match === null) return undefined;
  const sequenceText = match[4]!;
  if (sequenceText.length > 1 && sequenceText.startsWith("0")) return undefined;
  const sequence = Number(sequenceText);
  if (sequence < 1 || sequence > CUSTOMER_TESTS_README_MAX_SEQUENCE) return undefined;
  const date = calendarDay(match[1]!, match[2]!, match[3]!);
  if (date === undefined) return undefined;
  return { date, sequence };
}

function parseAsOfDay(asOf: string): CalendarDay | undefined {
  if (!isTimestamp(asOf, "record")) return undefined;
  const text = asOf.slice(0, 10);
  return {
    year: Number(text.slice(0, 4)),
    month: Number(text.slice(5, 7)),
    day: Number(text.slice(8, 10)),
    text,
  };
}

function compareVersions(left: ParsedVersion, right: ParsedVersion): number {
  for (const field of ["year", "month", "day"] as const) {
    const difference = left.date[field] - right.date[field];
    if (difference !== 0) return difference;
  }
  return left.sequence - right.sequence;
}

function orderedFixtures(fixtures: readonly CustomerTestsReadmeFixture[]): CustomerTestsReadmeFixture[] {
  return [...fixtures].sort((left, right) => compareVersions(left.version, right.version));
}

export function decodeCustomerTestsReadmeFixture(path: string, value: unknown): FixtureDecode {
  if (!isRecord(value)) {
    return {
      fixture: null,
      problems: [`${path}: expected an object with string fields schema, export_version and as_of; found ${typeName(value)}`],
      declaredVersion: null,
    };
  }
  const problems: string[] = [];
  const fields = [["schema", value.schema], ["export_version", value.export_version], ["as_of", value.as_of]] as const;
  for (const [field, fieldValue] of fields) {
    if (typeof fieldValue !== "string") {
      problems.push(`${path}: ${field} is ${fieldValue === undefined ? "<absent>" : typeName(fieldValue)}; expected a string`);
    }
  }
  const schema = typeof value.schema === "string" ? value.schema : undefined;
  const declaredVersion = typeof value.export_version === "string" ? value.export_version : null;
  const asOf = typeof value.as_of === "string" ? value.as_of : undefined;
  if (schema !== undefined && !README_DISPLAY_WORD_PATTERN.test(schema)) {
    problems.push(`${path}: schema is ${shownDisplayWord(schema)}; expected ${README_DISPLAY_WORD_NEED}`);
  }
  let version: ParsedVersion | undefined;
  if (declaredVersion !== null) {
    version = parseVersion(declaredVersion);
    if (version === undefined) problems.push(`${path}: export_version is ${shown(declaredVersion)}; ${VERSION_NEED}`);
    const expectedName = `${FIXTURE_PREFIX}${declaredVersion}.json`;
    if (basename(path) !== expectedName) {
      problems.push(`${path}: file name is ${shown(basename(path))}; expected ${shown(expectedName)} to carry its export_version`);
    }
  }
  const day = asOf === undefined ? undefined : parseAsOfDay(asOf);
  if (asOf !== undefined && day === undefined) problems.push(`${path}: as_of is ${shown(asOf)}; ${DAY_NEED}`);
  if (problems.length > 0) return { fixture: null, problems, declaredVersion };
  if (schema === undefined || declaredVersion === null || version === undefined || day === undefined) {
    throw new Error(`bug: fixture decoder accepted an incomplete value at ${path}`);
  }
  return { fixture: { path, schema, exportVersion: declaredVersion, version, day }, problems: [], declaredVersion };
}

function customerTestsRunCommandProblems(manifest: CustomerTestManifest): string[] {
  const problems: string[] = [];
  manifest.run.argv.forEach((argument, index) => {
    if (argument === PLACEHOLDER_SHA256) return;
    const resolved = argument === PLACEHOLDER_ARTIFACT ? manifest.fixture : argument;
    if (resolved === null) return;
    if (!README_DISPLAY_WORD_PATTERN.test(resolved)) {
      const seen = argument === PLACEHOLDER_ARTIFACT ? `${shownDisplayWord(argument)} as ${shownDisplayWord(resolved)}` : shownDisplayWord(argument);
      problems.push(`${CUSTOMER_TESTS_MANIFEST_PATH}: run.argv[${index}] is ${seen}; expected one shell word, ${README_DISPLAY_WORD_NEED}`);
    }
  });
  return problems;
}

function customerTestsRunCommand(manifest: CustomerTestManifest): string {
  return manifest.run.argv.map((argument) => {
    if (argument === PLACEHOLDER_ARTIFACT) return manifest.fixture ?? "";
    if (argument === PLACEHOLDER_SHA256) return "<sha256>";
    return argument;
  }).join(" ");
}

export function renderCustomerTestsReadme(
  manifest: CustomerTestManifest,
  fixtures: readonly CustomerTestsReadmeFixture[],
  notes: Readonly<Record<string, string>> = CUSTOMER_TESTS_README_NOTES,
): string {
  const history = orderedFixtures(fixtures).map((fixture) => {
    let detail = fixture.day.text;
    if (fixture.exportVersion === manifest.artifact.version) detail += ", the pin tested here";
    const note = notes[fixture.exportVersion];
    if (note !== undefined) detail += `; ${note}`;
    return `${fixture.exportVersion} (${detail})`;
  }).join(" → ");
  return `# Customer tests

Tests this repository keeps against artifacts other repositories publish, in the \`customer-test/1\` format (\`project/planning/BATTERY-RUNNER-PLAN.md\`). Each test consumes a pinned, published artifact by version and sha256, never a live dependency on another repository, and carries fail-without mutants.

This file is generated by \`${CUSTOMER_TESTS_README_COMMAND}\`.

| Test | Focus | What this repository needs | Artifact |
|---|---|---|---|
| \`model-atlas/registry-join\` | the model-facts registry | Field-evaluation records cite registry records as \`<id>@<export_version>\` and agent cards bind a reasoning level: the export must keep its schema, give ref-safe unique record ids, and state each card's reasoning levels as a fact (a value or an explicit unknown). | \`${manifest.artifact.name}\` ${manifest.artifact.version} |

Run one: \`${customerTestsRunCommand(manifest)}\`.

The vendored export is redistributed here with its publisher's clearance (2026-11-01): its private-source entries are generic, hashed stubs by design.

Pin history: ${history}. The publisher cleared vendoring any version in its PINS.tsv byte for byte. The old fixture stays in \`fixtures/\` as history; only the manifest's pin is tested.
`;
}

function noteProblems(
  notes: Readonly<Record<string, string>>,
  presence: readonly CustomerTestsReadmeFixturePresence[] | null,
): string[] {
  if (presence === null) return [];
  const problems: string[] = [];
  for (const version of Object.keys(notes)) {
    const expectedName = `${FIXTURE_PREFIX}${version}.json`;
    const found = presence.some((fixture) => fixture.declaredVersion === version || basename(fixture.path) === expectedName);
    if (!found) {
      problems.push(`${GENERATOR_PATH}: pin note ${shown(version)} has no fixture; expected a fixture with export_version ${shown(version)}`);
    }
  }
  return problems;
}

export function customerTestsReadmeProblems(
  manifest: CustomerTestManifest,
  fixtureRead: CustomerTestsReadmeFixtureRead,
  notes: Readonly<Record<string, string>> = CUSTOMER_TESTS_README_NOTES,
): string[] {
  const { fixtures, presence, complete } = fixtureRead;
  const problems: string[] = [];
  const pinned = fixtures.find((fixture) => fixture.path === manifest.fixture);
  if (pinned === undefined) {
    if (presence !== null && !presence.some((fixture) => fixture.path === manifest.fixture)) {
      problems.push(`${CUSTOMER_TESTS_MANIFEST_PATH}: fixture is ${shown(manifest.fixture)}; expected the path of a vendored fixture`);
    }
  } else {
    const comparisons = [
      ["artifact.version", manifest.artifact.version, pinned.exportVersion],
      ["artifact.name", manifest.artifact.name, pinned.schema],
      ["artifact.fetch", manifest.artifact.fetch, `exports/${basename(pinned.path)}`],
      ["updated", manifest.updated, pinned.day.text],
    ] as const;
    for (const [field, actual, expected] of comparisons) {
      if (actual !== expected) problems.push(`${CUSTOMER_TESTS_MANIFEST_PATH}: ${field} is ${shown(actual ?? undefined)}; expected ${shown(expected)}`);
    }
    if (complete) {
      const newest = orderedFixtures(fixtures).at(-1);
      if (newest !== undefined && pinned.exportVersion !== newest.exportVersion) {
        problems.push(`${CUSTOMER_TESTS_MANIFEST_PATH}: fixture is ${shown(pinned.path)}; expected newest vendored fixture ${shown(newest.path)}`);
      }
    }
  }
  problems.push(...customerTestsRunCommandProblems(manifest));
  problems.push(...noteProblems(notes, presence));
  return problems;
}

function bufferLines(bytes: Uint8Array): Uint8Array[] {
  const lines: Uint8Array[] = [];
  let start = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] === 0x0a) {
      lines.push(bytes.subarray(start, index));
      start = index + 1;
    }
  }
  lines.push(bytes.subarray(start));
  return lines;
}

function differingHex(left: Uint8Array, right: Uint8Array): { readonly expected: string; readonly found: string } {
  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < left.length - prefix
    && suffix < right.length - prefix
    && left[left.length - suffix - 1] === right[right.length - suffix - 1]
  ) suffix += 1;
  const expected = Buffer.from(left.subarray(prefix, left.length - suffix)).toString("hex") || "<none>";
  const found = Buffer.from(right.subarray(prefix, right.length - suffix)).toString("hex") || "<none>";
  return { expected, found };
}

export function customerTestsReadmeDifference(actual: Uint8Array, expected: Uint8Array): string | undefined {
  if (Buffer.compare(actual, expected) === 0) return undefined;
  const actualLines = bufferLines(actual);
  const expectedLines = bufferLines(expected);
  const length = Math.max(actualLines.length, expectedLines.length);
  let index = 0;
  while (index < length) {
    const actualLine = actualLines[index];
    const expectedLine = expectedLines[index];
    if (actualLine === undefined || expectedLine === undefined || Buffer.compare(actualLine, expectedLine) !== 0) break;
    index += 1;
  }
  const decoder = new TextDecoder("utf-8");
  const expectedBytesLine = expectedLines[index];
  const actualBytesLine = actualLines[index];
  const expectedLine = expectedBytesLine === undefined ? "<missing line>" : decoder.decode(expectedBytesLine);
  const actualLine = actualBytesLine === undefined ? "<missing line>" : decoder.decode(actualBytesLine);
  let difference = `${CUSTOMER_TESTS_README_PATH}:${index + 1}: expected ${shown(expectedLine)}, found ${shown(actualLine)}`;
  if (expectedBytesLine !== undefined && actualBytesLine !== undefined && expectedLine === actualLine) {
    const hex = differingHex(expectedBytesLine, actualBytesLine);
    difference += `; expected differing bytes ${hex.expected}, found differing bytes ${hex.found}`;
  }
  return `${difference}; run ${CUSTOMER_TESTS_README_COMMAND}`;
}

export interface CustomerTestsReadmeFixtureRead {
  readonly fixtures: readonly CustomerTestsReadmeFixture[];
  readonly presence: readonly CustomerTestsReadmeFixturePresence[] | null;
  readonly problems: readonly string[];
  readonly complete: boolean;
}

function readFixtures(rootPath: string): CustomerTestsReadmeFixtureRead {
  const directory = join(rootPath, FIXTURES_PATH);
  const fixtures: CustomerTestsReadmeFixture[] = [];
  const presence: CustomerTestsReadmeFixturePresence[] = [];
  const problems: string[] = [];
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch (error) {
    return {
      fixtures,
      presence: null,
      problems: [`${FIXTURES_PATH}: ${error instanceof Error ? error.message : String(error)}`],
      complete: false,
    };
  }
  for (const name of names.sort()) {
    const path = `${FIXTURES_PATH}/${name}`;
    let bytes: Buffer;
    try {
      bytes = readFileSync(join(rootPath, path));
    } catch (error) {
      problems.push(`${path}: ${error instanceof Error ? error.message : String(error)}; expected readable JSON`);
      presence.push({ path, declaredVersion: null });
      continue;
    }
    let text: string;
    try {
      text = FIXTURE_UTF8_DECODER.decode(bytes);
    } catch (error) {
      problems.push(`${path}: ${error instanceof Error ? error.message : String(error)}; expected valid UTF-8`);
      presence.push({ path, declaredVersion: null });
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (error) {
      problems.push(`${path}: ${error instanceof Error ? error.message : String(error)}; expected readable JSON`);
      presence.push({ path, declaredVersion: null });
      continue;
    }
    const decoded = decodeCustomerTestsReadmeFixture(path, value);
    presence.push({ path, declaredVersion: decoded.declaredVersion });
    problems.push(...decoded.problems);
    if (decoded.fixture !== null) fixtures.push(decoded.fixture);
  }
  return { fixtures, presence, problems, complete: problems.length === 0 };
}

function fullPathManifestProblems(
  problems: readonly CustomerTestProblem[],
  value: unknown,
): string[] {
  return problems.map((problem) => {
    const line = problemLines(CUSTOMER_TESTS_MANIFEST_PATH, [problem])[0]!;
    if (problem.path === "$.fixture" && problem.code === "not_present" && isRecord(value) && typeof value.fixture === "string") {
      return `${line}; full fixture path ${shown(value.fixture)}`;
    }
    return line;
  });
}

function prepareCustomerTestsReadme(rootPath: string): Preparation {
  const manifestPath = join(rootPath, CUSTOMER_TESTS_MANIFEST_PATH);
  let manifest: CustomerTestManifest | null = null;
  let manifestProblems: string[] = [];
  try {
    const value = readManifestJson(manifestPath);
    const validation = validateManifestFile(manifestPath, rootPath);
    if (validation.valid) manifest = parseCustomerTestManifest(value);
    else manifestProblems = fullPathManifestProblems(validation.problems, value);
  } catch (error) {
    manifestProblems = [`${CUSTOMER_TESTS_MANIFEST_PATH}: ${error instanceof Error ? error.message : String(error)}`];
  }
  const fixtureRead = readFixtures(rootPath);
  const problems = [...manifestProblems, ...fixtureRead.problems];
  if (manifest === null) {
    problems.push(...noteProblems(CUSTOMER_TESTS_README_NOTES, fixtureRead.presence));
  } else {
    problems.push(...customerTestsReadmeProblems(manifest, fixtureRead));
  }
  if (problems.length > 0) return { rendered: null, problems };
  if (manifest === null) throw new Error("bug: README preparation has no manifest and no problem");
  return { rendered: renderCustomerTestsReadme(manifest, fixtureRead.fixtures), problems: null };
}

export function writeCustomerTestsReadme(rootPath: string): readonly string[] {
  const prepared = prepareCustomerTestsReadme(rootPath);
  if (prepared.rendered === null) return prepared.problems;
  writeFileSync(join(rootPath, CUSTOMER_TESTS_README_PATH), prepared.rendered, "utf8");
  return [];
}

export function checkCustomerTestsReadme(rootPath: string): readonly string[] {
  const prepared = prepareCustomerTestsReadme(rootPath);
  if (prepared.rendered === null) return prepared.problems;
  const outputPath = join(rootPath, CUSTOMER_TESTS_README_PATH);
  let actual: Buffer;
  try {
    actual = readFileSync(outputPath);
  } catch (error) {
    return [`${CUSTOMER_TESTS_README_PATH}: ${error instanceof Error ? error.message : String(error)}; run ${CUSTOMER_TESTS_README_COMMAND}`];
  }
  const difference = customerTestsReadmeDifference(actual, Buffer.from(prepared.rendered, "utf8"));
  return difference === undefined ? [] : [difference];
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const unknown = args.filter((argument: string) => argument !== "--check");
  if (unknown.length > 0) {
    console.error(`unknown argument(s): ${unknown.join(" ")}; the only option is --check`);
    process.exitCode = 2;
  } else {
    const rootPath = dirname(dirname(fileURLToPath(import.meta.url)));
    const problems = args.includes("--check") ? checkCustomerTestsReadme(rootPath) : writeCustomerTestsReadme(rootPath);
    for (const problem of problems) console.error(problem);
    if (problems.length > 0) process.exitCode = 1;
    else console.error(`${args.includes("--check") ? "Verified" : "Generated"} ${CUSTOMER_TESTS_README_PATH}`);
  }
}
