import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { type Stats, closeSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { beginAction, finishAction } from "./action-lifecycle.js";
import { captureRepositoryObject } from "./repository-object.js";
import { discoverNativeGates } from "./native-gates.js";
import {
  createEvidenceWritePort,
  type ActionBeginPort,
  type BeginActionStep,
  type EvidenceWritePort,
  writeExclusive,
} from "./action-lifecycle-runtime.js";
import { nodeProcessPort } from "./action-hygiene.js";
import { runNativeGates, writeOutput } from "./native-gate-runner.js";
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

const BEGIN_STEPS = [
  "S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08", "S09", "S10",
  "S11", "S12", "S13", "S14", "S15", "S16", "S17", "S18", "S19", "S20",
  "S21", "S22", "S23", "S24", "S25", "S26", "S27", "S28", "S29", "S30",
] as const satisfies readonly BeginActionStep[];
const CANONICAL_OUTPUTS = ["closeout-report.json", "action-manifest.json", "closure-bundle.json"] as const;
const SNAPSHOT_WRITES = [
  "criteria-source.json",
  "planning-audit.json",
  "github-actions-audit.json",
  "language-policy-audit.json",
  "semantic-audit.json",
  "native-gate-discovery.json",
  "native-gate-coverage.json",
  "native-gate-validation.json",
  "process-census.json",
  "local-target-policy.json",
  "regression-delta.json",
  "debris-census.json",
  "independent-review.json",
  "action-manifest.json",
  "closeout-report.json",
  "closure-bundle.json",
] as const;
const SNAPSHOT_READS = [
  "closure-bundle.json",
  "closeout-report.json",
  "action-manifest.json",
  "regression-delta.json",
  "native-gate-discovery.json",
  "native-gate-coverage.json",
] as const;

interface SharedBoundary {
  readonly repo: string;
  readonly evidence: string;
  readonly bundleDirectory: string;
  readonly debtKey: string;
}

let sharedBoundaryPromise: Promise<SharedBoundary> | undefined;
let nativeBoundaryPromise: Promise<SharedBoundary> | undefined;
const sharedRoots: string[] = [];
let caseSequence = 0;

afterAll(() => {
  for (const root of sharedRoots.splice(0)) rmSync(root, { force: true, recursive: true });
});

function retainSharedRoot(evidence: string): void {
  const root = dirname(evidence);
  sharedRoots.push(root);
  roots.splice(roots.indexOf(root), 1);
}

function sharedBoundary(): Promise<SharedBoundary> {
  sharedBoundaryPromise ??= (async () => {
    const { evidence, repo } = fixture("evidence-commit-shared");
    retainSharedRoot(evidence);
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "shared-boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-27T00:00:00.000Z"),
    });
    return {
      repo,
      evidence,
      bundleDirectory: prepared.bundleDirectory,
      debtKey: debtKey(prepared.bundleDirectory),
    };
  })();
  return sharedBoundaryPromise;
}

function nativeBoundary(): Promise<SharedBoundary> {
  nativeBoundaryPromise ??= (async () => {
    const { evidence, repo } = fixture("evidence-commit-native");
    retainSharedRoot(evidence);
    writeFileSync(join(repo, "package.json"), `${JSON.stringify({ name: "action-commit-fixture", private: true, packageManager: "pnpm@11.0.3", scripts: { test: "node --version" } }, null, 2)}\n`);
    commit(repo, "add a native test gate");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "native-boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-27T00:00:00.000Z"),
    });
    return {
      repo,
      evidence,
      bundleDirectory: prepared.bundleDirectory,
      debtKey: debtKey(prepared.bundleDirectory),
    };
  })();
  return nativeBoundaryPromise;
}

async function copiedBoundary(source: Promise<SharedBoundary> = sharedBoundary()): Promise<SharedBoundary> {
  const shared = await source;
  caseSequence += 1;
  const directory = join(shared.evidence, `case-${caseSequence}`);
  const bundleDirectory = join(directory, "bundle");
  cpSync(shared.bundleDirectory, bundleDirectory, { recursive: true });
  return { ...shared, bundleDirectory };
}

function canonicalBytes(bundleDirectory: string): Map<string, Buffer> {
  return new Map(CANONICAL_OUTPUTS.map((name) => [name, readFileSync(join(bundleDirectory, name))]));
}

function expectCanonicalUnchanged(bundleDirectory: string, before: Map<string, Buffer>): void {
  for (const name of CANONICAL_OUTPUTS) {
    expect(readFileSync(join(bundleDirectory, name))).toEqual(before.get(name));
  }
}

function errorText(error: unknown): string {
  if (error instanceof AggregateError) return [error.message, ...error.errors.map(errorText)].join("\n");
  return String(error);
}

function operationError(operation: () => void): unknown {
  try {
    operation();
  } catch (error) {
    return error;
  }
  throw new Error("expected operation to fail");
}

function replaceWithSameBytes(path: string): Stats {
  const replacement = `${path}.replacement`;
  writeFileSync(replacement, readFileSync(path));
  renameSync(replacement, path);
  return statSync(path);
}

function replaceDirectory(path: string): string {
  const original = `${path}-original`;
  renameSync(path, original);
  mkdirSync(path, { mode: 0o700 });
  return original;
}

function directorySnapshot(root: string): Map<string, string> {
  const snapshot = new Map<string, string>();
  const visit = (directory: string, prefix: string): void => {
    const entries = readdirSync(directory, { withFileTypes: true })
      .sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const path = join(directory, entry.name);
      const key = `${prefix}${entry.name}`;
      if (entry.isSymbolicLink()) {
        snapshot.set(key, `symlink:${readlinkSync(path)}`);
      } else if (entry.isDirectory()) {
        snapshot.set(`${key}/`, "directory");
        visit(path, `${key}/`);
      } else {
        snapshot.set(key, createHash("sha256").update(readFileSync(path)).digest("hex"));
      }
    }
  };
  visit(root, "");
  return snapshot;
}

function beginResidue(bundleDirectory: string, id: string): string[] {
  const home = join(bundleDirectory, "action-evidence");
  if (!existsSync(home)) return [];
  return readdirSync(home).filter((name) => name === id || name.startsWith(`.${id}.staging-`)).sort();
}

function expectFailedBeginClean(bundleDirectory: string, id: string, before: Map<string, Buffer>): void {
  expectCanonicalUnchanged(bundleDirectory, before);
  expect(beginResidue(bundleDirectory, id)).toEqual([]);
  expect(existsSync(join(bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
}

function actionPort(evidence: EvidenceWritePort, before: (step: BeginActionStep) => void = () => {}): ActionBeginPort {
  return {
    evidence,
    run<T>(step: BeginActionStep, operation: () => T): T {
      before(step);
      return operation();
    },
    async runAsync<T>(step: BeginActionStep, operation: () => Promise<T>): Promise<T> {
      before(step);
      return await operation();
    },
  };
}

function beginInput(boundary: SharedBoundary, port: ActionBeginPort): Parameters<typeof beginAction>[0] {
  return {
    bundleDirectory: boundary.bundleDirectory,
    id: "pay-planning",
    debtKey: boundary.debtKey,
    kind: "local_edit",
    target: "planning/done/TASK.md",
    purpose: "reconcile the lifecycle projection",
    runtimeAttestation: SOURCE_RUNTIME,
    now: () => new Date("2026-08-27T00:05:00.000Z"),
    port,
  };
}

async function beginError(boundary: SharedBoundary, port: ActionBeginPort): Promise<unknown> {
  const result = await beginAction(beginInput(boundary, port)).then(() => undefined, (error: unknown) => error);
  if (result === undefined) throw new Error("expected action begin to fail");
  return result;
}

function stagedFailurePort(
  evidence: EvidenceWritePort,
  message: string,
  tamper: (staging: string) => void,
): ActionBeginPort {
  return actionPort(evidence, (step) => {
    if (step !== "S30") return;
    const staging = evidence.stagingDirectory;
    if (!staging) throw new Error("evidence staging was not created");
    tamper(staging);
    throw new Error(message);
  });
}

function plantPublicOccupant(bundleDirectory: string, id: string, bytes: string): string {
  const root = join(bundleDirectory, "action-evidence", id);
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "foreign.txt"), bytes);
  return join(root, "foreign.txt");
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
    const openedCoordination = openedManifest.coordination as Record<string, unknown>;
    expect(openedManifest.actions).toEqual([]);
    expect(openedCoordination.lanes).toEqual([]);
    expect(opened.repositoryObject.sha256).toMatch(/^[0-9a-f]{64}$/u);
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
    expect(manifest.execution_state).toBe("executed");
    expect((manifest.actions as Array<Record<string, unknown>>).map((action) => action.status))
      .toEqual(["executed"]);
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
    expect(json(join(prepared.bundleDirectory, "action-manifest.json")).actions).toEqual([]);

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

  for (const step of BEGIN_STEPS) {
    it(`evidence commit: failure at ${step} leaves the evidence home unchanged`, async () => {
      const boundary = await copiedBoundary();
      const before = canonicalBytes(boundary.bundleDirectory);
      const evidence = createEvidenceWritePort();
      const port = actionPort(evidence, (current) => {
        if (current === step) throw new Error(`injected ${step}`);
      });
      await expect(beginAction(beginInput(boundary, port))).rejects.toThrow(`injected ${step}`);
      expectFailedBeginClean(boundary.bundleDirectory, "pay-planning", before);
    }, 120_000);
  }

  for (const name of SNAPSHOT_WRITES) {
    it(`evidence commit: failure at dynamic snapshot write ${name} leaves the evidence home unchanged`, async () => {
      const boundary = await copiedBoundary();
      const before = canonicalBytes(boundary.bundleDirectory);
      const evidence = createEvidenceWritePort();
      const open = evidence.open.bind(evidence);
      evidence.open = (path) => {
        if (path.endsWith(`/mister-clean/pre/${name}`)) throw new Error(`injected snapshot write ${name}`);
        return open(path);
      };
      await expect(beginAction(beginInput(boundary, actionPort(evidence)))).rejects.toThrow(`injected snapshot write ${name}`);
      expectFailedBeginClean(boundary.bundleDirectory, "pay-planning", before);
    }, 120_000);
  }

  for (const stream of ["stdout", "stderr"] as const) {
    it(`evidence commit: failure at dynamic native ${stream} write leaves the evidence home unchanged`, async () => {
      const boundary = await copiedBoundary(nativeBoundary());
      const before = canonicalBytes(boundary.bundleDirectory);
      const evidence = createEvidenceWritePort();
      const open = evidence.open.bind(evidence);
      evidence.open = (path) => {
        if (path.includes("/native-gate-output/") && path.endsWith(`.${stream}.bin`)) {
          throw new Error(`injected native ${stream} write`);
        }
        return open(path);
      };
      await expect(beginAction(beginInput(boundary, actionPort(evidence)))).rejects.toThrow(`injected native ${stream} write`);
      expectFailedBeginClean(boundary.bundleDirectory, "pay-planning", before);
    }, 120_000);
  }

  it("evidence commit: failure at dynamic native gate result write leaves the evidence home unchanged", async () => {
    const boundary = await copiedBoundary(nativeBoundary());
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    const open = evidence.open.bind(evidence);
    evidence.open = (path) => {
      if (/\/native-gate-[0-9a-f]{16}\.json$/u.test(path)) throw new Error("injected native gate result write");
      return open(path);
    };
    await expect(beginAction(beginInput(boundary, actionPort(evidence)))).rejects.toThrow("injected native gate result write");
    expectFailedBeginClean(boundary.bundleDirectory, "pay-planning", before);
  }, 120_000);

  for (const name of SNAPSHOT_READS) {
    it(`evidence commit: failure at dynamic snapshot read ${name} leaves the evidence home unchanged`, async () => {
      const boundary = await copiedBoundary();
      const before = canonicalBytes(boundary.bundleDirectory);
      const evidence = createEvidenceWritePort();
      const readText = evidence.readText.bind(evidence);
      evidence.readText = (path) => {
        if (path.endsWith(`/mister-clean/pre/${name}`)) throw new Error(`injected snapshot read ${name}`);
        return readText(path);
      };
      await expect(beginAction(beginInput(boundary, actionPort(evidence)))).rejects.toThrow(`injected snapshot read ${name}`);
      expectFailedBeginClean(boundary.bundleDirectory, "pay-planning", before);
    }, 120_000);
  }

  it("evidence commit: QA-SD-D1 preserves a replacement public occupant", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    let foreign = "";
    const port = actionPort(evidence, (step) => {
      if (step === "S30") foreign = plantPublicOccupant(boundary.bundleDirectory, "pay-planning", "replacement-d1\n");
    });
    await expect(beginAction(beginInput(boundary, port))).rejects.toThrow();
    expect(readFileSync(foreign, "utf8")).toBe("replacement-d1\n");
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(beginResidue(boundary.bundleDirectory, "pay-planning")).toEqual(["pay-planning"]);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: QA-SD-D2 preserves a replacement after the last observation", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    const publish = evidence.publish.bind(evidence);
    let foreign = "";
    evidence.publish = (actionRoot) => {
      foreign = plantPublicOccupant(boundary.bundleDirectory, "pay-planning", "replacement-d2\n");
      publish(actionRoot);
    };
    await expect(beginAction(beginInput(boundary, actionPort(evidence)))).rejects.toThrow();
    expect(readFileSync(foreign, "utf8")).toBe("replacement-d2\n");
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(beginResidue(boundary.bundleDirectory, "pay-planning")).toEqual(["pay-planning"]);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: QA-SD-D3 preserves a replacement before the first observation", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    let foreign = "";
    const port = actionPort(evidence, (step) => {
      if (step === "S11") foreign = plantPublicOccupant(boundary.bundleDirectory, "pay-planning", "replacement-d3\n");
    });
    await expect(beginAction(beginInput(boundary, port))).rejects.toThrow();
    expect(readFileSync(foreign, "utf8")).toBe("replacement-d3\n");
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(beginResidue(boundary.bundleDirectory, "pay-planning")).toEqual(["pay-planning"]);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: QA-SD-D5 never unpublishes an in-place edit", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    const lifecycle = join(boundary.bundleDirectory, "action-evidence", "pay-planning", "lifecycle.json");
    const publish = evidence.publish.bind(evidence);
    evidence.publish = (actionRoot) => {
      publish(actionRoot);
      writeFileSync(lifecycle, "foreign in-place edit\n");
      throw new Error("injected post-publication transaction failure");
    };
    await expect(beginAction(beginInput(boundary, actionPort(evidence)))).rejects.toThrow("injected post-publication transaction failure");
    expect(readFileSync(lifecycle, "utf8")).toBe("foreign in-place edit\n");
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: QA-SD-D6 leaves a public replacement at its path", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    let foreign = "";
    const port = actionPort(evidence, (step) => {
      if (step === "S29") foreign = plantPublicOccupant(boundary.bundleDirectory, "pay-planning", "replacement-d6\n");
    });
    await expect(beginAction(beginInput(boundary, port))).rejects.toThrow();
    expect(readFileSync(foreign, "utf8")).toBe("replacement-d6\n");
    expect(beginResidue(boundary.bundleDirectory, "pay-planning")).toEqual(["pay-planning"]);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: QA-SD-D7 preserves a planted staging file", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    let planted = "";
    const port = stagedFailurePort(evidence, "injected publication refusal", (staging) => {
      planted = join(staging, "unrecorded.bin");
      writeFileSync(planted, "planted\n");
    });
    const result = await beginError(boundary, port);
    expect(result).toBeInstanceOf(AggregateError);
    expect(String(result)).toContain(evidence.stagingDirectory);
    expect(readFileSync(planted, "utf8")).toBe("planted\n");
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, "action-evidence", "pay-planning"))).toBe(false);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: partial exclusive write removes only its journal entry", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    const open = evidence.open.bind(evidence);
    let partial = "";
    let planted = "";
    evidence.open = (path) => {
      const handle = open(path);
      if (!path.endsWith("/mister-clean/pre/criteria-source.json")) return handle;
      partial = path;
      planted = join(dirname(path), "unrecorded.bin");
      writeFileSync(planted, "planted\n");
      return {
        write(bytes) {
          handle.write(bytes.slice(0, 1));
          throw new Error("injected partial write");
        },
        close: () => handle.close(),
      };
    };
    const result = await beginAction(beginInput(boundary, actionPort(evidence))).then(() => undefined, (error: unknown) => error);
    expect(result).toBeInstanceOf(AggregateError);
    expect(existsSync(partial)).toBe(false);
    expect(readFileSync(planted, "utf8")).toBe("planted\n");
    expect(String(result)).toContain(evidence.stagingDirectory);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: cleanup failure releases the lock and names staging", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    evidence.unlink = () => {
      throw new Error("injected unlink failure");
    };
    const port = stagedFailurePort(evidence, "injected publication refusal", () => {});
    const result = await beginError(boundary, port);
    expect(result).toBeInstanceOf(AggregateError);
    expect(String(result)).toContain(evidence.stagingDirectory);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: cleanup preserves a replaced staged file", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    let lifecycle = "";
    const port = stagedFailurePort(evidence, "injected replacement cleanup", (staging) => {
      lifecycle = join(staging, "lifecycle.json");
      rmSync(lifecycle);
      writeFileSync(lifecycle, "foreign replacement\n");
    });
    const result = await beginError(boundary, port);
    expect(readFileSync(lifecycle, "utf8")).toBe("foreign replacement\n");
    expect(errorText(result)).toContain(lifecycle);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: cleanup preserves an edited completed staged file", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    let lifecycle = "";
    const port = stagedFailurePort(evidence, "injected in-place cleanup", (staging) => {
      lifecycle = join(staging, "lifecycle.json");
      writeFileSync(lifecycle, "foreign in-place edit\n");
    });
    const result = await beginError(boundary, port);
    expect(readFileSync(lifecycle, "utf8")).toBe("foreign in-place edit\n");
    expect(errorText(result)).toContain(lifecycle);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: journaled writes require staging and stay contained", () => {
    const root = mkdtempSync(join(tmpdir(), "mister-clean-staging-containment-"));
    roots.push(root);
    const evidence = createEvidenceWritePort();
    const beforeStaging = join(root, "before-staging.json");
    expect(() => evidence.write(beforeStaging, "not created\n")).toThrow("evidence staging has not been created");
    expect(existsSync(beforeStaging)).toBe(false);
    const staging = evidence.createStaging(join(root, "action-evidence", "pay-planning"));
    const escaping = join(root, "escaping.json");
    expect(() => evidence.write(escaping, "not created\n")).toThrow(`journaled evidence write escapes staging: ${escaping}`);
    expect(existsSync(escaping)).toBe(false);
    expect(readdirSync(staging)).toEqual([]);
  });

  it("evidence commit: cleanup preserves a symlink and its target", () => {
    const root = mkdtempSync(join(tmpdir(), "mister-clean-staging-symlink-"));
    roots.push(root);
    const evidence = createEvidenceWritePort();
    const staging = evidence.createStaging(join(root, "action-evidence", "pay-planning"));
    const staged = join(staging, "lifecycle.json");
    const target = join(root, "foreign-target.json");
    evidence.write(staged, "original\n");
    writeFileSync(target, "foreign target\n");
    rmSync(staged);
    symlinkSync(target, staged);
    const result = operationError(() => evidence.cleanup());
    expect(lstatSync(staged).isSymbolicLink()).toBe(true);
    expect(readFileSync(target, "utf8")).toBe("foreign target\n");
    expect(errorText(result)).toContain(staged);
  });

  it("evidence commit: cleanup preserves same-byte replacements by file identity", () => {
    const root = mkdtempSync(join(tmpdir(), "mister-clean-staging-identity-"));
    roots.push(root);
    const evidence = createEvidenceWritePort();
    const staging = evidence.createStaging(join(root, "action-evidence", "pay-planning"));
    const completed = join(staging, "completed.json");
    const unfinished = join(staging, "unfinished.json");
    evidence.write(completed, "completed\n");
    const handle = evidence.open(unfinished);
    handle.write("unfinished\n");
    const digest = evidence.digest.bind(evidence);
    evidence.digest = () => {
      throw new Error("injected close digest failure");
    };
    expect(() => handle.close()).toThrow("injected close digest failure");
    evidence.digest = digest;
    const completedOriginal = statSync(completed);
    const unfinishedOriginal = statSync(unfinished);
    const completedReplacement = replaceWithSameBytes(completed);
    const unfinishedReplacement = replaceWithSameBytes(unfinished);
    expect([completedReplacement.dev, completedReplacement.ino]).not.toEqual([completedOriginal.dev, completedOriginal.ino]);
    expect([unfinishedReplacement.dev, unfinishedReplacement.ino]).not.toEqual([unfinishedOriginal.dev, unfinishedOriginal.ino]);
    const result = operationError(() => evidence.cleanup());
    expect(errorText(result)).toContain(completed);
    expect(errorText(result)).toContain(unfinished);
    expect(readFileSync(completed, "utf8")).toBe("completed\n");
    expect(readFileSync(unfinished, "utf8")).toBe("unfinished\n");
    expect([statSync(completed).dev, statSync(completed).ino]).toEqual([completedReplacement.dev, completedReplacement.ino]);
    expect([statSync(unfinished).dev, statSync(unfinished).ino]).toEqual([unfinishedReplacement.dev, unfinishedReplacement.ino]);
  });

  it("evidence commit: cleanup preserves a replaced staging directory", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    let replacement = "";
    let original = "";
    const port = stagedFailurePort(evidence, "injected replaced staging cleanup", (staging) => {
      replacement = staging;
      original = replaceDirectory(staging);
    });
    const result = await beginError(boundary, port);
    expect(existsSync(replacement)).toBe(true);
    expect(existsSync(original)).toBe(true);
    expect(errorText(result)).toContain(replacement);
    expect(errorText(result)).toContain("remaining paths");
    expect(errorText(result)).toContain("no longer owned");
    expect(existsSync(join(boundary.bundleDirectory, "action-evidence", "pay-planning"))).toBe(false);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: cleanup preserves a replaced directory inside staging", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    let replacement = "";
    let original = "";
    const port = stagedFailurePort(evidence, "injected replaced nested cleanup", (staging) => {
      replacement = join(staging, "coordination");
      original = replaceDirectory(replacement);
    });
    const result = await beginError(boundary, port);
    expect(existsSync(replacement)).toBe(true);
    expect(existsSync(original)).toBe(true);
    expect(errorText(result)).toContain(replacement);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: cleanup preserves a replaced action-evidence parent", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    let replacement = "";
    let original = "";
    const port = stagedFailurePort(evidence, "injected replaced parent cleanup", () => {
      replacement = join(boundary.bundleDirectory, "action-evidence");
      original = replaceDirectory(replacement);
    });
    const result = await beginError(boundary, port);
    expect(existsSync(replacement)).toBe(true);
    expect(existsSync(original)).toBe(true);
    expect(errorText(result)).toContain(replacement);
    expect(existsSync(join(boundary.bundleDirectory, "action-evidence", "pay-planning"))).toBe(false);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: release preserves a replaced action lock", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    const lockPath = join(boundary.bundleDirectory, ".mister-clean-action.lock.json");
    let replacement: Stats | undefined;
    let replacementBytes = Buffer.alloc(0);
    const port = stagedFailurePort(evidence, "injected replaced lock release", () => {
      replacementBytes = readFileSync(lockPath);
      replacement = replaceWithSameBytes(lockPath);
    });
    const result = await beginError(boundary, port);
    expect(errorText(result)).toContain(lockPath);
    expect(readFileSync(lockPath)).toEqual(replacementBytes);
    expect(replacement).toBeDefined();
    if (!replacement) throw new Error("lock replacement was not created");
    expect([statSync(lockPath).dev, statSync(lockPath).ino]).toEqual([replacement.dev, replacement.ino]);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
  }, 120_000);

  it("evidence commit: failed lock write preserves a replacement lock", () => {
    const root = mkdtempSync(join(tmpdir(), "mister-clean-lock-replacement-"));
    roots.push(root);
    const path = join(root, "action.lock.json");
    let replacement: Stats | undefined;
    const result = operationError(() => writeExclusive(path, { action: "test" }, {
      write: () => {
        replacement = replaceWithSameBytes(path);
        throw new Error("injected replaced lock write failure");
      },
      close: closeSync,
    }));
    expect(errorText(result)).toContain(path);
    expect(existsSync(path)).toBe(true);
    expect(replacement).toBeDefined();
    if (!replacement) throw new Error("lock replacement was not created");
    expect([statSync(path).dev, statSync(path).ino]).toEqual([replacement.dev, replacement.ino]);
  });

  it("evidence commit: publication refuses a replaced staging directory", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    let replacement = "";
    let original = "";
    const port = actionPort(evidence, (step) => {
      if (step !== "S30") return;
      replacement = evidence.stagingDirectory ?? "";
      original = replaceDirectory(replacement);
    });
    const result = await beginAction(beginInput(boundary, port)).then(() => undefined, (error: unknown) => error);
    expect(existsSync(replacement)).toBe(true);
    expect(existsSync(original)).toBe(true);
    expect(existsSync(join(boundary.bundleDirectory, "action-evidence", "pay-planning"))).toBe(false);
    expect(errorText(result)).toContain(replacement);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: unlock failure preserves the earlier error order", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    evidence.releaseLock = () => {
      throw new Error("injected unlock failure");
    };
    const port = stagedFailurePort(evidence, "injected earlier failure", () => {});
    const result = await beginError(boundary, port);
    expect(result).toBeInstanceOf(AggregateError);
    if (!(result instanceof AggregateError)) throw new Error("expected aggregated begin failures");
    expect(result.errors.map(errorText)).toEqual([
      "Error: injected earlier failure",
      "Error: injected unlock failure",
    ]);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
  }, 120_000);

  it("evidence commit: directory removal failure is named and releases the lock", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    let failedDirectory = "";
    evidence.rmdir = (path) => {
      failedDirectory = path;
      throw new Error(`injected rmdir failure: ${path}`);
    };
    const port = stagedFailurePort(evidence, "injected publication refusal", () => {});
    const result = await beginError(boundary, port);
    expect(failedDirectory).not.toBe("");
    expect(errorText(result)).toContain(`injected rmdir failure: ${failedDirectory}`);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: failed lock write removes only its own lock", () => {
    const root = mkdtempSync(join(tmpdir(), "mister-clean-lock-write-"));
    roots.push(root);
    const path = join(root, "action.lock.json");
    expect(() => writeExclusive(path, { action: "test" }, {
      write: () => {
        throw new Error("injected lock write failure");
      },
      close: closeSync,
    })).toThrow("injected lock write failure");
    expect(existsSync(path)).toBe(false);
  });

  it("evidence commit: failed lock close removes only its own lock", () => {
    const root = mkdtempSync(join(tmpdir(), "mister-clean-lock-close-"));
    roots.push(root);
    const path = join(root, "action.lock.json");
    expect(() => writeExclusive(path, { action: "test" }, {
      write: (descriptor, bytes) => writeFileSync(descriptor, bytes, "utf8"),
      close: (descriptor) => {
        closeSync(descriptor);
        throw new Error("injected lock close failure");
      },
    })).toThrow("injected lock close failure");
    expect(existsSync(path)).toBe(false);
  });

  it("evidence commit: failed lock acquisition preserves another process lock", () => {
    const root = mkdtempSync(join(tmpdir(), "mister-clean-lock-foreign-"));
    roots.push(root);
    const path = join(root, "action.lock.json");
    writeFileSync(path, "foreign lock\n");
    expect(() => writeExclusive(path, { action: "test" })).toThrow();
    expect(readFileSync(path, "utf8")).toBe("foreign lock\n");
  });

  it("evidence commit: plain prepare restores default file and directory modes", async () => {
    const boundary = await sharedBoundary();
    const umask = process.umask();
    expect(statSync(join(boundary.bundleDirectory, "criteria-source.json")).mode & 0o777).toBe(0o666 & ~umask);
    expect(statSync(boundary.bundleDirectory).mode & 0o777).toBe(0o777 & ~umask);
  });

  it("evidence commit: plain native gate output stays exclusive mode 0600", async () => {
    const root = mkdtempSync(join(tmpdir(), "mister-clean-native-output-"));
    roots.push(root);
    const output = await writeOutput(root, "native-gate", "stdout", Buffer.from("output\n"), true);
    expect(statSync(join(root, output.path)).mode & 0o777).toBe(0o600);
  });

  it("evidence commit: plain native gate execution creates mode 0700 evidence directory", async () => {
    const { evidence, repo } = fixture("native-directory-mode");
    writeFileSync(join(repo, "package.json"), `${JSON.stringify({ name: "action-native-directory", private: true, packageManager: "pnpm@11.0.3", scripts: { test: "node --version" } }, null, 2)}\n`);
    commit(repo, "add native directory fixture");
    const evidenceDirectory = join(evidence, "native-gate-output");
    await runNativeGates(repo, discoverNativeGates(repo, captureRepositoryObject(repo)), evidenceDirectory);
    expect(statSync(evidenceDirectory).mode & 0o777).toBe(0o700);
  });

  it("evidence commit: finish refuses an earlier release planned action before writing", async () => {
    const boundary = await copiedBoundary();
    await beginAction(beginInput(boundary, actionPort(createEvidenceWritePort())));
    const manifestPath = join(boundary.bundleDirectory, "action-manifest.json");
    const manifest = json(manifestPath);
    const lifecycle = json(join(boundary.bundleDirectory, "action-evidence", "pay-planning", "lifecycle.json"));
    manifest.actions = [lifecycle.action];
    const coordination = manifest.coordination as Record<string, unknown>;
    coordination.lanes = [{ id: "action-pay-planning", state: "active" }];
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const before = canonicalBytes(boundary.bundleDirectory);
    const lockPath = join(boundary.bundleDirectory, ".mister-clean-action.lock.json");
    const lockBefore = readFileSync(lockPath);
    const result = await finishAction({
      bundleDirectory: boundary.bundleDirectory,
      id: "pay-planning",
      status: "closed",
      runtimeAttestation: SOURCE_RUNTIME,
    }).then(() => undefined, (error: unknown) => error);
    expect(errorText(result)).toContain("action pay-planning was begun by an earlier release and must be finished with that release");
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(readFileSync(lockPath)).toEqual(lockBefore);
  }, 120_000);

  for (const [field, value] of [
    ["lane_id", "action-other"],
    ["task_id", "pay-other"],
    ["parent_operation_ids", ["other-parent"]],
    ["before_object", "0".repeat(64)],
    ["after_object", "0".repeat(64)],
    ["recorded_at", "2026-08-27T00:05:01.000Z"],
  ] as const) {
    it(`evidence commit: finish refuses lifecycle projection mismatch at ${field}`, async () => {
      const boundary = await copiedBoundary();
      await beginAction(beginInput(boundary, actionPort(createEvidenceWritePort())));
      const lifecyclePath = join(boundary.bundleDirectory, "action-evidence", "pay-planning", "lifecycle.json");
      const lifecycle = json(lifecyclePath);
      const action = lifecycle.action as Record<string, unknown>;
      action[field] = value;
      writeFileSync(lifecyclePath, `${JSON.stringify(lifecycle, null, 2)}\n`);
      const before = directorySnapshot(boundary.bundleDirectory);
      const result = await finishAction({
        bundleDirectory: boundary.bundleDirectory,
        id: "pay-planning",
        status: "closed",
        runtimeAttestation: SOURCE_RUNTIME,
      }).then(() => undefined, (error: unknown) => error);
      expect(errorText(result)).toContain(`action pay-planning lifecycle projection differs at ${field}`);
      expect(directorySnapshot(boundary.bundleDirectory)).toEqual(before);
    }, 120_000);
  }

  it("evidence commit: failed staging creation removes an empty parent it created", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    const createStaging = evidence.createStaging.bind(evidence);
    const mkdir = evidence.mkdir.bind(evidence);
    evidence.createStaging = (actionRoot) => {
      evidence.mkdir = (path) => {
        mkdir(path);
        if (path === dirname(actionRoot)) throw new Error("injected staging creation failure");
      };
      return createStaging(actionRoot);
    };
    await expect(beginAction(beginInput(boundary, actionPort(evidence)))).rejects.toThrow("injected staging creation failure");
    expect(existsSync(join(boundary.bundleDirectory, "action-evidence"))).toBe(false);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: cleanup leaves a non-empty parent without reporting staging residue", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    let foreign = "";
    const port = stagedFailurePort(evidence, "injected non-empty parent", () => {
      foreign = join(boundary.bundleDirectory, "action-evidence", "foreign-parent.txt");
      writeFileSync(foreign, "foreign parent occupant\n");
    });
    const result = await beginError(boundary, port);
    expect(errorText(result)).toBe("Error: injected non-empty parent");
    expect(readFileSync(foreign, "utf8")).toBe("foreign parent occupant\n");
    expect(existsSync(evidence.stagingDirectory ?? "")).toBe(false);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  for (const [name, relativePath] of [
    ["lifecycle", "lifecycle.json"],
    ["domain observation", "coordination/domain-observation.json"],
    ["lane bootstrap", "coordination/lane-bootstrap.json"],
  ] as const) {
    it(`evidence commit: changed staged ${name} is not published`, async () => {
      const boundary = await copiedBoundary();
      const before = canonicalBytes(boundary.bundleDirectory);
      const evidence = createEvidenceWritePort();
      let changed = "";
      let changedBytes = "";
      const port = actionPort(evidence, (step) => {
        if (step !== "S29") return;
        changed = join(evidence.stagingDirectory ?? "", relativePath);
        changedBytes = `${readFileSync(changed, "utf8")}\n`;
        writeFileSync(changed, changedBytes);
      });
      const result = await beginError(boundary, port);
      expect(errorText(result)).toContain("digest differs");
      expect(errorText(result)).toContain(changed);
      expect(readFileSync(changed, "utf8")).toBe(changedBytes);
      expect(existsSync(join(boundary.bundleDirectory, "action-evidence", "pay-planning"))).toBe(false);
      expectCanonicalUnchanged(boundary.bundleDirectory, before);
      expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
    }, 120_000);
  }

  it("evidence commit: existing public destination is never replaced", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const foreign = plantPublicOccupant(boundary.bundleDirectory, "pay-planning", "existing occupant\n");
    await expect(beginAction(beginInput(boundary, actionPort(createEvidenceWritePort())))).rejects.toThrow();
    expect(readFileSync(foreign, "utf8")).toBe("existing occupant\n");
    expect(beginResidue(boundary.bundleDirectory, "pay-planning")).toEqual(["pay-planning"]);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
  }, 120_000);

  it("evidence commit: publication has no later fallible step", async () => {
    const boundary = await copiedBoundary();
    const before = canonicalBytes(boundary.bundleDirectory);
    const evidence = createEvidenceWritePort();
    const publish = evidence.publish.bind(evidence);
    let published = false;
    evidence.publish = (actionRoot) => {
      publish(actionRoot);
      published = true;
    };
    evidence.cleanup = () => {
      throw new Error("cleanup after publication");
    };
    evidence.releaseLock = () => {
      throw new Error("unlock after publication");
    };
    const port = actionPort(evidence, () => {
      if (published) throw new Error("fallible step after publication");
    });
    await beginAction(beginInput(boundary, port));
    expect(published).toBe(true);
    expect(lstatSync(join(boundary.bundleDirectory, "action-evidence", "pay-planning")).isSymbolicLink()).toBe(true);
    expect(existsSync(join(boundary.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(true);
    expectCanonicalUnchanged(boundary.bundleDirectory, before);
  }, 120_000);

  it("evidence commit: successful begin and finish resolve every evidence reference", async () => {
    const { evidence, repo } = fixture("evidence-commit-success");
    const prepared = await prepareCloseout({
      repo,
      evidenceHome: evidence,
      runId: "boundary",
      requestRef: "request-1",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T13:00:00.000Z"),
    });
    const key = debtKey(prepared.bundleDirectory);
    const before = canonicalBytes(prepared.bundleDirectory);

    await beginAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning",
      debtKey: key,
      kind: "local_edit",
      target: "planning/done/TASK.md",
      purpose: "reconcile the lifecycle projection",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T13:05:00.000Z"),
    });

    expectCanonicalUnchanged(prepared.bundleDirectory, before);
    const actionRoot = join(prepared.bundleDirectory, "action-evidence", "pay-planning");
    expect(lstatSync(actionRoot).isSymbolicLink()).toBe(true);
    const link = readlinkSync(actionRoot);
    expect(isAbsolute(link)).toBe(false);
    const backing = resolve(dirname(actionRoot), link);
    expect(relative(prepared.bundleDirectory, backing).startsWith("..")).toBe(false);
    expect(json(join(prepared.bundleDirectory, "action-manifest.json")).actions).toEqual([]);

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
    await finishAction({
      bundleDirectory: prepared.bundleDirectory,
      id: "pay-planning",
      status: "closed",
      runtimeAttestation: SOURCE_RUNTIME,
      now: () => new Date("2026-08-26T13:10:00.000Z"),
    });

    const checked: string[] = [];
    const visit = (value: unknown): void => {
      if (Array.isArray(value)) {
        for (const child of value) visit(child);
        return;
      }
      if (!value || typeof value !== "object") return;
      const record = value as Record<string, unknown>;
      if (typeof record.path === "string" && record.path.startsWith("action-evidence/")
        && typeof record.sha256 === "string" && /^[0-9a-f]{64}$/u.test(record.sha256)) {
        const bytes = readFileSync(join(prepared.bundleDirectory, record.path));
        expect(createHash("sha256").update(bytes).digest("hex")).toBe(record.sha256);
        checked.push(record.path);
      }
      for (const child of Object.values(record)) visit(child);
    };
    for (const name of [...CANONICAL_OUTPUTS, "regression-delta.json", "action-evidence/pay-planning/lifecycle.json"]) {
      visit(json(join(prepared.bundleDirectory, name)));
    }
    expect(checked.length).toBeGreaterThan(0);
    expect(existsSync(join(prepared.bundleDirectory, ".mister-clean-action.lock.json"))).toBe(false);
    await expect(validateBundleFile(prepared.bundlePath, {
      repoPath: repo,
      verifyLive: true,
      runtimeAttestation: SOURCE_RUNTIME,
    })).resolves.toEqual({ errors: [], ok: true });
  }, 35_000);
});
