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
const scratch: string[] = [];

function run(args: string[]) {
  return spawnSync("bun", [script, ...args], { cwd: repositoryRoot, encoding: "utf8" });
}

afterEach(() => {
  for (const root of scratch.splice(0)) rmSync(root, { recursive: true, force: true });
});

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

  it("pin record: the README names the manifest's pin, run command and date", () => {
    const lines = readFileSync(resolve(here, "..", "README.md"), "utf8").split("\n");
    const line = (prefix: string) => lines.find((candidate) => candidate.startsWith(prefix))?.slice(prefix.length) ?? "<none>";
    const cell = line("| `model-atlas/registry-join` |").split("|").map((part) => part.trim()).filter((part) => part.length > 0).at(-1) ?? "<none>";
    const fixtureArgument = line("Run one: ").replaceAll("`", "").split(/\s+/u).find((token) => token.endsWith(".json")) ?? "<none>";
    const lastEntry = line("Pin history: ").split(" → ").at(-1)?.split(/[,;)]/u)[0]?.trim() || "<none>";
    const expectedCell = `\`${spec.artifact.name}\` ${spec.artifact.version}`;
    const expectedEntry = `${spec.artifact.version} (${spec.updated}`;
    const checks: ReadonlyArray<readonly [string, string, string, boolean]> = [
      ["the table's artifact cell", expectedCell, cell, cell === expectedCell],
      ["the Run one: command's fixture path", spec.fixture, fixtureArgument, fixtureArgument === spec.fixture],
      ["the last pin history entry", expectedEntry, lastEntry, lastEntry === expectedEntry],
    ];
    const problems = checks.filter(([, , , holds]) => !holds).map(([what, expected, found]) => `${what}: expected ${expected}, found ${found}`);
    expect(problems).toEqual([]);
  });
});

it("schema: export/1 is refused naming the schema seen and model-atlas.export/2", () => {
  const result = run([join(here, "fixtures", "model-atlas.export-2026.12.16-2.json")]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('schema is "model-atlas.export/1", expected model-atlas.export/2');
});
