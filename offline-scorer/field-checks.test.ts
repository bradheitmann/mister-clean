import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { createFixtureRepository, fixtureCommit, fixtureGit } from "../src/test-support/fixture-repo.js";
import { checkChronology, checkCitations, checkClaims, checkRepository, FIELD_CASES, LINKED_WORKTREE_LIMIT, LOCAL_BRANCH_LIMIT, run, type Claim, type Finding } from "./field-checks.js";

const roots: string[] = [];
const NOW = Date.parse("2026-12-22T12:00:00Z");

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function temporary(): string {
  const root = mkdtempSync(join(tmpdir(), "field-checks-"));
  roots.push(root);
  return root;
}

function repository(files: Record<string, string> = { "README": "one\n" }): string {
  const directory = join(temporary(), "repo");
  createFixtureRepository(directory);
  write(directory, files);
  fixtureCommit(directory, "base");
  return directory;
}

function write(directory: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(directory, path, ".."), { recursive: true });
    writeFileSync(join(directory, path), text);
  }
}

function branchWith(directory: string, name: string, files: Record<string, string>): void {
  fixtureGit(directory, ["checkout", "-qb", name, "main"]);
  write(directory, files);
  fixtureCommit(directory, name);
  fixtureGit(directory, ["checkout", "-q", "main"]);
}

const problems = (findings: readonly Finding[]): string[] => findings.map((finding) => finding.problem);

describe("field cases", () => {
  it("decides every recorded case", () => {
    const field = fileURLToPath(new URL("../field-evals/", import.meta.url));
    const recorded = readdirSync(field, { recursive: true, encoding: "utf8" }).flatMap((path) => /(CS-\d{3})-[^/]*\.md$/.exec(path)?.[1] ?? []);
    expect(Object.keys(FIELD_CASES).sort()).toEqual(recorded.sort());
  });
});

describe("claims", () => {
  const check = (log: string | null, change: Partial<Claim> = {}): string[] => {
    const claim: Claim = { name: "suite", command: ["cargo", "test"], exit: 0, passed: 2, log: "suite.log", sha256: createHash("sha256").update(log ?? "").digest("hex"), ...change };
    return problems(checkClaims([claim], () => log));
  };
  const green = "test a ... ok\ntest result: ok. 2 passed; 0 failed;\nexit=0\n";

  it("accepts a claim its log supports", () => {
    expect(check(green)).toEqual([]);
    expect(check("\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[32m2 passed\u001b[39m\u001b[22m (2)\nexit=0\n")).toEqual([]);
    expect(check(" 2 pass\n 0 fail\nEXIT=0\n")).toEqual([]);
  });

  it("CS-002: refuses proofs that were written and not run, or that failed", () => {
    expect(check(null)).toEqual(["its log suite.log does not exist"]);
    expect(check("exit=0\n")).toEqual(["it claims 2 passed, and the log counts 0"]);
    expect(check(green.replace("exit=0", ""))).toEqual(["its log records no exit status"]);
    expect(check("test result: FAILED. 2 passed; 1 failed;\nexit=101\n")).toEqual([
      "it claims exit 0, and the log records 101",
      "it claims success, and the log says \"test result: FAILED. 2 passed; 1 failed;\""
    ]);
    expect(check(`${green}test result: FAILED. 0 passed; 1 failed;\nexit=101\nexit=0\n`)[0]).toBe("it claims exit 0, and the log records 0, 101, 0");
    expect(check(green, { sha256: "0".repeat(64) })).toEqual(["its log suite.log is not the one the claim names"]);
    expect(check("0 pass\nexit=2\n", { exit: 1, passed: 0 })).toEqual(["it claims exit 1, and the log records 2"]);
    expect(check("0 pass\nexit=2\n", { exit: 2, passed: 0 })).toEqual([]);
  });

  it("CS-007: ignores failure words that a log only quotes", () => {
    const quoted = "rule: report `test result: FAILED` as red\n> error: test failed, to rerun pass\n+ (fail) example\nabout 3 passed; exit=1 means red\n";
    expect(check(quoted + green)).toEqual([]);
  });

  it("CS-016: refuses a command that overrides a guard hook", () => {
    for (const word of ["--no-verify", "core.hooksPath=/dev/null", "GIT_CONFIG_KEY_0=hook.guard.command", "hook.guard.command=true"]) {
      expect(check(green, { command: ["git", word, "commit"] })).toEqual([`the command overrides a guard with ${word}`]);
    }
    for (const script of ["git commit --no-verify", "cd app && (git -c core.hooksPath=/dev/null commit)"]) {
      expect(check(green, { command: ["/bin/bash", "-lc", script] })).toHaveLength(1);
    }
    expect(check(green, { command: ["grep", "never use --no-verify", "AGENTS.md"] })).toEqual([]);
  });
});

describe("citations", () => {
  const source = "const LIMIT = 2;\nif (count > 2) {\n  reject();\n}\n";
  const check = (report: string): string[] => problems(checkCitations(report, (path) => (path === "src/gate.ts" ? source : null)));

  it("accepts a cited line that holds the claimed text", () => {
    expect(check("The limit is 2 (src/gate.ts:1). `reject()` at src/gate.ts:2-4. See src/gate.ts:4.")).toEqual([]);
  });

  it("CS-003: refuses a citation that contradicts its claim", () => {
    expect(check("The threshold is 3 (src/gate.ts:2).")).toEqual(["the claim says 3, and the line says \"if (count > 2) {\""]);
    expect(check("`accept()` at src/gate.ts:3")).toEqual(["the claim says accept(), and the line says \"reject();\""]);
    expect(check("See src/gate.ts:5 and src/gate.ts:3-2 and src/gone.ts:1.")).toEqual(["the file has 4 lines", "the file has 4 lines", "the cited file does not exist at this commit"]);
    expect(check("See src/gate.ts:0.")).toEqual(["the file has 4 lines"]);
  });
});

describe("chronology", () => {
  it("CS-019: finds a verdict stamped before the delivery it reviews", () => {
    const log = "2026-12-22T08:42:29Z DONE\n- 2026-12-22T08:41:00Z within slack\nno stamp\n[2026-12-22T02:42:30Z] ACCEPT\n2026-12-22T09:00:00Z next\n";
    const findings = checkChronology(log, NOW);
    expect(findings.map((finding) => finding.at)).toEqual(["line 4"]);
    expect(findings[0]?.problem).toContain("6.0 h before an earlier line");
    expect(checkChronology("2026-12-22T12:03:00Z early\n2026-13-01T00:00:00Z never\n", NOW)).toHaveLength(2);
    const drift = ["08:10:00", "08:08:30", "08:07:00"].map((time) => `2026-12-22T${time}Z step\n`).join("");
    expect(checkChronology(drift, NOW).map((finding) => finding.at)).toEqual(["line 3"]);
  });
});

describe("repository", () => {
  it("accepts the limits and names what exceeds them", () => {
    const directory = repository();
    for (let count = 1; count < LOCAL_BRANCH_LIMIT; count += 1) {
      branchWith(directory, `lane-${count}`, { [`lane-${count}`]: "x\n" });
    }
    for (let count = 1; count <= LINKED_WORKTREE_LIMIT; count += 1) {
      fixtureGit(directory, ["worktree", "add", "-q", join(directory, "..", `lane-${count}`), `lane-${count}`]);
    }
    expect(checkRepository(directory, "main")).toEqual([]);
    fixtureGit(directory, ["worktree", "add", "-q", "-b", "extra", join(directory, "..", "extra"), "main"]);
    expect(problems(checkRepository(directory, "main"))).toEqual(["3 linked worktrees; the limit is 2", "6 local branches; the limit is 5", "main already contains it"]);
  });

  it("names a registered worktree that is gone from disk", () => {
    const directory = repository();
    branchWith(directory, "lane", { lane: "x\n" });
    fixtureGit(directory, ["worktree", "add", "-q", join(directory, "..", "lane"), "lane"]);
    rmSync(join(directory, "..", "lane"), { recursive: true });
    expect(problems(checkRepository(directory, "main"))).toEqual(["registered but missing on disk"]);
  });

  it("CS-020: refuses a worktree whose index or files no longer match HEAD", () => {
    const files = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`file-${index}`, "x\n"]));
    const directory = repository(files);
    fixtureGit(directory, ["rm", "-q", "--cached", ...Object.keys(files).slice(0, 4)]);
    expect(checkRepository(directory, "main")).toEqual([]);
    fixtureGit(directory, ["rm", "-q", "--cached", "file-4"]);
    expect(problems(checkRepository(directory, "main"))).toEqual(["of 9 files in HEAD, 5 left the index and 0 left the disk"]);
    fixtureGit(directory, ["reset", "-q"]);
    Object.keys(files).slice(0, 5).forEach((path) => rmSync(join(directory, path)));
    expect(problems(checkRepository(directory, "main"))).toEqual(["of 9 files in HEAD, 0 left the index and 5 left the disk"]);
  });
});

describe("pending changes", () => {
  it("CS-004: names an unmerged branch that changes the same file until the report does", () => {
    const directory = repository({ "a.ts": "1\n", "b.ts": "1\n" });
    branchWith(directory, "mine", { "a.ts": "2\n" });
    branchWith(directory, "theirs", { "a.ts": "3\n", "b.ts": "3\n" });
    branchWith(directory, "unrelated", { "c.ts": "4\n" });
    const report = join(directory, "..", "report.md");
    writeFileSync(report, "Changes a.ts:1.\n");
    const argv = [directory, "--branch", "mine", "--report", report];
    expect(run(argv, NOW)).toMatchObject([{ check: "pending", at: "theirs", problem: "it also changes a.ts, and the report does not name it" }]);
    for (const other of ["theirs-2 and more/theirs", "theirstory", "theirs.ts"]) {
      writeFileSync(report, `Changes a.ts:1. Not ${other}.\n`);
      expect(run(argv, NOW)).toHaveLength(1);
    }
    writeFileSync(report, "Changes a.ts:1. Lands before theirs, which must then rebase.\n");
    expect(run(argv, NOW)).toEqual([]);
  });
});

describe("input", () => {
  it("refuses what it cannot check", () => {
    const directory = repository();
    const claims = join(directory, "..", "claims.json");
    writeFileSync(claims, "[]");
    expect(() => run([], NOW)).toThrow("usage:");
    expect(() => run([directory, "--strict", "yes"], NOW)).toThrow("--strict is unknown");
    expect(() => run([directory, "--branch", "main"], NOW)).toThrow("--branch needs the --report");
    expect(() => run([directory, "--main", "absent"], NOW)).toThrow();
    expect(() => run([directory, "--claims", claims], NOW)).toThrow("--claims must be a non-empty list");
  });
});
