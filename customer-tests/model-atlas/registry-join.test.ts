import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pinnedSha256For } from "./registry-join.js";

const here = import.meta.dirname;
const repositoryRoot = resolve(here, "..", "..");
const spec = JSON.parse(readFileSync(join(here, "registry-join.json"), "utf8")) as {
  fixture: string;
  updated: string;
  artifact: { name: string; version: string; sha256: string };
};
const fixture = resolve(repositoryRoot, spec.fixture);
const script = join(here, "registry-join.ts");
const readmePath = resolve(here, "..", "README.md");
const rowName = "`model-atlas/registry-join`";
const artifactHeader = "Artifact";
const runOneStart = "Run one: ";
const historyStart = "Pin history: ";
const runScript = "bun customer-tests/model-atlas/registry-join.ts";
const expectedCell = `\`${spec.artifact.name}\` ${spec.artifact.version}`;
const expectedCommand = `${runScript} ${spec.fixture} <sha256>`;
const expectedEntry = `${spec.artifact.version} (${spec.updated}`;
const scratch: string[] = [];

function run(args: string[]) {
  return spawnSync("bun", [script, ...args], { cwd: repositoryRoot, encoding: "utf8" });
}

afterEach(() => {
  for (const root of scratch.splice(0)) rmSync(root, { recursive: true, force: true });
});

type Lines = readonly string[];
type Found = string | undefined;
type PinTable = { header: string[]; rows: string[][] };

function cells(row: string): string[] {
  return row.trim().replace(/^\|/u, "").replace(/\|$/u, "").split("|").map((cell) => cell.trim());
}

function isDelimiterCell(cell: string): boolean {
  return /^:?-+:?$/u.test(cell);
}

function tableIn(block: ReadonlyArray<string[]>): PinTable | undefined {
  const header = block[0];
  const delimiter = block[1];
  if (header === undefined || delimiter === undefined || !header.includes(artifactHeader)) return undefined;
  if (delimiter.length !== header.length || !delimiter.every(isDelimiterCell)) return undefined;
  return { header, rows: block.slice(2) };
}

function artifactTable(lines: Lines): PinTable | undefined {
  let block: string[][] = [];
  for (const line of [...lines, ""]) {
    if (line.startsWith("|")) {
      block.push(cells(line));
      continue;
    }
    const table = tableIn(block);
    if (table !== undefined) return table;
    block = [];
  }
  return undefined;
}

function paragraphStartingWith(lines: Lines, start: string): string | undefined {
  const first = lines.findIndex((line) => line.startsWith(start));
  if (first === -1) return undefined;
  const paragraph: string[] = [];
  for (const line of lines.slice(first)) {
    if (line.trim() === "") break;
    paragraph.push(line.trim());
  }
  return paragraph.join(" ");
}

function firstCodeSpan(text: string): Found {
  const runs = text.matchAll(/`+/gu);
  const opener = runs.next();
  if (opener.done) return undefined;
  for (const run of runs) {
    if (run[0].length === opener.value[0].length) {
      return text.slice(opener.value.index + opener.value[0].length, run.index);
    }
  }
  return undefined;
}

function asFound(found: Found): string {
  if (found === undefined) return "<none>";
  return found.length === 0 ? "<empty>" : found;
}

function pinRecordProblems(readme: string): string[] {
  const lines = readme.split("\n");
  const table = artifactTable(lines);
  const row = table?.rows.find((candidate) => candidate[0] === rowName);
  const artifactCell = table === undefined || row === undefined ? undefined : row[table.header.indexOf(artifactHeader)];
  const runOne = paragraphStartingWith(lines, runOneStart);
  const command = runOne === undefined ? undefined : firstCodeSpan(runOne.slice(runOneStart.length));
  const history = paragraphStartingWith(lines, historyStart);
  const lastEntry = history === undefined ? undefined : history.slice(historyStart.length).split(" → ").at(-1);
  const problems: string[] = [];
  if (table !== undefined && row !== undefined && row.length !== table.header.length) {
    problems.push(`the ${rowName} row: expected ${table.header.length} cells, as many as the header row, found ${row.length}`);
  }
  if (artifactCell !== expectedCell) {
    problems.push(`the table's artifact cell: expected ${expectedCell}, found ${asFound(artifactCell)}`);
  }
  if (command !== expectedCommand) {
    problems.push(`the Run one: command: expected ${expectedCommand}, found ${asFound(command)}`);
  }
  if (lastEntry === undefined || !lastEntry.startsWith(expectedEntry)) {
    problems.push(`the last pin history entry: expected ${expectedEntry}, found ${asFound(lastEntry?.slice(0, expectedEntry.length))}`);
  }
  return problems;
}

describe("model-atlas customer test pin", () => {
  it("fixture matches the pin: the vendored fixture's sha256 equals registry-join.json", () => {
    expect(createHash("sha256").update(readFileSync(fixture)).digest("hex")).toBe(spec.artifact.sha256);
    expect(pinnedSha256For(fixture)).toBe(spec.artifact.sha256);
  });

  it("pinned fixture: one changed byte fails with no sha argument", () => {
    const original = readFileSync(fixture);
    try {
      const edited = Buffer.from(original);
      const index = edited.indexOf(Buffer.from('"schema"'));
      edited[index + 1] = "S".charCodeAt(0);
      writeFileSync(fixture, edited);
      const result = run([fixture]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("pinned sha256 mismatch");
    } finally {
      writeFileSync(fixture, original);
    }
    expect(run([fixture]).status).toBe(0);
  });

  it("unpinned: another artifact without a sha argument runs semantic checks and says so", () => {
    const root = mkdtempSync(join(tmpdir(), "mister-clean-registry-join-"));
    scratch.push(root);
    const copy = join(root, "current-main.json");
    copyFileSync(fixture, copy);
    const result = run([copy]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("UNPINNED");
  });

  const readme = readFileSync(readmePath, "utf8");
  const staleVersion = "2026.12.20-3";

  function lineStartingWith(prefix: string): string {
    const line = readme.split("\n").find((candidate) => candidate.startsWith(prefix));
    if (line === undefined) throw new Error(`no README line starts with ${prefix}`);
    return line;
  }

  function editedReadme(...edits: ReadonlyArray<readonly [string, string]>): string {
    let text = readme;
    for (const [anchor, replacement] of edits) {
      expect(text.split(anchor)).toHaveLength(2);
      text = text.replace(anchor, () => replacement);
    }
    return text;
  }

  it("pin record: the README names the manifest's pin, run command and date", () => {
    expect(pinRecordProblems(readme)).toEqual([]);
  });

  const staleFixture = spec.fixture.replace(spec.artifact.version, staleVersion);
  const staleCommand = `${runScript} ${staleFixture}`;

  it("pin record: an old Run one: command is reported although the prose after it names the new fixture", () => {
    const variant = editedReadme([lineStartingWith(runOneStart), `Run one: \`${staleCommand}\`. Compare against \`${spec.fixture}\` afterward.`]);
    expect(pinRecordProblems(variant)).toEqual([`the Run one: command: expected ${expectedCommand}, found ${staleCommand}`]);
  });

  it("pin record: an old Run one: command is reported although the prose after it holds the whole new command", () => {
    const variant = editedReadme([lineStartingWith(runOneStart), `Run one: \`${staleCommand} <sha256>\`. Compare against \`${expectedCommand}\` afterward.`]);
    expect(pinRecordProblems(variant)).toEqual([`the Run one: command: expected ${expectedCommand}, found ${staleCommand} <sha256>`]);
  });

  it("pin record: a Run one: command with an argument before the fixture is reported, because the command is compared exactly", () => {
    const foundCommand = `${runScript} ${staleFixture}.bak ${spec.fixture} <sha256>`;
    const variant = editedReadme([`${runScript} ${spec.fixture} <sha256>`, foundCommand]);
    expect(pinRecordProblems(variant)).toEqual([`the Run one: command: expected ${expectedCommand}, found ${foundCommand}`]);
  });

  it("pin record: an extra delimiter that empties the Artifact cell is reported", () => {
    const variant = editedReadme([`| ${expectedCell} |`, `| | ${expectedCell} |`]);
    expect(pinRecordProblems(variant)).toEqual([
      `the ${rowName} row: expected 4 cells, as many as the header row, found 5`,
      `the table's artifact cell: expected ${expectedCell}, found <empty>`,
    ]);
  });

  it("pin record: a further column carrying the new version leaves the stale Artifact cell reported", () => {
    const staleCell = `\`${spec.artifact.name}\` ${staleVersion}`;
    const headerLine = lineStartingWith("| Test |");
    const delimiterLine = lineStartingWith("|---|");
    const variant = editedReadme(
      [`${headerLine}\n${delimiterLine}\n`, `${headerLine} Next |\n${delimiterLine}---|\n`],
      [`| ${expectedCell} |`, `| ${staleCell} | ${expectedCell} |`],
    );
    expect(pinRecordProblems(variant)).toEqual([`the table's artifact cell: expected ${expectedCell}, found ${staleCell}`]);
  });

  it("pin record: an Artifact cell with more text than the pin is reported, because the cell is compared exactly", () => {
    const foundCell = `${expectedCell} (superseded)`;
    const variant = editedReadme([`| ${expectedCell} |`, `| ${foundCell} |`]);
    expect(pinRecordProblems(variant)).toEqual([`the table's artifact cell: expected ${expectedCell}, found ${foundCell}`]);
  });

  it("pin record: a pin history entry after a soft wrap is still the last entry", () => {
    const variant = editedReadme(["skipped). The publisher", "skipped)\n→ 2026.12.21-3 (2026-12-21). The publisher"]);
    expect(pinRecordProblems(variant)).toEqual([`the last pin history entry: expected ${expectedEntry}, found 2026.12.21-3 (2026-12-21`]);
  });

  it("pin record: a mistyped fixture argument is reported with the text found", () => {
    const typoArgument = `${spec.fixture.replace(/\.json$/u, ".jsn")} <sha256>`;
    const variant = editedReadme([`${spec.fixture} <sha256>`, typoArgument]);
    expect(pinRecordProblems(variant)).toEqual([`the Run one: command: expected ${expectedCommand}, found ${runScript} ${typoArgument}`]);
  });

  it("pin record: a Run one: line without a code span is reported as missing", () => {
    const variant = editedReadme([lineStartingWith(runOneStart), "Run one: see the fixture below."]);
    expect(pinRecordProblems(variant)).toEqual([`the Run one: command: expected ${expectedCommand}, found <none>`]);
  });

  it("pin record: rows without a delimiter row are not a table", () => {
    const variant = editedReadme([`${lineStartingWith("|---|")}\n`, ""]);
    expect(pinRecordProblems(variant)).toEqual([`the table's artifact cell: expected ${expectedCell}, found <none>`]);
  });

  it("pin record: a header and a delimiter row of different cell counts are not a table", () => {
    const delimiterLine = lineStartingWith("|---|");
    const variant = editedReadme([`${delimiterLine}\n`, `${delimiterLine.replace(/---\|$/u, "")}\n`]);
    expect(pinRecordProblems(variant)).toEqual([`the table's artifact cell: expected ${expectedCell}, found <none>`]);
  });

  it("pin record: an ordinary row under the header is not a delimiter row", () => {
    const variant = editedReadme([`${lineStartingWith("|---|")}\n`, "| one | two | three | four |\n"]);
    expect(pinRecordProblems(variant)).toEqual([`the table's artifact cell: expected ${expectedCell}, found <none>`]);
  });

  it("pin record: the table is the one whose header has an Artifact cell, not the first table", () => {
    const decoy = `| Repository | Directory |\n|---|---|\n| ${rowName} | customer-tests/model-atlas/ |\n\n`;
    const variant = editedReadme(["| Test |", `${decoy}| Test |`]);
    expect(pinRecordProblems(variant)).toEqual([]);
  });

  it("pin record: the row is the one named model-atlas/registry-join, not the first row", () => {
    const decoyRow = "| `another/test` | another focus | another need | `another.export/1` 2026.01.01-1 |\n";
    const delimiter = `${lineStartingWith("|---|")}\n`;
    const variant = editedReadme([delimiter, `${delimiter}${decoyRow}`]);
    expect(pinRecordProblems(variant)).toEqual([]);
  });
});

it("schema: export/1 is refused naming the schema seen and model-atlas.export/2", () => {
  const result = run([join(here, "fixtures", "model-atlas.export-2026.12.16-2.json")]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('schema is "model-atlas.export/1", expected model-atlas.export/2');
});
