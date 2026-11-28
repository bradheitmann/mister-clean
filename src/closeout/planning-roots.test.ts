import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { discoverPlanningRoots, isCanonicalPlanningFileName, isHarnessDefinitionPath } from "./repository.js";
import { auditPlanningRepository } from "./planning.js";
import { createFixtureRepository, fixtureCommit } from "../test-support/fixture-repo.js";
import { chmodSync } from "node:fs";
import { relative } from "node:path";
import { discoverBundlePlanningRoots, nodeFilePort, type FilePort } from "./bundle.js";
import { CACHEDIR_TAG_SIGNATURE_BYTE_LENGTH, PLANNING_CONFIG_PATH, PLANNING_CONFIG_SCHEMA } from "./repository.js";

const roots: string[] = [];

function scratch(name: string): string {
  const base = mkdtempSync(join(tmpdir(), `mister-clean-planning-roots-${name}-`));
  roots.push(base);
  return base;
}

function put(repository: string, path: string, content = "x\n"): void {
  const absolute = join(repository, path);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content, "utf8");
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe("planning root discovery", () => {
  it("does not promote a harness definition file to a planning root", () => {
    const base = scratch("harness");
    const repository = join(base, "repo");
    createFixtureRepository(repository);
    // Harness definition files are named exactly like planning inputs.
    put(repository, ".claude/commands/plan.md");
    put(repository, ".claude/skills/cleaner/SKILL.md");
    put(repository, ".claude/agents/reviewer.md");
    put(repository, ".agents/skills/planner/SKILL.md");
    put(repository, ".codex/prompts/requirements.md");
    put(repository, ".cursor/rules/roadmap.md");
    put(repository, ".opencode/status.md");
    put(repository, ".pi/todo.md");
    // One real corpus.
    put(repository, "planning/backlog/next.md");

    expect(isCanonicalPlanningFileName(".claude/commands/plan.md")).toBe(true);
    for (const path of [
      ".claude/commands/plan.md",
      ".claude/skills/cleaner/SKILL.md",
      ".agents/skills/planner/SKILL.md",
      ".codex/prompts/requirements.md",
      ".cursor/rules/roadmap.md",
      ".opencode/status.md",
      ".pi/todo.md",
    ]) {
      expect(isHarnessDefinitionPath(path)).toBe(true);
    }
    expect(isHarnessDefinitionPath("planning/backlog/next.md")).toBe(false);
    expect(discoverPlanningRoots(repository)).toEqual(["planning"]);
  });

  it("keeps discovering an ignored local planning corpus", () => {
    const base = scratch("ignored-corpus");
    const repository = join(base, "repo");
    createFixtureRepository(repository);
    put(repository, ".gitignore", "local-corpora/\n");
    put(repository, "planning/backlog/next.md");
    put(repository, "local-corpora/legacy/planning/status.md");
    execFileSync("git", ["add", ".gitignore", "planning"], { cwd: repository, stdio: "pipe" });
    execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=fixture.invalid", "commit", "-qm", "fixture"], {
      cwd: repository,
      stdio: "pipe",
    });
    expect(execFileSync("git", ["status", "--porcelain", "--ignored"], { cwd: repository, encoding: "utf8" }))
      .toContain("!! local-corpora/");

    expect(discoverPlanningRoots(repository).sort()).toEqual(["local-corpora/legacy/planning", "planning"]);
  });
});

describe("planning root discovery with nested checkouts", () => {
  it("does not descend into a nested checkout, wherever it lives", async () => {
    const base = scratch("nested-checkout");
    const repository = join(base, "repo");
    createFixtureRepository(repository);
    put(repository, "plans/ROADMAP.md");
    // A worktree at a NON-harness path: `tmp/wt` holds a `.git` FILE, as a
    // linked worktree writes it, and its own planning trees.
    put(repository, "tmp/wt/.git", "gitdir: /elsewhere/worktrees/wt\n");
    put(repository, "tmp/wt/tasks/TASK-1.md");
    put(repository, "tmp/wt/plans/ROADMAP.md");
    // A nested CLONE holds a `.git` directory.
    put(repository, "tmp/clone/.git/HEAD", "ref: refs/heads/main\n");
    put(repository, "tmp/clone/tasks/TASK-2.md");
    // Near-miss control: same shape, no `.git`, so it IS this repository.
    put(repository, "tmp/notes/tasks/TASK-3.md");

    const roots = discoverPlanningRoots(repository);
    expect(roots).toContain("plans");
    expect(roots).toContain("tmp/notes/tasks");
    expect(roots.some((root) => root.startsWith("tmp/wt") || root.startsWith("tmp/clone"))).toBe(false);
  });

  it("does not descend into a harness worktree.s own planning trees", async () => {
    const base = scratch("nested-worktrees");
    const repository = join(base, "repo");
    createFixtureRepository(repository);
    put(repository, "plans/ROADMAP.md");
    // A nested checkout of the same repository, exactly as a harness keeps them.
    for (const worktree of [".claude/worktrees/agent-a", ".codex/worktrees/agent-b", ".agents/worktrees/agent-c"]) {
      put(repository, `${worktree}/.git`, "gitdir: /elsewhere/worktrees/agent\n");
      put(repository, `${worktree}/plans/ROADMAP.md`);
      put(repository, `${worktree}/reports/lane/tasks/TASK-1.md`);
      put(repository, `${worktree}/docs/PRIMER.md`);
    }
    expect(isHarnessDefinitionPath(".claude/commands/plan.md")).toBe(true);
    expect(isHarnessDefinitionPath("plans")).toBe(false);

    const roots = discoverPlanningRoots(repository);
    expect(roots).toContain("plans");
    expect(roots.some((root) => root.startsWith(".claude/worktrees")
      || root.startsWith(".codex/worktrees")
      || root.startsWith(".agents/worktrees"))).toBe(false);
  });

  it("keeps a nested worktree corpus out of the audited artifact set", { timeout: 120_000 }, async () => {
    const base = scratch("nested-worktrees-audit");
    const repository = join(base, "repo");
    createFixtureRepository(repository);
    put(repository, "plans/ROADMAP.md", "# Roadmap\n\nOne slice.\n");
    // 200 artifacts inside a nested worktree: before the exclusion these were
    // walked and retained (measured: 2.39 B characters on a real workspace).
    put(repository, ".claude/worktrees/agent-a/.git", "gitdir: /elsewhere/worktrees/agent\n");
    for (let index = 0; index < 200; index += 1) {
      put(repository, `.claude/worktrees/agent-a/plans/slice-${String(index)}.md`, `# Slice ${String(index)}\n`);
    }
    fixtureCommit(repository, "nested worktrees");

    const result = auditPlanningRepository(repository);
    expect(result.planningRootCount).toBeLessThanOrEqual(1);
    expect(result.artifactCount).toBeLessThan(200);
  });
});

describe("planning scope", () => {
  const validTagPrefix = "Signature: 8a477f597d28d172789f06886806bc55";
  const validTask = "---\nartifact_type: task\ntask_id: TASK-1\nstatus: backlog\ntop_level: true\n---\n# Task 1\n";
  const makeRepo = (label: string): string => {
    const repository = join(scratch(label), "repo");
    createFixtureRepository(repository);
    return repository;
  };
  const instrumentPort = (repository: string) => {
    const listed: string[] = [];
    const prefixes: Array<readonly [string, number, number]> = [];
    const counts = { walkCalls: 0, fullTagReads: 0 };
    const walkWrappingPort: FilePort = {
      ...nodeFilePort,
      walk: (...args) => {
        counts.walkCalls += 1;
        return nodeFilePort.walk(...args);
      },
    };
    const listWrappingPort: FilePort = {
      ...walkWrappingPort,
      listDirectory: (directory) => {
        listed.push(relative(repository, directory));
        return nodeFilePort.listDirectory(directory);
      },
      readBytes: (path) => {
        if (path.endsWith("/CACHEDIR.TAG")) counts.fullTagReads += 1;
        return nodeFilePort.readBytes(path);
      },
      async readPrefix(path, maxBytes) {
        const bytes = await nodeFilePort.readPrefix(path, maxBytes);
        prefixes.push([relative(repository, path), maxBytes, bytes.byteLength]);
        return bytes;
      },
    };
    return { walkWrappingPort, listWrappingPort, listed, prefixes, counts };
  };

  it("planning scope: a directory with a valid CACHEDIR.TAG is not planning", async () => {
    const repository = makeRepo("cachedir-tag");
    put(repository, "planning/backlog/A.md", validTask);
    put(repository, "target/CACHEDIR.TAG", `${validTagPrefix}\n${"x".repeat(1_048_576)}`);
    put(repository, "target/tmp/fixture-1/plans/p.json", "{}\n");
    put(repository, "planning/cache/CACHEDIR.TAG", `${validTagPrefix}\n`);
    put(repository, "planning/cache/junk.md", "# Junk\n\nUnparsed cache file.\n");

    const { listWrappingPort, prefixes, counts } = instrumentPort(repository);
    expect(discoverPlanningRoots(repository)).toEqual(["planning"]);
    expect([...await discoverBundlePlanningRoots(repository, listWrappingPort)].sort()).toEqual(["planning"]);
    expect(counts.walkCalls).toBe(0);
    expect(counts.fullTagReads).toBe(0);
    expect([...prefixes].sort((left, right) => left[0].localeCompare(right[0]))).toEqual([
      ["planning/cache/CACHEDIR.TAG", CACHEDIR_TAG_SIGNATURE_BYTE_LENGTH, CACHEDIR_TAG_SIGNATURE_BYTE_LENGTH],
      ["target/CACHEDIR.TAG", CACHEDIR_TAG_SIGNATURE_BYTE_LENGTH, CACHEDIR_TAG_SIGNATURE_BYTE_LENGTH],
    ]);

    const audit = auditPlanningRepository(repository);
    expect(audit.findings).toEqual([]);
    expect(audit.artifactCount).toBe(1);
    expect(JSON.stringify(audit)).not.toContain("target/");
    expect(JSON.stringify(audit)).not.toContain("planning/cache/");

    const invalidControl = makeRepo("cachedir-invalid");
    put(invalidControl, "planning/backlog/A.md", validTask);
    put(invalidControl, "target/CACHEDIR.TAG", "Signature: 0000\n");
    put(invalidControl, "target/tmp/fixture-1/plans/p.json", "{}\n");
    expect(discoverPlanningRoots(invalidControl)).toContain("target/tmp/fixture-1/plans");
    expect([...await discoverBundlePlanningRoots(invalidControl, nodeFilePort)].sort())
      .toContain("target/tmp/fixture-1/plans");

    const taggedLane = makeRepo("cachedir-lane");
    put(taggedLane, "progress/backlog/CACHEDIR.TAG", `${validTagPrefix}\n`);
    put(taggedLane, "progress/done/A.md", validTask);
    expect(discoverPlanningRoots(taggedLane)).toEqual([]);
    expect([...await discoverBundlePlanningRoots(taggedLane, nodeFilePort)].sort()).toEqual([]);
  });

  it("planning scope: unreadable in-scope directories fail closed while pruned trees are never listed", async () => {
    const cases = [
      { label: "canonical-unreadable", cursor: "planning", expectThrow: true },
      { label: "canonical-descendant", cursor: "planning/hidden", expectThrow: true },
      { label: "lane-unreadable", cursor: "progress/backlog", expectThrow: true },
      { label: "lane-descendant", cursor: "progress/backlog/hidden", expectThrow: true },
      { label: "unexcluded", cursor: "generated/unreadable", expectThrow: true },
      { label: "tagged", cursor: "generated/unreadable", expectThrow: false },
      { label: "configured", cursor: "generated/unreadable", expectThrow: false },
      { label: "tagged-inside-root", cursor: "planning/cache/hidden", expectThrow: false },
      { label: "excluded-inside-root", cursor: "planning/_templates/hidden", expectThrow: false },
    ] as const;

    for (const testCase of cases) {
      const repository = makeRepo(`unreadable-${testCase.label}`);
      put(repository, "planning/backlog/A.md", validTask);
      if (testCase.label === "lane-unreadable" || testCase.label === "lane-descendant") {
        put(repository, "progress/done/a.txt", "other lane\n");
      }
      put(repository, `${testCase.cursor}/plans/a.txt`, "fixture\n");
      if (testCase.label === "tagged") {
        put(repository, "generated/CACHEDIR.TAG", `${validTagPrefix}\n${"x".repeat(1_048_576)}`);
      }
      if (testCase.label === "tagged-inside-root") {
        put(repository, "planning/cache/CACHEDIR.TAG", `${validTagPrefix}\n${"x".repeat(1_048_576)}`);
      }
      if (testCase.label === "configured") {
        put(
          repository,
          PLANNING_CONFIG_PATH,
          `${JSON.stringify({ schema: PLANNING_CONFIG_SCHEMA, exclude: ["generated"] }, null, 2)}\n`,
        );
      }
      if (testCase.label === "excluded-inside-root") {
        put(
          repository,
          PLANNING_CONFIG_PATH,
          `${JSON.stringify({ schema: PLANNING_CONFIG_SCHEMA, exclude: ["planning/_templates"] }, null, 2)}\n`,
        );
      }

      const { walkWrappingPort, listWrappingPort, listed, prefixes, counts } = instrumentPort(repository);
      const target = join(repository, testCase.cursor);
      chmodSync(target, 0);
      try {
        if (testCase.expectThrow) {
          expect(() => discoverPlanningRoots(repository)).toThrow(/EACCES|EPERM|permission/iu);
          for (const port of [nodeFilePort, walkWrappingPort, listWrappingPort]) {
            await expect(discoverBundlePlanningRoots(repository, port)).rejects.toThrow(/EACCES|EPERM|permission/iu);
          }
        } else {
          expect(discoverPlanningRoots(repository)).toEqual(["planning"]);
          for (const port of [nodeFilePort, walkWrappingPort, listWrappingPort]) {
            expect([...await discoverBundlePlanningRoots(repository, port)].sort()).toEqual(["planning"]);
          }
          expect(counts.walkCalls).toBe(0);
          expect(counts.fullTagReads).toBe(0);
          expect(listed).not.toContain(testCase.cursor);
          if (testCase.label === "configured") {
            expect(listed).not.toContain("generated");
            expect(prefixes).toEqual([]);
          } else if (testCase.label === "excluded-inside-root") {
            expect(listed).not.toContain("planning/_templates");
            expect(prefixes).toEqual([]);
          } else if (testCase.label === "tagged-inside-root") {
            expect(prefixes).toEqual([["planning/cache/CACHEDIR.TAG", CACHEDIR_TAG_SIGNATURE_BYTE_LENGTH, CACHEDIR_TAG_SIGNATURE_BYTE_LENGTH]]);
          } else {
            expect(prefixes).toEqual([["generated/CACHEDIR.TAG", CACHEDIR_TAG_SIGNATURE_BYTE_LENGTH, CACHEDIR_TAG_SIGNATURE_BYTE_LENGTH]]);
          }
        }
      } finally {
        chmodSync(target, 0o700);
      }
    }
  });
});
