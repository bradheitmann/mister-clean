import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { createFixtureRepository, fixtureCommit, fixtureGit } from "../src/test-support/fixture-repo.js";
import { checkChronology, checkCitations, checkClaims, checkLimits, checkRepository, exitCode, FIELD_CASES, LINKED_WORKTREE_LIMIT, LOCAL_BRANCH_LIMIT, parseClaims, run, type Claim, type Finding } from "./field-checks.js";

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
    expect(Object.entries(FIELD_CASES).flatMap(([id, coverage]) => ("check" in coverage ? [`${id} ${coverage.check}`] : []))).toEqual([
      "CS-002 claims", "CS-003 citations", "CS-004 pending", "CS-007 limits", "CS-016 claims", "CS-019 chronology", "CS-020 repository"
    ]);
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
    for (const end of ["", " ", "\t ", "\r"]) {
      expect(check(`  2 pass${end}\n  1 fail${end}\nexit=0${end}\n`)).toEqual(["it claims success, and the log says \"1 fail\""]);
    }
  });

  it("CS-007: counts one real limit banner among the words that a screen or a log only quotes", () => {
    const quoted = "rule: report `test result: FAILED` as red\n> error: test failed, to rerun pass\n+ (fail) example\nabout 3 passed; exit=1 means red\n";
    expect(check(quoted + green)).toEqual([]);
    const echoes = [
      "On a 429 or a rate limit, report the exact banner.", "429|rate.?limit|quota|too many requests", "\"Rate limit exceeded\"", "'429 Too Many Requests',",
      "Rate limit exceeded means the seat must stop", "sha256 429ab17f0c", "R429M tokens", "fix: count the quota exceeded case", "+ 429 Too Many Requests",
      "> usage limit reached", "Input exceeds the maximum length of 1048576 characters", "Error: Upstream idle timeout exceeded", "```", "Rate limit exceeded", "~~~", "Rate limit exceeded", "```", "~~~text", "Rate limit exceeded", "~~~",
      "    Rate limit exceeded", "\tRate limit exceeded", "@@ -1,3 +1,3 @@ fn a", " Rate limit exceeded", "-Rate limit exceeded", "+Rate limit exceeded", "\\ No newline at end of file", "done"
    ];
    expect(checkLimits(echoes.join("\n"))).toEqual([]);
    const banners = [
      "429", "429: slow down", "429 Too Many Requests", "Too many requests", "Quota exceeded", "Rate limit exceeded", "  ⎿ API Error: Rate limit reached",
      "Error: insufficient credit", "Error: insufficient credits", "Error: insufficient quota", "Claude usage limit reached. Your limit resets at 3pm", "5-hour limit reached ∙ resets 3pm",
      "You've hit your limit · resets 3pm", "■ You've hit your usage limit.", "You've reached your weekly limit | /upgrade"
    ];
    for (const banner of banners) {
      expect(checkLimits([...echoes, banner, ...echoes].join("\n")).map((finding) => finding.at)).toEqual([`line ${echoes.length + 1}`]);
    }
  });

  it("CS-016: refuses a command that overrides a guard hook", () => {
    const bash = (script: string): string[] => ["/bin/bash", "-lc", script];
    const overrides: Array<[string[], string]> = [
      [["env", "GIT_CONFIG_COUNT=1", "GIT_CONFIG_KEY_0=hook.guard.command", "GIT_CONFIG_VALUE_0=true", "pnpm", "test"], "GIT_CONFIG_KEY_0=hook.guard.command"],
      [["GIT_CONFIG_PARAMETERS='core.hooksPath=/dev/null'", "git", "push"], "GIT_CONFIG_PARAMETERS='core.hooksPath=/dev/null'"],
      [["git", "-c", "core.hookspath=/dev/null", "commit"], "core.hookspath=/dev/null"],
      [["git", "-C", "app", "-c", "hook.guard.command=true", "push"], "hook.guard.command=true"],
      [["git", "--config-env=core.hooksPath=NONE", "commit"], "--config-env=core.hooksPath=NONE"],
      [["git", "config", "core.hooksPath", "/dev/null"], "core.hooksPath"],
      [["git", "config", "--unset", "core.hooksPath"], "core.hooksPath"],
      [["git", "commit", "--no-verify"], "--no-verify"],
      [["git", "commit", "-an", "-m", "x"], "-an"],
      ...["-sn", "-qn", "-vn", "--no-veri"].map((flag): [string[], string] => [["git", "commit", flag], flag]),
      ...["-s", "-o"].map((flag): [string[], string] => [["git", "commit", flag, "--no-verify"], "--no-verify"]),
      ...["am", "merge", "rebase"].map((name): [string[], string] => [["git", name, "--no-verify"], "--no-verify"]),
      [["git", "am", "-n"], "-n"],
      [["/usr/bin/git", "--git-dir", "a", "--work-tree", "b", "-c", "user.name=x", "commit", "--no-verify"], "--no-verify"],
      [["git", "--config-env", "core.hooksPath=NONE", "commit"], "core.hooksPath=NONE"],
      [["git", "config", "unset", "core.hooksPath"], "core.hooksPath"],
      [["git", "config", "core.hooksPath", "get"], "core.hooksPath"],
      ...["sudo", "nohup", "time", "exec", "command", "nice -n 5", "env -i", "{", "!"].map((front): [string[], string] => [bash(`${front} git commit --no-verify`), "--no-verify"]),
      ...["if git commit -n; then :; fi", "if :; then git commit -n; fi", "while git commit -n; do :; done", "until git commit -n; do :; done", "for a in b; do git commit -n; done"].map((script): [string[], string] => [bash(script), "-n"]),
      [bash("git commit '--no-verify'"), "--no-verify"],
      [["git", "push", "--no-verify", "origin"], "--no-verify"],
      [bash("git commit --no-verify"), "--no-verify"],
      [bash("cd app && (git -c core.hooksPath=/dev/null commit)"), "core.hooksPath=/dev/null"],
      [bash("if git diff --quiet; then :; else git commit -n -m 'a; b'; fi"), "-n"]
    ];
    for (const [command, word] of overrides) {
      expect(check(green, { command })).toEqual([`the command overrides a guard with ${word}`]);
    }
    for (const command of [
      ["grep", "never use --no-verify", "AGENTS.md"], ["git", "grep", "-n", "--", "--no-verify", "a.ts"], ["git", "grep", "-e", "--no-verify"],
      ["git", "log", "-n", "3"], ["git", "commit", "-m", "--no-verify"], ["git", "commit", "-mn"], ["git", "merge", "-n", "lane"], ["git", "commit", "--", "-n"],
      ["git", "config", "core.hooksPath"], ["git", "config", "--get", "core.hooksPath"], ["git", "config", "--file", "f", "--get", "core.hooksPath", ".*"],
      ["git", "config", "get", "--value", "a", "core.hooksPath", "b"], ["git", "config", "--get-all", "core.hooksPath", "a"], bash("echo 'git commit --no-verify'; git commit -m 'drop -n'")
    ]) {
      expect(check(green, { command })).toEqual([]);
    }
  });
});

describe("citations", () => {
  const source = "const LIMIT = 2;\nif (count > 2) {\n  reject();\n}\nconst MAX = 2 ** 53;\n";
  const check = (report: string): string[] => problems(checkCitations(report, (path) => (path === "src/gate.ts" ? source : null)));

  it("accepts a cited line that holds the claimed text", () => {
    expect(check("The limit is 2 (src/gate.ts:1). `reject()` at src/gate.ts:2-4. See src/gate.ts:4.")).toEqual([]);
    expect(check("`2 ** 53` at src/gate.ts:5. **Note:** the limit is 2 (./src/gate.ts:1) and 53 (`./src/gate.ts:5`).")).toEqual([]);
    expect(check("`other` is wrong; see `src/gate.ts:3` and `more`. The limit is **2** ([src/gate.ts:1](src/gate.ts#L1)).")).toEqual([]);
  });

  it("CS-003: refuses a citation that contradicts its claim", () => {
    expect(check("The threshold is 3 (src/gate.ts:2).")).toEqual(["the claim says 3, and the line says \"if (count > 2) {\""]);
    expect(check("`accept()` at src/gate.ts:3")).toEqual(["the claim says accept(), and the line says \"reject();\""]);
    expect(check("See src/gate.ts:6 and src/gate.ts:3-2 and src/gone.ts:1.")).toEqual(["the file has 5 lines", "the file has 5 lines", "the cited file does not exist at this commit"]);
    expect(check("See src/gate.ts:0.")).toEqual(["the file has 5 lines"]);
    expect(check("`2 ** 54` at `src/gate.ts:5`.")).toEqual(["the claim says 2 ** 54, and the line says \"const MAX = 2 ** 53;\""]);
    for (const claim of ["is 3 (`src/gate.ts:2`)", "is **3** (src/gate.ts:2)", "is 3 ([src/gate.ts:2](src/gate.ts#L2))"]) {
      expect(check(`The threshold ${claim}.`)).toEqual(["the claim says 3, and the line says \"if (count > 2) {\""]);
    }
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
    for (const zone of ["Z", "+00:00", "+0000", "+00", "-0700", "-07"]) {
      expect(checkChronology(`2026-12-21T12:00:00${zone} DONE\n2026-12-21T06:00:00${zone} ACCEPT\n`, NOW).map((finding) => finding.at)).toEqual(["line 2"]);
    }
    for (const zone of ["-06:00", "-0600", "-06"]) {
      expect(checkChronology(`2026-12-21T12:00:00Z DONE\n2026-12-21T06:00:00${zone} ACCEPT\n`, NOW)).toEqual([]);
    }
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
    const findings = checkRepository(directory, "main");
    expect(problems(findings)).toEqual(["3 linked worktrees; the limit is 2", "6 local branches; the limit is 5", "main already contains it"]);
    expect(findings[1]?.act).toContain("git branch --no-merged main");
    expect(findings[2]?.act).toMatch(/^git worktree remove \S+extra, then git branch -d extra$/);
  });

  it("reads the local branch and not a tag of the same name", () => {
    const directory = repository();
    fixtureGit(directory, ["checkout", "-qb", "lane"]);
    write(directory, { lane: "x\n" });
    fixtureCommit(directory, "lane");
    fixtureGit(directory, ["tag", "main"]);
    expect(checkRepository(directory, "main").map((finding) => [finding.at, finding.act])).toEqual([]);
    fixtureGit(directory, ["branch", "-qf", "refused", "lane"]);
    fixtureGit(directory, ["branch", "-qD", "main"]);
    expect(() => checkRepository(directory, "main")).toThrow("has no local branch main");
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
    fixtureGit(directory, ["rm", "-q", "--cached", "file-0", "file-1"]);
    ["file-0", "file-2", "file-3"].forEach((path) => rmSync(join(directory, path)));
    expect(checkRepository(directory, "main")).toEqual([]);
    rmSync(join(directory, "file-4"));
    expect(problems(checkRepository(directory, "main"))).toEqual(["of 9 files in HEAD, 2 left the index and 3 left the disk"]);
    fixtureGit(directory, ["reset", "-q", "--hard"]);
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

describe("a moved file", () => {
  it("counts as a change of the file it left", () => {
    const directory = repository({ "old.ts": "1\n2\n3\n" });
    fixtureGit(directory, ["checkout", "-qb", "moving"]);
    fixtureGit(directory, ["mv", "old.ts", "new.ts"]);
    fixtureCommit(directory, "moving");
    fixtureGit(directory, ["checkout", "-q", "main"]);
    branchWith(directory, "editing", { "old.ts": "1\n2\n4\n" });
    const report = join(directory, "..", "report.md");
    writeFileSync(report, "Changed new.ts:1.\n");
    expect(run([directory, "--branch", "moving", "--report", report], NOW)).toMatchObject([{ check: "pending", at: "editing", problem: "it also changes old.ts, and the report does not name it" }]);
  });
});

describe("advice", () => {
  it("frees a merged branch from the primary checkout and quotes unusual names", () => {
    const directory = repository();
    fixtureGit(directory, ["checkout", "-qb", "it's;done"]);
    expect(checkRepository(directory, "main").map((finding) => finding.act)).toEqual(["git switch main, then git branch -d 'it'\\''s;done'"]);
    fixtureGit(directory, ["worktree", "add", "-q", join(directory, "..", "main"), "main"]);
    const [act = ""] = checkRepository(directory, "main").map((finding) => finding.act);
    expect(act).toBe("git switch --detach, then git branch -d 'it'\\''s;done'");
    fixtureGit(directory, ["switch", "-q", "--detach"]);
    fixtureGit(directory, ["branch", "-q", "-d", "it's;done"]);
    expect(checkRepository(directory, "main")).toEqual([]);
  });
});

describe("input", () => {
  it("reads a screen, refuses unknown names and stops before a file it could not hold", () => {
    const directory = repository();
    const screen = join(directory, "..", "screen.txt");
    writeFileSync(screen, "working\nYou've hit your limit · resets 3pm\n");
    expect(run([directory, "--screen", screen], NOW)).toMatchObject([{ check: "limits", at: "line 2" }]);
    expect(() => run([directory, "toString", "x"], NOW)).toThrow("toString is unknown");
    truncateSync(screen, 64 * 1024 * 1024 + 1);
    expect(() => run([directory, "--screen", screen], NOW)).toThrow("has 67108865 bytes; this check reads at most 67108864");
  });


  it("names every fault of a claim by row and field", () => {
    const claim = { name: "suite", command: ["cargo", "test"], exit: 0, passed: 1, log: "a.log", sha256: "0".repeat(64) };
    expect(parseClaims(JSON.stringify([claim]))).toEqual([claim]);
    const faults = (value: unknown): string => {
      try {
        parseClaims(typeof value === "string" ? value : JSON.stringify(value));
        return "";
      } catch (error) {
        return String((error as Error).message);
      }
    };
    expect(faults([claim, { ...claim, command: [" "], exit: "0", note: 1 }])).toBe([
      "claims[1].note: unknown field",
      "claims[1].command: expected a list of words that starts with the program, received [\" \"]",
      "claims[1].exit: expected a whole number, received \"0\""
    ].join("\n"));
    expect(faults([null, { ...claim, command: [""], sha256: undefined, passed: -1 }]).split("\n")).toHaveLength(4);
    expect(faults([[], { ...claim, sha256: "A".repeat(64) }]).split("\n")).toEqual([
      "claims[0]: expected {name, command, exit, passed, log, sha256}",
      `claims[1].sha256: expected 64 lowercase hexadecimal characters, received "${"A".repeat(64)}"`
    ]);
    const twice = JSON.stringify([claim, { ...claim, passed: -1 }]).replaceAll("\"exit\":0", "\"exit\":101,\"ex\\u0069t\":0");
    expect(faults(twice).split("\n")).toEqual([
      "claims[1].passed: expected a whole number, received -1",
      "claims[0].exit: repeated; keep the one its log supports",
      "claims[1].exit: repeated; keep the one its log supports"
    ]);
    expect(faults("{")).not.toBe("");
    expect(parseClaims(JSON.stringify([{ ...claim, name: "{\"exit\": 1}, \"exit\": 2" }]))).toHaveLength(1);
  });


  it("refuses what it cannot check", () => {
    const directory = repository();
    const claims = join(directory, "..", "claims.json");
    writeFileSync(claims, "[]");
    expect(() => run([], NOW)).toThrow("usage:");
    expect(() => run([directory, "--strict", "yes"], NOW)).toThrow("--strict is unknown");
    expect(() => run([directory, "--branch", "main"], NOW)).toThrow("--branch needs the --report");
    expect(() => run([directory, "--main", "absent"], NOW)).toThrow("has no local branch absent");
    expect(() => run([directory, "--claims", claims], NOW)).toThrow("--claims: expected a non-empty list");
    const codeOf = (argv: string[]): number => {
      try {
        run(argv, NOW);
        return 0;
      } catch (error) {
        return exitCode(error);
      }
    };
    writeFileSync(claims, "{");
    expect([[], [join(directory, "..")], [directory, "--main", "absent"], [directory, "--claims", claims], [directory, "--log", "/absent"]].map(codeOf)).toEqual([2, 2, 2, 2, 2]);
    expect(exitCode(new TypeError("a bug"))).toBe(3);
  });
});
