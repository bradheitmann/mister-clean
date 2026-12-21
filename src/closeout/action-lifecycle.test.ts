import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync, type Stats } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { beginAction, finishAction } from "./action-lifecycle.js";
import { nodeProcessPort } from "./action-hygiene.js";
import { validateBundleFile } from "./bundle.js";
import { prepareCloseout } from "./prepare.js";
import { createSemanticPlanV2 } from "./semantic-v2.js";
import {
  discoverSemanticProbeCandidates,
  semanticCandidateSetSha256,
  semanticWorkingTreeSha256,
} from "./semantic.js";
import { mintServerAttestationBinding } from "../runtime-binding.js";
import { applyHermeticHookPolicy } from "../test-support/fixture-repo.js";

const competingActor = vi.hoisted(() => ({
  actionRoot: undefined as string | undefined,
  acted: false,
  file: "competing-actor.txt",
  content: "another actor's evidence\n",
}));

type FileSystemCall = (...input: unknown[]) => unknown;

const evidencePath = vi.hoisted(() => ({
  path: "",
  afterCreate: undefined as (() => void) | undefined,
  beforeRemove: undefined as (() => void) | undefined,
  beforeRename: undefined as (() => void) | undefined,
}));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  const { join } = await import("node:path");
  const createCompetingEvidenceDirectory = (path: unknown): void => {
    const { actionRoot } = competingActor;
    if (actionRoot === undefined || competingActor.acted) return;
    if (`${path}` !== actionRoot) return;
    competingActor.acted = true;
    actual.mkdirSync(actionRoot, { recursive: true, mode: 0o700 });
    actual.writeFileSync(join(actionRoot, competingActor.file), competingActor.content);
  };
  const evidencePathEvent = (path: unknown, event: "afterCreate" | "beforeRemove" | "beforeRename"): void => {
    if (evidencePath.path === "" || `${path}` !== evidencePath.path) return;
    const act = event === "afterCreate"
      ? evidencePath.afterCreate
      : event === "beforeRemove"
        ? evidencePath.beforeRemove
        : evidencePath.beforeRename;
    act?.();
  };
  const wrapped = {
    ...actual,
    mkdirSync: ((path: unknown, options?: unknown): unknown => {
      createCompetingEvidenceDirectory(path);
      const created = (actual.mkdirSync as FileSystemCall)(path, options);
      evidencePathEvent(path, "afterCreate");
      return created;
    }) as typeof actual.mkdirSync,
    renameSync: ((path: unknown, to: unknown): unknown => {
      evidencePathEvent(to, "beforeRename");
      return (actual.renameSync as FileSystemCall)(path, to);
    }) as typeof actual.renameSync,
    rmSync: ((path: unknown, options?: unknown): unknown => {
      evidencePathEvent(path, "beforeRemove");
      return (actual.rmSync as FileSystemCall)(path, options);
    }) as typeof actual.rmSync,
    rmdirSync: ((path: unknown, options?: unknown): unknown => {
      evidencePathEvent(path, "beforeRemove");
      return (actual.rmdirSync as FileSystemCall)(path, options);
    }) as typeof actual.rmdirSync,
  };
  return { ...wrapped, default: wrapped };
});

const roots: string[] = [];
const SOURCE_RUNTIME = mintServerAttestationBinding({
  record_type: "mister-clean.runtime-attestation-binding",
  schema_version: "1.0",
  status: "source_development",
  package_root: "/fixture/mister-clean",
  package_root_realpath: "/fixture/mister-clean",
  entrypoint: { path: "./src/cli.ts", realpath: "/fixture/mister-clean/src/cli.ts", sha256: "a".repeat(64) },
  reason: "action lifecycle test source execution",
});

function command(repository: string, executable: string, ...args: string[]): string {
  return execFileSync(executable, args, { cwd: repository, encoding: "utf8" }).trim();
}

function json(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
}

function fixture(name: string): { readonly evidence: string; readonly repo: string } {
  const base = mkdtempSync(join(tmpdir(), `mister-clean-action-${name}-`));
  roots.push(base);
  const repo = join(base, "repo");
  const evidence = join(base, "evidence");
  mkdirSync(join(repo, "planning", "done"), { recursive: true });
  command(repo, "git", "init", "-b", "main");
  command(repo, "git", "config", "user.name", "Action Fixture");
  command(repo, "git", "config", "user.email", "action-fixture.invalid");
  applyHermeticHookPolicy(repo);
  writeFileSync(join(repo, ".gitignore"), "ignored-debris/\n");
  writeFileSync(join(repo, "README.md"), "safe fixture\n");
  writeFileSync(join(repo, "planning", "done", "TASK.md"), [
    "---",
    "artifact_type: task",
    "task_id: TASK",
    "status: done",
    "top_level: true",
    "---",
    "Status: active",
    "",
  ].join("\n"));
  command(repo, "git", "add", ".");
  command(repo, "git", "commit", "-m", "fixture");
  return { evidence, repo };
}

function commit(repository: string, message: string): void {
  command(repository, "git", "add", ".");
  command(repository, "git", "commit", "-m", message);
}

function debtKey(bundleDirectory: string): string {
  const report = json(join(bundleDirectory, "closeout-report.json"));
  const debts = report.completion_debts as Array<Record<string, unknown>>;
  const debt = debts.find((row) => row.class === "body_projection_conflict");
  if (!debt || typeof debt.debt_key !== "string") throw new Error("fixture planning debt was not detected");
  return debt.debt_key;
}

function populatedDirectory(directory: string, bytes: Buffer): Stats {
  mkdirSync(directory);
  mkdirSync(join(directory, "nested"), { mode: 0o750 });
  writeFileSync(join(directory, "nested", "prior"), bytes);
  symlinkSync("nested/prior", join(directory, "link"));
  return lstatSync(directory);
}

function tree(root: string): string[] {
  return readdirSync(root, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory()
      ? tree(join(root, entry.name)).map((nested) => `${entry.name}/${nested}`)
      : [entry.name]))
    .sort();
}

function writeEmptySemanticV2(repository: string, directory: string): {
  readonly packagePath: string;
  readonly policyPath: string;
} {
  const candidates = discoverSemanticProbeCandidates(repository);
  if (candidates.length !== 0) throw new Error("empty lifecycle semantic-v2 fixture unexpectedly discovered candidates");
  const plan = createSemanticPlanV2({
    candidates,
    candidateSetSha256: semanticCandidateSetSha256(candidates),
    challengeNonce: "action-empty-nonce",
    observedAt: "2026-08-28T00:00:00Z",
    repository,
    repositoryObjectSha256: semanticWorkingTreeSha256(repository),
    runId: "action-empty-run",
    runtimeCases: {},
  });
  const packagePath = join(directory, "semantic-evidence-package.json");
  const policyPath = join(directory, "semantic-trust-policy.json");
  writeFileSync(packagePath, `${JSON.stringify({
    record_type: "mister-clean.semantic-evidence-package",
    schema_version: "2.0",
    plan,
    runtime_records: [],
  })}\n`);
  writeFileSync(policyPath, `${JSON.stringify({
    record_type: "mister-clean.semantic-trust-policy",
    schema_version: "1.0",
    policy_id: "action-empty-fixture",
    keys: [],
  })}\n`);
  return { packagePath, policyPath };
}

beforeEach(() => {
  vi.spyOn(nodeProcessPort, "processTable").mockReturnValue([{
    pid: process.pid,
    ppid: 0,
    start_identity: "action-lifecycle-test-process",
    executable: process.execPath,
  }]);
  vi.spyOn(nodeProcessPort, "pathTable").mockReturnValue(
    new Map([[process.pid, { cwd: "/", open_paths: [] }]]),
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  competingActor.actionRoot = undefined;
  competingActor.acted = false;
  evidencePath.path = "";
  evidencePath.afterCreate = undefined;
  evidencePath.beforeRemove = undefined;
  evidencePath.beforeRename = undefined;
  for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

describe("public action evidence lifecycle", () => {
  it("freezes the v2 trust policy and package provenance when an action begins", async () => {
    const { evidence, repo } = fixture("semantic-v2-frozen-inputs");
    writeFileSync(join(repo, "planning", "done", "TASK.md"), [
      "---",
      "artifact_type: task",
      "task_id: TASK",
      "status: done",
      "top_level: true",
      "---",
      "Status: done",
      "",
    ].join("\n"));
    writeFileSync(join(repo, "contact.txt"), `${["owner", "example.com"].join("@")}\n`);
    commit(repo, "add public safety debt");
    const semantic = writeEmptySemanticV2(repo, dirname(evidence));
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "semantic-v2-boundary",
      requestRef: "request-1",
      semanticEvidencePackagePath: semantic.packagePath,
      semanticTrustPolicyPath: semantic.policyPath,
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-28T00:00:00.000Z"),
    });
    const report = json(join(prepared.bundleDirectory, "closeout-report.json"));
    const debt = (report.completion_debts as Array<Record<string, unknown>>)
      .find((row) => String(row.class).startsWith("public_safety_"));
    if (typeof debt?.debt_key !== "string") throw new Error("public safety debt was not detected");

    await beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-public-safety",
      debtKey: debt.debt_key,
      kind: "local_edit",
      target: "contact.txt",
      purpose: "remove the shippable personal address",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-28T00:05:00.000Z"),
    });
    const lifecycle = json(join(prepared.bundleDirectory, "action-evidence", "pay-public-safety", "lifecycle.json"));
    const policy = lifecycle.frozen_detector_policy as Record<string, unknown>;
    expect(policy.inputs).toEqual({
      semantic_evidence_package: "semantic-evidence-package.json",
      semantic_trust_policy: "semantic-trust-policy.json",
    });
  });

  it("opens a traversable operation and closes only after the targeted debt is paid", async () => {
    const { evidence, repo } = fixture("closed");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T10:00:00.000Z"),
    });
    const key = debtKey(prepared.bundleDirectory);

    const opened = await beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning",
      debtKey: key,
      kind: "local_edit",
      target: "planning/done/TASK.md",
      purpose: "reconcile the lifecycle projection",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T10:05:00.000Z"),
    });
    expect(opened.state).toBe("open");
    expect(existsSync(join(prepared.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(true);
    const openedManifest = json(join(prepared.bundleDirectory, "action-manifest.json"));
    const openedAction = (openedManifest.actions as Array<Record<string, unknown>>).at(-1)!;
    const openedCoordination = openedManifest.coordination as Record<string, unknown>;
    const openedLane = (openedCoordination.lanes as Array<Record<string, unknown>>).at(-1)!;
    expect(openedAction).toMatchObject({
      id: "pay-planning",
      status: "planned",
      before_object: opened.repositoryObject.sha256,
      after_object: null,
      lane_id: "action-pay-planning",
    });
    expect(openedLane).toMatchObject({
      id: "action-pay-planning",
      state: "active",
      write_paths: ["planning/done/TASK.md"],
    });
    await expect(validateBundleFile(prepared.bundlePath, {
      repoPath: repo,
      verifyLive: true,
      runtimeAttestation: SOURCE_RUNTIME,
    })).resolves.toEqual({ errors: [], ok: true });

    writeFileSync(join(repo, "planning", "done", "TASK.md"), [
      "---",
      "artifact_type: task",
      "task_id: TASK",
      "status: done",
      "top_level: true",
      "---",
      "Status: done",
      "",
    ].join("\n"));
    commit(repo, "pay planning debt");

    const closed = await finishAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning",
      status: "closed",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T10:10:00.000Z"),
    });
    expect(closed.state).toBe("closed");
    expect(existsSync(join(prepared.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
    const report = json(join(prepared.bundleDirectory, "closeout-report.json"));
    const manifest = json(join(prepared.bundleDirectory, "action-manifest.json"));
    const regression = json(join(prepared.bundleDirectory, "regression-delta.json"));
    const finalDebt = (report.completion_debts as Array<Record<string, unknown>>)
      .find((row) => row.debt_key === key);
    const finalAction = (manifest.actions as Array<Record<string, unknown>>).at(-1)!;
    const finalLane = ((manifest.coordination as Record<string, unknown>).lanes as Array<Record<string, unknown>>).at(-1)!;
    const check = (regression.action_checks as Array<Record<string, unknown>>).at(-1)!;
    expect(finalDebt).toMatchObject({ state: "satisfied", origin: { class: "baseline" } });
    expect(finalAction).toMatchObject({
      id: "pay-planning",
      status: "executed",
      after_object: closed.repositoryObject.sha256,
      hygiene_contract: "mister-clean.action-hygiene/1.0",
      action_hygiene: {
        verdict: "NO_HARM",
        violation_count: 0,
      },
    });
    expect(finalLane.state).toBe("integrated");
    expect(check).toMatchObject({
      action_id: "pay-planning",
      boundary_status: "closed",
      open_at_boundary_observation_ids: [],
      action_hygiene: {
        verdict: "NO_HARM",
        violation_count: 0,
      },
    });
    expect(report.verdict).toBe("NOT_CLEAN");
    await expect(validateBundleFile(prepared.bundlePath, {
      repoPath: repo,
      verifyLive: true,
      runtimeAttestation: SOURCE_RUNTIME,
    })).resolves.toEqual({ errors: [], ok: true });

    const hygiene = finalAction.action_hygiene as Record<string, unknown>;
    const beforeRef = hygiene.before_ref as Record<string, string>;
    if (!beforeRef.path) throw new Error("action hygiene before_ref path missing");
    const beforePath = join(prepared.bundleDirectory, beforeRef.path);
    expect(existsSync(beforePath)).toBe(true);
    writeFileSync(beforePath, "{}\n");
    const tampered = await validateBundleFile(prepared.bundlePath, {
      repoPath: repo,
      verifyLive: true,
      runtimeAttestation: SOURCE_RUNTIME,
    });
    expect(tampered.ok).toBe(false);
    expect(tampered.errors).toContainEqual(expect.stringMatching(/hygiene\.before_ref.*digest mismatch/i));
  }, 25_000);

  it("opens a second action without invalidating the first terminal action history", async () => {
    const { evidence, repo } = fixture("sequential-actions");
    writeFileSync(join(repo, "obsolete.txt"), `contact=${"person"}@${"example.org"}\n`);
    commit(repo, "add second independent debt");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T10:40:00.000Z"),
    });
    const planningKey = debtKey(prepared.bundleDirectory);
    const initialReport = json(join(prepared.bundleDirectory, "closeout-report.json"));
    const publicDebt = (initialReport.completion_debts as Array<Record<string, unknown>>)
      .find((row) => String(row.class).startsWith("public_safety_"));
    if (!publicDebt || typeof publicDebt.debt_key !== "string") throw new Error("fixture public-safety debt was not detected");

    await beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning-first",
      debtKey: planningKey,
      kind: "local_edit",
      target: "planning/done/TASK.md",
      purpose: "pay the first independent debt",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T10:45:00.000Z"),
    });
    writeFileSync(join(repo, "planning", "done", "TASK.md"), [
      "---", "artifact_type: task", "task_id: TASK", "status: done", "top_level: true", "---", "Status: done", "",
    ].join("\n"));
    commit(repo, "pay first independent debt");
    await finishAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning-first",
      status: "closed",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T10:50:00.000Z"),
    });

    await beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-public-second",
      debtKey: publicDebt.debt_key,
      kind: "recoverable_delete",
      target: "obsolete.txt",
      purpose: "pay the second independent debt",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T10:55:00.000Z"),
    });
    const manifest = json(join(prepared.bundleDirectory, "action-manifest.json"));
    expect(manifest.execution_state).toBe("authorized");
    expect((manifest.actions as Array<Record<string, unknown>>).map((action) => action.status))
      .toEqual(["executed", "planned"]);
    await expect(validateBundleFile(prepared.bundlePath, {
      repoPath: repo,
      verifyLive: true,
      runtimeAttestation: SOURCE_RUNTIME,
    })).resolves.toEqual({ errors: [], ok: true });

    rmSync(join(repo, "obsolete.txt"));
    commit(repo, "pay second independent debt");
    await finishAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-public-second",
      status: "closed",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T11:00:00.000Z"),
    });
    const terminalManifest = json(join(prepared.bundleDirectory, "action-manifest.json"));
    const terminalRegression = json(join(prepared.bundleDirectory, "regression-delta.json"));
    expect(terminalManifest.execution_state).toBe("executed");
    expect((terminalManifest.actions as Array<Record<string, unknown>>).map((action) => action.status))
      .toEqual(["executed", "executed"]);
    expect((terminalRegression.action_checks as Array<Record<string, unknown>>).map((check) => check.action_id))
      .toEqual(["pay-planning-first", "pay-public-second"]);
    await expect(validateBundleFile(prepared.bundlePath, {
      repoPath: repo,
      verifyLive: true,
      runtimeAttestation: SOURCE_RUNTIME,
    })).resolves.toEqual({ errors: [], ok: true });
  }, 35_000);

  it("refuses a terminal boundary that paid its target but added ignored debris", async () => {
    const { evidence, repo } = fixture("ignored-debris");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T10:20:00.000Z"),
    });
    const key = debtKey(prepared.bundleDirectory);
    await beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-with-debris",
      debtKey: key,
      kind: "local_edit",
      target: "planning/done/TASK.md",
      purpose: "pay the planning debt without hiding residue",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T10:25:00.000Z"),
    });
    writeFileSync(join(repo, "planning", "done", "TASK.md"), [
      "---",
      "artifact_type: task",
      "task_id: TASK",
      "status: done",
      "top_level: true",
      "---",
      "Status: done",
      "",
    ].join("\n"));
    commit(repo, "pay planning debt");
    mkdirSync(join(repo, "ignored-debris"));
    writeFileSync(join(repo, "ignored-debris", "left-behind.log"), "residue\n");

    await expect(finishAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-with-debris",
      status: "closed",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T10:30:00.000Z"),
    })).rejects.toThrow(/cleanup-created debt: ignored_path_added/i);
    expect(existsSync(join(prepared.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(true);

    rmSync(join(repo, "ignored-debris"), { recursive: true, force: true });
    const closed = await finishAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-with-debris",
      status: "closed",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T10:35:00.000Z"),
    });
    expect(closed.state).toBe("closed");
    await expect(validateBundleFile(prepared.bundlePath, {
      repoPath: repo,
      verifyLive: true,
      runtimeAttestation: SOURCE_RUNTIME,
    })).resolves.toEqual({ errors: [], ok: true });
  }, 35_000);

  it("refuses a harmful close and preserves the interrupted action as the final NOT_CLEAN boundary", async () => {
    const { evidence, repo } = fixture("interrupted");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T11:00:00.000Z"),
    });
    const key = debtKey(prepared.bundleDirectory);
    await beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "harmful-attempt",
      debtKey: key,
      kind: "local_edit",
      target: "repository",
      purpose: "pay the planning debt without creating public-safety debt",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T11:05:00.000Z"),
    });
    writeFileSync(join(repo, "planning", "done", "TASK.md"), [
      "---",
      "artifact_type: task",
      "task_id: TASK",
      "status: done",
      "top_level: true",
      "---",
      "Status: done",
      "",
    ].join("\n"));
    writeFileSync(join(repo, "README.md"), `contact=${"person"}@${"example.org"}\n`);
    commit(repo, "pay one debt but introduce another");

    await expect(finishAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "harmful-attempt",
      status: "closed",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T11:10:00.000Z"),
    })).rejects.toThrow(/closed action refused: 1 action-introduced observation/i);
    expect(existsSync(join(prepared.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(true);
    expect((json(join(prepared.bundleDirectory, "action-manifest.json")).actions as Array<Record<string, unknown>>).at(-1))
      .toMatchObject({ id: "harmful-attempt", status: "planned" });

    const interrupted = await finishAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "harmful-attempt",
      status: "interrupted",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T11:15:00.000Z"),
    });
    expect(interrupted.state).toBe("interrupted");
    expect(existsSync(join(prepared.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
    const report = json(join(prepared.bundleDirectory, "closeout-report.json"));
    const manifest = json(join(prepared.bundleDirectory, "action-manifest.json"));
    const regression = json(join(prepared.bundleDirectory, "regression-delta.json"));
    const publicDebt = (report.completion_debts as Array<Record<string, unknown>>)
      .find((row) => String(row.class).startsWith("public_safety_"));
    const finalAction = (manifest.actions as Array<Record<string, unknown>>).at(-1)!;
    const finalLane = ((manifest.coordination as Record<string, unknown>).lanes as Array<Record<string, unknown>>).at(-1)!;
    const check = (regression.action_checks as Array<Record<string, unknown>>).at(-1)!;
    expect(publicDebt).toMatchObject({
      state: "open",
      origin: {
        class: "introduced_by_run",
        action_id: "harmful-attempt",
        observation_evidence_ref: {
          path: expect.stringContaining("action-comparators/public_safety-after.json"),
          sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        },
      },
    });
    expect(finalAction).toMatchObject({ id: "harmful-attempt", status: "failed" });
    expect(manifest.execution_state).toBe("executed");
    expect(finalAction.outcome).toMatchObject({
      state: "verified",
      evidence: [{
        kind: "git_change",
        result: expect.stringContaining("interrupted"),
        evidence_ref: { path: expect.any(String), sha256: expect.stringMatching(/^[0-9a-f]{64}$/) },
      }],
    });
    expect(finalLane.state).toBe("blocked");
    expect(check).toMatchObject({
      action_id: "harmful-attempt",
      boundary_status: "interrupted",
      open_at_boundary_observation_ids: [expect.stringMatching(/^[0-9a-f]{64}$/)],
    });
    expect(report.verdict).toBe("NOT_CLEAN");
    await expect(validateBundleFile(prepared.bundlePath, {
      repoPath: repo,
      verifyLive: true,
      runtimeAttestation: SOURCE_RUNTIME,
    })).resolves.toEqual({ errors: [], ok: true });
    if (!publicDebt || typeof publicDebt.debt_key !== "string") throw new Error("introduced public debt was not detected");
    await expect(beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "forbidden-after-interruption",
      debtKey: publicDebt.debt_key,
      kind: "local_edit",
      target: "README.md",
      purpose: "prove interruption is terminal",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T11:20:00.000Z"),
    })).rejects.toThrow(/interrupted action is terminal and must remain the final action/i);
  }, 25_000);

  it("keeps detector scope frozen while allowing an action to remove a tracked debt-bearing file", async () => {
    const { evidence, repo } = fixture("tracked-cardinality");
    writeFileSync(join(repo, "obsolete.txt"), `contact=${"person"}@${"example.org"}\n`);
    commit(repo, "add obsolete unsafe file");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T12:00:00.000Z"),
    });
    const initialReport = json(join(prepared.bundleDirectory, "closeout-report.json"));
    const publicDebt = (initialReport.completion_debts as Array<Record<string, unknown>>)
      .find((row) => String(row.class).startsWith("public_safety_"));
    if (!publicDebt || typeof publicDebt.debt_key !== "string") throw new Error("fixture public-safety debt was not detected");

    await beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "remove-obsolete",
      debtKey: publicDebt.debt_key,
      kind: "recoverable_delete",
      target: "obsolete.txt",
      purpose: "remove an obsolete debt-bearing public file",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T12:05:00.000Z"),
    });
    rmSync(join(repo, "obsolete.txt"));
    commit(repo, "remove obsolete unsafe file");
    const closed = await finishAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "remove-obsolete",
      status: "closed",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T12:10:00.000Z"),
    });
    expect(closed.state).toBe("closed");
    const report = json(join(prepared.bundleDirectory, "closeout-report.json"));
    const finalPublicDebt = (report.completion_debts as Array<Record<string, unknown>>)
      .find((row) => row.debt_key === publicDebt.debt_key);
    expect(finalPublicDebt).toMatchObject({ state: "satisfied", origin: { class: "baseline" } });
    await expect(validateBundleFile(prepared.bundlePath, {
      repoPath: repo,
      verifyLive: true,
      runtimeAttestation: SOURCE_RUNTIME,
    })).resolves.toEqual({ errors: [], ok: true });
  }, 25_000);

  it("evidence keep: a refused begin leaves a pre-existing evidence directory byte for byte and releases its lock", async () => {
    const { evidence, repo } = fixture("evidence-kept");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T13:00:00.000Z"),
    });
    const key = debtKey(prepared.bundleDirectory);
    const lock = join(prepared.bundleDirectory, ".mister-clean-action.lock.json");
    const actionRoot = join(realpathSync(prepared.bundleDirectory), "action-evidence", "pay-planning");
    const keptFile = join(actionRoot, "prior-evidence.txt");
    const keptNestedFile = join(actionRoot, "hygiene", "before.json");
    mkdirSync(join(actionRoot, "hygiene"), { recursive: true });
    writeFileSync(keptFile, "prior evidence bytes\n\x00\xff kept\n");
    writeFileSync(keptNestedFile, "{\"kept\":true}\n");
    const keptBytes = readFileSync(keptFile);
    const keptNestedBytes = readFileSync(keptNestedFile);
    const entriesBefore = readdirSync(actionRoot).sort();
    expect(entriesBefore).toEqual(["hygiene", "prior-evidence.txt"]);
    expect(existsSync(lock)).toBe(false);

    await expect(beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning",
      debtKey: key,
      kind: "local_edit",
      target: "planning/done/TASK.md",
      purpose: "refuse to overwrite a pre-existing evidence directory",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T13:05:00.000Z"),
    })).rejects.toThrow(`action evidence directory already exists: ${actionRoot}`);

    expect(existsSync(actionRoot)).toBe(true);
    expect(readFileSync(keptFile)).toEqual(keptBytes);
    expect(readFileSync(keptNestedFile)).toEqual(keptNestedBytes);
    expect(readdirSync(actionRoot).sort()).toEqual(entriesBefore);
    expect(existsSync(lock)).toBe(false);
  }, 25_000);

  it("evidence keep: a begin that fails after creating its evidence directory removes it and releases its lock", async () => {
    const { evidence, repo } = fixture("evidence-own-failure");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T13:10:00.000Z"),
    });
    const key = debtKey(prepared.bundleDirectory);
    const lock = join(prepared.bundleDirectory, ".mister-clean-action.lock.json");
    const actionRoot = join(realpathSync(prepared.bundleDirectory), "action-evidence", "pay-planning");
    expect(existsSync(actionRoot)).toBe(false);
    expect(existsSync(lock)).toBe(false);
    let clockCalls = 0;
    const now = (): Date => {
      clockCalls += 1;
      if (clockCalls > 1) throw new Error("clock failed after the evidence directory was created");
      return new Date("2026-08-26T13:15:00.000Z");
    };

    await expect(beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning",
      debtKey: key,
      kind: "local_edit",
      target: "planning/done/TASK.md",
      purpose: "fail after creating the evidence directory",
      runtimeAttestation: SOURCE_RUNTIME,
      now,
    })).rejects.toThrow("clock failed after the evidence directory was created");

    expect(clockCalls).toBe(2);
    expect(existsSync(actionRoot)).toBe(false);
    expect(existsSync(lock)).toBe(false);
  }, 25_000);

  it("evidence keep: an evidence directory another actor creates during the begin is refused and kept", async () => {
    const { evidence, repo } = fixture("evidence-competing-actor");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T13:20:00.000Z"),
    });
    const key = debtKey(prepared.bundleDirectory);
    const lock = join(prepared.bundleDirectory, ".mister-clean-action.lock.json");
    const actionRoot = join(realpathSync(prepared.bundleDirectory), "action-evidence", "pay-planning");
    expect(existsSync(actionRoot)).toBe(false);
    expect(existsSync(lock)).toBe(false);
    let clockCalls = 0;
    competingActor.actionRoot = actionRoot;

    const refusal = await beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning",
      debtKey: key,
      kind: "local_edit",
      target: "planning/done/TASK.md",
      purpose: "refuse an evidence directory another actor created during the begin",
      runtimeAttestation: SOURCE_RUNTIME,
      now: (): Date => {
        clockCalls += 1;
        if (clockCalls > 1) throw new Error("clock failed after another actor created the evidence directory");
        return new Date("2026-08-26T13:25:00.000Z");
      },
    }).catch((error: unknown) => error);

    expect(competingActor.acted).toBe(true);
    expect(existsSync(actionRoot)).toBe(true);
    expect(readdirSync(actionRoot)).toEqual([competingActor.file]);
    expect(readFileSync(join(actionRoot, competingActor.file), "utf8")).toBe(competingActor.content);
    expect(refusal).toBeInstanceOf(Error);
    expect(refusal).toMatchObject({ message: `action evidence directory already exists: ${actionRoot}` });
    expect(existsSync(lock)).toBe(false);
  }, 25_000);

  it("evidence keep: a begin that fails after another writer replaced its evidence directory keeps the replacement and releases its lock", async () => {
    const { evidence, repo } = fixture("evidence-replaced");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T13:30:00.000Z"),
    });
    const key = debtKey(prepared.bundleDirectory);
    const lock = join(prepared.bundleDirectory, ".mister-clean-action.lock.json");
    const actionRoot = join(realpathSync(prepared.bundleDirectory), "action-evidence", "pay-planning");
    const base = dirname(evidence);
    const movedAside = join(base, "moved-aside");
    const replacement = join(base, "replacement");
    const keptFile = "prior-evidence.txt";
    const keptNestedFile = join("nested", "before.json");
    const keptLink = "link";
    mkdirSync(join(replacement, "nested"), { recursive: true });
    writeFileSync(join(replacement, keptFile), "prior evidence bytes\n\x00\xff kept\n");
    writeFileSync(join(replacement, keptNestedFile), "{\"kept\":true}\n");
    symlinkSync(keptFile, join(replacement, keptLink));
    const keptBytes = readFileSync(join(replacement, keptFile));
    const keptNestedBytes = readFileSync(join(replacement, keptNestedFile));
    const entriesBefore = readdirSync(replacement).sort();
    const nestedEntriesBefore = readdirSync(join(replacement, "nested")).sort();
    const replacementBefore = lstatSync(replacement);
    expect(existsSync(actionRoot)).toBe(false);
    expect(existsSync(lock)).toBe(false);
    let clockCalls = 0;
    let createdBefore: Stats | undefined;
    let createdEntriesBefore: string[] | undefined;

    await expect(beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning",
      debtKey: key,
      kind: "local_edit",
      target: "planning/done/TASK.md",
      purpose: "fail after another writer replaced the evidence directory",
      runtimeAttestation: SOURCE_RUNTIME,
      now: (): Date => {
        clockCalls += 1;
        if (clockCalls === 1) return new Date("2026-08-26T13:35:00.000Z");
        expect(existsSync(lock)).toBe(true);
        createdBefore = lstatSync(actionRoot);
        createdEntriesBefore = readdirSync(actionRoot).sort();
        expect(createdBefore.isDirectory()).toBe(true);
        renameSync(actionRoot, movedAside);
        renameSync(replacement, actionRoot);
        expect(lstatSync(movedAside).ino).toBe(createdBefore.ino);
        expect(lstatSync(actionRoot).ino).toBe(replacementBefore.ino);
        throw new Error("clock failed after another writer replaced the evidence directory");
      },
    })).rejects.toThrow("clock failed after another writer replaced the evidence directory");

    expect(clockCalls).toBe(2);
    expect(existsSync(actionRoot)).toBe(true);
    const replacementAfter = lstatSync(actionRoot);
    expect(replacementAfter.isDirectory()).toBe(true);
    expect(replacementAfter.dev).toBe(replacementBefore.dev);
    expect(replacementAfter.ino).toBe(replacementBefore.ino);
    expect(replacementAfter.mode).toBe(replacementBefore.mode);
    expect(readdirSync(actionRoot).sort()).toEqual(entriesBefore);
    expect(readFileSync(join(actionRoot, keptFile))).toEqual(keptBytes);
    expect(readdirSync(join(actionRoot, "nested")).sort()).toEqual(nestedEntriesBefore);
    expect(readFileSync(join(actionRoot, keptNestedFile))).toEqual(keptNestedBytes);
    expect(lstatSync(join(actionRoot, keptLink)).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(actionRoot, keptLink))).toBe(keptFile);
    expect(readFileSync(join(actionRoot, keptLink))).toEqual(keptBytes);
    expect(existsSync(replacement)).toBe(false);
    const createdAfter = lstatSync(movedAside);
    expect(createdAfter.isDirectory()).toBe(true);
    expect(createdAfter.dev).toBe(createdBefore?.dev);
    expect(createdAfter.ino).toBe(createdBefore?.ino);
    expect(createdAfter.mode).toBe(createdBefore?.mode);
    expect(readdirSync(movedAside).sort()).toEqual(createdEntriesBefore);
    expect(existsSync(lock)).toBe(false);
  }, 25_000);

  const replacementMoments = [
    ["right after the begin reserves it", "afterCreate"],
    ["just before the failed begin removes it", "beforeRemove"],
  ] as const;

  it.each(replacementMoments)("evidence keep: a populated directory another writer puts at the evidence directory %s survives and the lock is released", async (_, moment) => {
    const { evidence, repo } = fixture("evidence-writer-timing");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T13:40:00.000Z"),
    });
    const home = realpathSync(prepared.bundleDirectory);
    const parent = join(home, "action-evidence");
    const actionRoot = join(parent, "pay-planning");
    const lock = join(home, ".mister-clean-action.lock.json");
    const movedAside = join(evidence, "moved-aside");
    const replacement = join(evidence, "replacement");
    const keptBytes = Buffer.from([0, 255, 4, 19]);
    const replacementBefore = populatedDirectory(replacement, keptBytes);
    let clockCalls = 0;
    evidencePath.path = actionRoot;
    evidencePath[moment] = () => {
      renameSync(actionRoot, movedAside);
      renameSync(replacement, actionRoot);
    };

    await expect(beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning",
      debtKey: debtKey(prepared.bundleDirectory),
      kind: "local_edit",
      target: "planning/done/TASK.md",
      purpose: "keep a populated directory another writer put at the evidence directory",
      runtimeAttestation: SOURCE_RUNTIME,
      now: (): Date => {
        clockCalls += 1;
        if (clockCalls > 1) throw new Error("late failure after another writer replaced the evidence directory");
        return new Date("2026-08-26T13:45:00.000Z");
      },
    })).rejects.toThrow("late failure after another writer replaced the evidence directory");

    expect(clockCalls).toBe(2);
    expect(existsSync(actionRoot)).toBe(true);
    const replacementAfter = lstatSync(actionRoot);
    expect(replacementAfter.isDirectory()).toBe(true);
    expect(replacementAfter.dev).toBe(replacementBefore.dev);
    expect(replacementAfter.ino).toBe(replacementBefore.ino);
    expect(replacementAfter.mode).toBe(replacementBefore.mode);
    expect(tree(actionRoot)).toEqual(["link", "nested/prior"]);
    expect(lstatSync(join(actionRoot, "link")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(actionRoot, "link"))).toBe("nested/prior");
    expect(readFileSync(join(actionRoot, "link"))).toEqual(keptBytes);
    expect(readFileSync(join(actionRoot, "nested", "prior"))).toEqual(keptBytes);
    expect(existsSync(replacement)).toBe(false);
    expect(readdirSync(parent).sort()).toEqual(["pay-planning"]);
    expect(existsSync(lock)).toBe(false);
  }, 25_000);

  it("evidence keep: a begin that fails late, after writing its evidence and before its transaction, leaves no evidence directory, no staging directory and no lock", async () => {
    const { evidence, repo } = fixture("evidence-late-failure");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T13:50:00.000Z"),
    });
    const home = realpathSync(prepared.bundleDirectory);
    const parent = join(home, "action-evidence");
    const actionRoot = join(parent, "pay-planning");
    const lock = join(home, ".mister-clean-action.lock.json");
    const bundleFiles = ["closure-bundle.json", "closeout-report.json", "action-manifest.json"].map((name) => join(home, name));
    const bundleBytesBefore = bundleFiles.map((path) => readFileSync(path));
    let reserved: string[] | undefined;
    let stagedNames: string[] = [];
    let stagedMode: number | undefined;
    let stagedEntries: string[] = [];
    let stagedTree: string[] = [];
    evidencePath.path = lock;
    evidencePath.beforeRename = () => {
      reserved = readdirSync(actionRoot).sort();
      for (const name of readdirSync(parent)) {
        if (name === "pay-planning") continue;
        stagedNames = [...stagedNames, name];
        stagedMode = lstatSync(join(parent, name)).mode & 0o777;
        stagedEntries = readdirSync(join(parent, name)).sort();
        stagedTree = tree(join(parent, name));
      }
      throw new Error("late failure while rewriting the action lock");
    };

    await expect(beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning",
      debtKey: debtKey(prepared.bundleDirectory),
      kind: "local_edit",
      target: "planning/done/TASK.md",
      purpose: "fail after the evidence is written and before the transaction",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T13:55:00.000Z"),
    })).rejects.toThrow("late failure while rewriting the action lock");

    expect(stagedNames).toHaveLength(1);
    expect(stagedMode).toBe(0o700);
    expect(stagedEntries).toEqual(["coordination", "hygiene", "lifecycle.json", "pre-snapshot"]);
    expect(stagedTree).toContain("hygiene/before.json");
    expect(stagedTree).toContain("coordination/domain-observation.json");
    expect(stagedTree).toContain("coordination/lane-bootstrap.json");
    expect(stagedTree.filter((entry) => entry.endsWith("/closure-bundle.json"))).toHaveLength(1);
    expect(reserved).toEqual([]);
    expect(existsSync(actionRoot)).toBe(false);
    expect(readdirSync(parent)).toEqual([]);
    expect(existsSync(lock)).toBe(false);
    expect(bundleFiles.map((path) => readFileSync(path))).toEqual(bundleBytesBefore);
  }, 25_000);

  it("evidence keep: a populated directory another writer puts at the evidence directory just before the begin publishes leaves the bundle untouched, survives byte for byte, and the lock is released", async () => {
    const { evidence, repo } = fixture("evidence-replaced-before-publish");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T14:00:00.000Z"),
    });
    const home = realpathSync(prepared.bundleDirectory);
    const parent = join(home, "action-evidence");
    const actionRoot = join(parent, "pay-planning");
    const lock = join(home, ".mister-clean-action.lock.json");
    const movedAside = join(evidence, "moved-aside");
    const replacement = join(evidence, "replacement");
    const keptBytes = Buffer.from([0, 255, 4, 19]);
    const replacementBefore = populatedDirectory(replacement, keptBytes);
    const bundleFiles = ["closure-bundle.json", "closeout-report.json", "action-manifest.json"].map((name) => join(home, name));
    const bundleBytesBefore = bundleFiles.map((path) => readFileSync(path));
    let publishAttempts = 0;
    evidencePath.path = actionRoot;
    evidencePath.beforeRename = () => {
      publishAttempts += 1;
      evidencePath.beforeRename = undefined;
      renameSync(actionRoot, movedAside);
      renameSync(replacement, actionRoot);
    };

    await expect(beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning",
      debtKey: debtKey(prepared.bundleDirectory),
      kind: "local_edit",
      target: "planning/done/TASK.md",
      purpose: "replace the evidence directory before the begin publishes",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T14:05:00.000Z"),
    })).rejects.toMatchObject({ syscall: "rename", code: expect.stringMatching(/^(EEXIST|ENOTEMPTY)$/u) });

    expect(publishAttempts).toBe(1);
    expect(existsSync(actionRoot)).toBe(true);
    const replacementAfter = lstatSync(actionRoot);
    expect(replacementAfter.isDirectory()).toBe(true);
    expect(replacementAfter.dev).toBe(replacementBefore.dev);
    expect(replacementAfter.ino).toBe(replacementBefore.ino);
    expect(replacementAfter.mode).toBe(replacementBefore.mode);
    expect(tree(actionRoot)).toEqual(["link", "nested/prior"]);
    expect(lstatSync(join(actionRoot, "link")).isSymbolicLink()).toBe(true);
    expect(readlinkSync(join(actionRoot, "link"))).toBe("nested/prior");
    expect(readFileSync(join(actionRoot, "link"))).toEqual(keptBytes);
    expect(readFileSync(join(actionRoot, "nested", "prior"))).toEqual(keptBytes);
    expect(existsSync(replacement)).toBe(false);
    expect(bundleFiles.map((path) => readFileSync(path))).toEqual(bundleBytesBefore);
    expect(readdirSync(parent).sort()).toEqual(["pay-planning"]);
    expect(existsSync(lock)).toBe(false);
  }, 25_000);

  it("evidence keep: a transactional write that fails after the begin published its evidence leaves no evidence directory, no staging directory, an unchanged bundle and no lock", async () => {
    const { evidence, repo } = fixture("evidence-transaction-failure");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T14:10:00.000Z"),
    });
    const home = realpathSync(prepared.bundleDirectory);
    const parent = join(home, "action-evidence");
    const actionRoot = join(parent, "pay-planning");
    const lock = join(home, ".mister-clean-action.lock.json");
    const reportPath = join(home, "closeout-report.json");
    const bundleFiles = ["closure-bundle.json", "closeout-report.json", "action-manifest.json"].map((name) => join(home, name));
    const bundleBytesBefore = bundleFiles.map((path) => readFileSync(path));
    let reportRenames = 0;
    let publishedAtFailure: { readonly parent: string[]; readonly evidence: string[] } | undefined;
    evidencePath.path = reportPath;
    evidencePath.beforeRename = () => {
      reportRenames += 1;
      if (reportRenames > 1) return;
      publishedAtFailure = { parent: readdirSync(parent).sort(), evidence: readdirSync(actionRoot).sort() };
      throw new Error("late failure of the transactional write");
    };

    await expect(beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning",
      debtKey: debtKey(prepared.bundleDirectory),
      kind: "local_edit",
      target: "planning/done/TASK.md",
      purpose: "fail in the transactional write after the evidence is published",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T14:15:00.000Z"),
    })).rejects.toThrow("late failure of the transactional write");

    expect(publishedAtFailure).toEqual({
      parent: ["pay-planning"],
      evidence: ["coordination", "hygiene", "lifecycle.json", "pre-snapshot"],
    });
    expect(existsSync(actionRoot)).toBe(false);
    expect(readdirSync(parent)).toEqual([]);
    expect(bundleFiles.map((path) => readFileSync(path))).toEqual(bundleBytesBefore);
    expect(existsSync(lock)).toBe(false);
  }, 25_000);
});
