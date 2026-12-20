#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  bindRuntimeAttestation,
  isSourceDevelopmentEntrypoint,
  verifyReleaseAttestation,
} from "./attestation.js";
import { PlanningAuditTimeout, nodeCloseoutEngine } from "./closeout/engine.js";
import { DEFAULT_PLANNING_DEADLINE_MS } from "./closeout/planning.js";
import { loadDenylist, scanTrackedPublicSafetySync } from "./closeout/inspection.js";
import { inspectRepositoryObject } from "./closeout/repository-inspection.js";
import { auditLanguagePolicy, LanguagePolicyInvalidError } from "./closeout/language-policy.js";
import { packageRoot, PlanningConfigInvalidError, trackedShippablePaths } from "./closeout/repository.js";
import {
  executionContentionJson,
  ExecutionResourceBusyError,
} from "./closeout/execution-lease.js";
import {
  discoverSemanticProbeCandidates,
  semanticCandidateSetSha256,
  semanticWorkingTreeSha256,
} from "./closeout/semantic.js";
import {
  createSemanticPlanV2,
  verifyDirectSemanticCandidateV2,
  verifyRuntimeSemanticCandidateV2,
  type RuntimeSemanticCaseV2,
  type SemanticAttestationV2,
  type SemanticObservationsV2,
  type SemanticPlanV2,
} from "./closeout/semantic-v2.js";
import { TRUST_POLICY_PIN_FLAG, trustPolicyPins, validateReceiptVerdict } from "./closeout/trust-root.js";
import type { FileRuntimeAttestationBinding } from "./runtime-binding.js";
import { sha256Bytes } from "./canonical-digest.js";
import { canonicalJson } from "./canonical-json.js";
import {
  CustomerTestInputError,
  discoverManifests,
  isRelativePath,
  problemLines,
  reportLines,
  runCustomerTests,
  validateManifestFile,
  type CustomerTestResult,
  type CustomerTestValidation,
} from "./customer-test.js";
import {
  canaryEventLines,
  decideCanary,
  describeRouteKey,
  parseCanaryPolicy,
  readCanaryAtlas,
  readCanaryEvidence,
  readCanaryLedger,
  type CanaryProblem,
} from "./drift-canary.js";
import { validateDecisionEvidenceFile } from "./decision-evidence.js";
import { validateEvalRowFile } from "./eval-row.js";
import type { ValidatedBundleBinding } from "./closeout/bundle-runtime.js";
import type { MisterCleanRunLifecycle } from "./mister-clean-lifecycle.js";
import { journalFromEnvironment, type MisterCleanInvocationJournal } from "./mister-clean-invocation-journal.js";
import {
  captureFileCensus,
  compareFileCensuses,
  validateFileCensus,
  type FileCensus,
} from "./census.js";
import { receiptFindingsFromAudit, type ReceiptFamily } from "./closeout/finding-anchors.js";
import { AUDIT_KINDS, CLOSEOUT_BUNDLE_FILES, phaseByAuditKind } from "./closeout/phase-registry.js";
import type { RepositoryObject } from "./closeout/repository-object.js";
import {
  assembleRunReceipt,
  captureReceiptSubject,
  runSecondPass,
  SECOND_PASS_CLASSES,
} from "./closeout/second-pass.js";
import {
  agentFromEnvironment,
  LocalRunReceiptStore,
  receiptRootFromEnvironment,
  type ReceiptAgent,
  type ReceiptMode,
  type ReceiptValidation,
  type ReceiptVerdict,
} from "./run-receipt.js";
import { checkToolchainPin, runningBunVersion } from "./toolchain-pin.js";

export interface CliIO {
  readonly stdout: (line: string) => void;
  readonly stderr: (line: string) => void;
}

class UsageError extends Error {}

function defaultIO(): CliIO {
  return {
    stdout: (line) => process.stdout.write(`${line}\n`),
    stderr: (line) => process.stderr.write(`${line}\n`),
  };
}

function removeFlag(args: string[], flag: string): boolean {
  const index = args.indexOf(flag);
  if (index < 0) return false;
  args.splice(index, 1);
  return true;
}

function removeOption(args: string[], option: string, required = false): string | undefined {
  const index = args.indexOf(option);
  if (index < 0) {
    if (required) throw new UsageError(`${option} is required`);
    return undefined;
  }
  const value = args[index + 1];
  if (value === undefined || value.startsWith("--")) throw new UsageError(`${option} requires a value`);
  args.splice(index, 2);
  return value;
}

function removeRepeatedOption(args: string[], option: string): string[] {
  const values: string[] = [];
  while (args.includes(option)) values.push(removeOption(args, option, true) as string);
  return values;
}

function assertNoArgs(args: readonly string[]): void {
  if (args.length) throw new UsageError(`unexpected argument(s): ${args.join(" ")}`);
}

function inside(root: string, candidate: string): boolean {
  const rootPath = resolve(root);
  const candidatePath = resolve(candidate);
  const relation = relative(
    existsSync(rootPath) ? realpathSync(rootPath) : rootPath,
    existsSync(candidatePath) ? realpathSync(candidatePath) : candidatePath,
  );
  return relation === "" || (!relation.startsWith(`..${sep}`) && relation !== ".." && !relation.startsWith("/"));
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined;
}

async function runSemantic(args: string[], io: CliIO): Promise<number> {
  const subcommand = args.shift();
  if (subcommand !== "plan" && subcommand !== "verify") {
    throw new UsageError("semantic requires plan or verify");
  }
  const repository = args[0]?.startsWith("--") === false ? (args.shift() as string) : process.cwd();
  if (subcommand === "plan") {
    const proposalsPath = removeOption(args, "--case-proposals", true) as string;
    const runId = removeOption(args, "--run-id", true) as string;
    const challengeNonce = removeOption(args, "--nonce", true) as string;
    const outputPath = resolve(removeOption(args, "--output", true) as string);
    const json = removeFlag(args, "--json");
    assertNoArgs(args);
    if (inside(repository, outputPath)) throw new UsageError("semantic v2 plan output must be outside the audited repository");
    if (existsSync(outputPath)) throw new UsageError("semantic v2 plan output already exists");
    const proposal = record(readJson(proposalsPath));
    const rawCases = record(proposal?.cases);
    if (proposal?.record_type !== "mister-clean.semantic-case-proposals"
      || proposal.schema_version !== "1.0" || !rawCases) {
      throw new UsageError("--case-proposals must be a mister-clean.semantic-case-proposals schema 1.0 record");
    }
    const runtimeCases: Record<string, RuntimeSemanticCaseV2[]> = {};
    for (const [candidateId, value] of Object.entries(rawCases)) {
      if (!Array.isArray(value)) throw new UsageError(`case proposals for ${candidateId} must be an array`);
      runtimeCases[candidateId] = value as RuntimeSemanticCaseV2[];
    }
    const candidates = discoverSemanticProbeCandidates(repository);
    const plan = createSemanticPlanV2({
      candidateSetSha256: semanticCandidateSetSha256(candidates),
      candidates,
      challengeNonce,
      observedAt: new Date().toISOString(),
      repository,
      repositoryObjectSha256: semanticWorkingTreeSha256(repository),
      runId,
      runtimeCases,
    });
    writeFileSync(outputPath, `${canonicalJson(plan)}\n`, { flag: "wx" });
    if (json) io.stdout(JSON.stringify(plan, null, 2));
    else io.stdout(`semantic-plan: WROTE candidates=${plan.candidates.length} sha256=${plan.plan_sha256} path=${outputPath}`);
    return 0;
  }

  const planPath = removeOption(args, "--plan", true) as string;
  const candidateId = removeOption(args, "--candidate", true) as string;
  const json = removeFlag(args, "--json");
  const plan = readJson(planPath) as SemanticPlanV2;
  const candidate = Array.isArray(plan?.candidates)
    ? plan.candidates.find((item) => item.candidate_id === candidateId)
    : undefined;
  if (!candidate) throw new UsageError("--candidate must identify exactly one candidate in --plan");
  if (candidate.resolution_mode === "direct_check") {
    assertNoArgs(args);
    const result = verifyDirectSemanticCandidateV2({ candidateId, plan, repository });
    if (json) io.stdout(JSON.stringify(result, null, 2));
    else io.stdout(`semantic-v2: ${result.verdict.toLocaleUpperCase("und")} candidate=${candidateId} errors=${result.errors.length}`);
    return result.verdict === "deterministically_satisfied" ? 0 : 1;
  }
  const observationsPath = removeOption(args, "--observations", true) as string;
  const attestationPath = removeOption(args, "--attestation", true) as string;
  const trustPolicyPath = removeOption(args, "--trust-policy", true) as string;
  const evidenceRoot = removeOption(args, "--evidence-root", true) as string;
  assertNoArgs(args);
  const result = verifyRuntimeSemanticCandidateV2({
    attestation: readJson(attestationPath) as SemanticAttestationV2,
    evidenceRoot,
    observations: readJson(observationsPath) as SemanticObservationsV2,
    plan,
    repository,
    trustPolicyPath,
  });
  if (json) io.stdout(JSON.stringify(result, null, 2));
  else io.stdout(`semantic-v2: ${result.verdict.toLocaleUpperCase("und")} candidate=${candidateId} errors=${result.errors.length}`);
  return result.verdict === "attested_satisfied" ? 0 : 1;
}

/** What a receipt-writing caller learns from one audit or prepare run. */
interface AuditResultSink {
  (input: { readonly root: string; readonly family: ReceiptFamily; readonly result: unknown }): void;
}
interface PreparedSink {
  (input: { readonly repo: string; readonly bundleDirectory: string; readonly mode: "CLOSE" | "GUARD" }): void;
}

async function runPrepare(
  args: string[],
  io: CliIO,
  runtimeAttestation: FileRuntimeAttestationBinding,
  onPrepared?: PreparedSink,
): Promise<number> {
  const repo = removeOption(args, "--repo", true) as string;
  const evidenceHome = removeOption(args, "--evidence-home", true) as string;
  const runId = removeOption(args, "--run-id", true) as string;
  const requestRef = removeOption(args, "--request-ref", true) as string;
  const requestSource = removeOption(args, "--request-source");
  const requestText = removeOption(args, "--request-text");
  const rawMode = removeOption(args, "--mode")?.toLocaleUpperCase("und");
  if (rawMode !== undefined && rawMode !== "CLOSE" && rawMode !== "GUARD") {
    throw new UsageError("--mode requires CLOSE or GUARD");
  }
  const semanticManifestPath = removeOption(args, "--semantic-manifest");
  const semanticEvidencePackagePath = removeOption(args, "--semantic-evidence-package");
  const semanticTrustPolicyPath = removeOption(args, "--semantic-trust-policy");
  const publicSafetyDenylistPath = removeOption(args, "--public-safety-denylist");
  // Backward-compatible no-op: tracked shippable content is always assessed.
  removeFlag(args, "--public-safety");
  const executeSemanticProbes = removeFlag(args, "--execute-semantic-probes");
  const criteria = removeRepeatedOption(args, "--criterion");
  assertNoArgs(args);
  if (requestSource !== undefined && requestText !== undefined) {
    throw new UsageError("--request-source and --request-text are mutually exclusive");
  }
  if (executeSemanticProbes && semanticManifestPath === undefined) {
    throw new UsageError("--execute-semantic-probes requires --semantic-manifest");
  }
  if (semanticEvidencePackagePath !== undefined && (semanticManifestPath !== undefined || executeSemanticProbes)) {
    throw new UsageError("--semantic-evidence-package is mutually exclusive with legacy --semantic-manifest execution");
  }
  if ((semanticEvidencePackagePath === undefined) !== (semanticTrustPolicyPath === undefined)) {
    throw new UsageError("semantic v2 prepare requires both --semantic-evidence-package and --semantic-trust-policy");
  }
  const prepared = await nodeCloseoutEngine.prepare({
    repo,
    evidenceHome,
    runId,
    requestRef,
    mode: (rawMode ?? "CLOSE") as "CLOSE" | "GUARD",
    ...(requestSource === undefined ? {} : { requestSource }),
    ...(requestText === undefined ? {} : { requestText }),
    ...(semanticManifestPath === undefined ? {} : { semanticManifestPath }),
    ...(semanticEvidencePackagePath === undefined ? {} : { semanticEvidencePackagePath }),
    ...(semanticTrustPolicyPath === undefined ? {} : { semanticTrustPolicyPath }),
    ...(publicSafetyDenylistPath === undefined ? {} : { publicSafetyDenylistPath }),
    executeSemanticProbes,
    criteria,
    runtimeAttestation,
  });
  io.stdout(prepared.bundleDirectory);
  onPrepared?.({ repo, bundleDirectory: prepared.bundleDirectory, mode: (rawMode ?? "CLOSE") as "CLOSE" | "GUARD" });
  return 0;
}

function actionUsage(io: CliIO, subcommand?: "begin" | "finish"): void {
  if (subcommand !== "finish") {
    io.stderr("usage: mister-clean action begin <bundle-dir> --id <id> --debt-key <sha256> --kind <kind> --target <path-or-resource> --purpose <text>");
  }
  if (subcommand !== "begin") {
    io.stderr(`${subcommand === undefined ? "       " : "usage: "}mister-clean action finish <bundle-dir> --id <id> --status <closed|interrupted>`);
  }
}

async function runAction(
  args: string[],
  io: CliIO,
  runtimeAttestation: FileRuntimeAttestationBinding,
): Promise<number> {
  const subcommand = args.shift();
  if (subcommand === "--help" || subcommand === "help" || subcommand === undefined) {
    actionUsage(io);
    return subcommand === undefined ? 2 : 0;
  }
  if (subcommand !== "begin" && subcommand !== "finish") {
    actionUsage(io);
    throw new UsageError("action requires begin or finish");
  }
  if (args[0] === "--help") {
    actionUsage(io, subcommand);
    return 0;
  }
  const bundleDirectory = args.shift();
  if (!bundleDirectory) throw new UsageError(`action ${subcommand} requires a bundle directory`);
  const id = removeOption(args, "--id", true) as string;
  if (subcommand === "begin") {
    const debtKey = removeOption(args, "--debt-key", true) as string;
    const kind = removeOption(args, "--kind", true) as string;
    const target = removeOption(args, "--target", true) as string;
    const purpose = removeOption(args, "--purpose", true) as string;
    assertNoArgs(args);
    const result = await nodeCloseoutEngine.beginAction({
      bundleDirectory,
      id,
      debtKey,
      kind,
      target,
      purpose,
      runtimeAttestation,
    });
    io.stdout(`OPEN action=${result.actionId} object=${result.repositoryObject.sha256} bundle=${result.bundlePath}`);
    return 0;
  }
  const status = removeOption(args, "--status", true);
  if (status !== "closed" && status !== "interrupted") {
    throw new UsageError("--status requires closed or interrupted");
  }
  assertNoArgs(args);
  const result = await nodeCloseoutEngine.finishAction({
    bundleDirectory,
    id,
    status,
    runtimeAttestation,
  });
  io.stdout(`${status.toLocaleUpperCase("und")} action=${result.actionId} object=${result.repositoryObject.sha256} bundle=${result.bundlePath}`);
  return 0;
}

/** What a receipt-writing caller learns from one `validate bundle` run. */
interface ValidatedBundle {
  readonly root: string;
  readonly verdict: "CLEAN" | "NOT_CLEAN";
  readonly validation: ReceiptValidation;
}

interface RecordFileReport {
  readonly valid: boolean;
  readonly closed: string;
  readonly lines: number;
  readonly problems: ReadonlyArray<{ readonly line: number | null; readonly path: string; readonly code: string; readonly detail: string }>;
}

function runValidateRecordFile<Report extends RecordFileReport>(
  kind: string,
  validate: (bytes: Uint8Array, sidecar: string | null, options: { readonly allowUnclosed: boolean }) => Report,
  summarize: (report: Report) => string,
  path: string,
  args: string[],
  io: CliIO,
): number {
  const sidecarOption = removeOption(args, "--sidecar");
  const noSidecar = removeFlag(args, "--no-sidecar");
  const json = removeFlag(args, "--json");
  assertNoArgs(args);
  if (noSidecar && sidecarOption !== undefined) throw new UsageError("--sidecar and --no-sidecar cannot be combined");
  let bytes: Uint8Array;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    io.stderr(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  const sidecarPath = sidecarOption ?? join(dirname(path), `${basename(path, extname(path))}.sha256`);
  const sidecar = noSidecar || !existsSync(sidecarPath) ? null : readFileSync(sidecarPath, "utf8");
  const report = validate(bytes, sidecar, { allowUnclosed: noSidecar });
  if (json) {
    io.stdout(JSON.stringify(report, null, 2));
    return report.valid ? 0 : 1;
  }
  if (!report.valid) {
    for (const problem of report.problems) {
      io.stderr(`ERROR: ${problem.line === null ? "file" : `line ${problem.line}`} ${problem.path} ${problem.code}: ${problem.detail}`);
    }
    io.stderr(`FAIL errors=${report.problems.length}`);
    return 1;
  }
  io.stdout(`PASS kind=${kind} path=${path} closed=${report.closed} lines=${report.lines} ${summarize(report)}`);
  return 0;
}

function runValidateEvalRows(path: string, args: string[], io: CliIO): number {
  return runValidateRecordFile("eval-rows", validateEvalRowFile, (report) => `results=${report.summary.results} not_started=${report.summary.not_started}`, path, args, io);
}

function runValidateDecisionEvidence(path: string, args: string[], io: CliIO): number {
  return runValidateRecordFile(
    "decision-evidence",
    validateDecisionEvidenceFile,
    (report) => `decisions=${report.summary.decisions} aggregates=${report.summary.aggregates}`,
    path,
    args,
    io,
  );
}

const CUSTOMER_TEST_FOCUS = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;

function runCustomerTestValidate(args: string[], io: CliIO): number {
  const json = removeFlag(args, "--json");
  const option = args.find((entry) => entry.startsWith("--"));
  if (option !== undefined) throw new UsageError(`unexpected argument(s): ${option}`);
  if (args.length === 0) throw new UsageError("customer-test validate requires at least one manifest path");
  let unreadable = false;
  let invalid = false;
  for (const path of args) {
    let validation: CustomerTestValidation;
    try {
      validation = validateManifestFile(path, resolve(dirname(resolve(path)), "..", ".."));
    } catch (error) {
      if (!(error instanceof CustomerTestInputError)) throw error;
      io.stderr(`ERROR: ${error.message}`);
      unreadable = true;
      continue;
    }
    if (!validation.valid) invalid = true;
    if (json) {
      io.stdout(canonicalJson({ manifest: path, problems: validation.problems, valid: validation.valid }));
    } else if (validation.valid) {
      io.stdout(`PASS kind=customer-test path=${path}`);
    } else {
      for (const line of problemLines(path, validation.problems)) io.stderr(`ERROR: ${line}`);
      io.stderr(`FAIL errors=${validation.problems.length}`);
    }
  }
  return unreadable ? 2 : invalid ? 1 : 0;
}

function customerTestHumanLine(result: CustomerTestResult): string {
  if (result.pass) return `PASS ${result.id}`;
  if (result.refusal !== null) return `REFUSED ${result.id} ${result.refusal}`;
  const red = result.mutants.filter((entry) => entry.red).length;
  return `FAIL ${result.id} pinned=${result.pass_pinned} current=${result.pass_current} neutral_control=${result.neutral_control_pass} mutants_red=${red}/${result.mutants.length}`;
}

async function runCustomerTestRun(args: string[], io: CliIO): Promise<number> {
  const consumer = removeOption(args, "--consumer", true) as string;
  const upstream = removeOption(args, "--upstream", true) as string;
  const focus = removeOption(args, "--focus");
  const manifest = removeOption(args, "--manifest");
  const currentPath = removeOption(args, "--current-path");
  const out = removeOption(args, "--out", true) as string;
  const json = removeFlag(args, "--json");
  assertNoArgs(args);
  if ((focus === undefined) === (manifest === undefined)) throw new UsageError("customer-test run requires exactly one of --focus or --manifest");
  if (focus !== undefined && !CUSTOMER_TEST_FOCUS.test(focus)) throw new UsageError("--focus must be a directory name under customer-tests/");
  if (currentPath !== undefined && !isRelativePath(currentPath)) throw new UsageError("--current-path must be a repository-relative path with no .. segment");
  try {
    const outPath = resolve(out);
    if (!existsSync(dirname(outPath))) throw new CustomerTestInputError(`${outPath}: the output directory does not exist`);
    const manifestPaths = focus !== undefined ? discoverManifests(resolve(consumer), focus) : [resolve(manifest as string)];
    const report = await runCustomerTests({
      consumer,
      upstream,
      manifestPaths,
      currentPath: currentPath ?? null,
      environment: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" },
      onDiagnostic: (id, label, tail) => io.stderr(`${id} ${label}: ${tail.trim()}`),
    });
    const lines = reportLines(report);
    writeFileSync(outPath, `${lines.join("\n")}\n`);
    if (json) {
      for (const line of lines) io.stdout(line);
    } else {
      for (const result of report.results) io.stdout(customerTestHumanLine(result));
      const { tests, passed, failed, refused } = report.summary;
      io.stdout(`customer-test: tests=${tests} passed=${passed} failed=${failed} refused=${refused} out=${out}`);
    }
    return report.summary.passed === report.summary.tests ? 0 : 1;
  } catch (error) {
    if (!(error instanceof CustomerTestInputError)) throw error;
    for (const line of error.message.split("\n")) io.stderr(`ERROR: ${line}`);
    return 2;
  }
}

const CUSTOMER_TEST_USAGE = [
  "usage: mister-clean customer-test validate <manifest>... [--json]",
  "       mister-clean customer-test run --consumer <checkout> --upstream <checkout> (--focus <name> | --manifest <path>) [--current-path <path>] --out <jsonl> [--json]",
];

async function runCustomerTest(args: string[], io: CliIO): Promise<number> {
  try {
    const subcommand = args.shift();
    if (subcommand === "validate") return runCustomerTestValidate(args, io);
    if (subcommand === "run") return await runCustomerTestRun(args, io);
    throw new UsageError("customer-test requires validate or run");
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    io.stderr(`ERROR: ${error.message}`);
    for (const line of CUSTOMER_TEST_USAGE) io.stderr(line);
    return 2;
  }
}

async function runValidate(
  args: string[],
  io: CliIO,
  runtimeAttestation: FileRuntimeAttestationBinding,
  onValidated?: (entry: ValidatedBundle) => void,
): Promise<number> {
  const kind = args.shift();
  const path = args.shift();
  if (!kind || !new Set(["report", "manifest", "bundle", "eval-rows", "decision-evidence"]).has(kind)) {
    throw new UsageError("validate requires report, manifest, bundle, eval-rows, or decision-evidence");
  }
  if (!path) throw new UsageError(`validate ${kind} requires a path`);
  if (kind === "eval-rows") return runValidateEvalRows(path, args, io);
  if (kind === "decision-evidence") return runValidateDecisionEvidence(path, args, io);
  const template = removeFlag(args, "--template");
  const structural = removeFlag(args, "--structural");
  const repo = removeOption(args, "--repo");
  const acceptedEvaluatorPath = removeOption(args, "--accepted-evaluator");
  const guardAuthorityPath = removeOption(args, "--guard-authority");
  const pinFlags = removeRepeatedOption(args, TRUST_POLICY_PIN_FLAG);
  assertNoArgs(args);
  if (kind !== "bundle" && (structural || repo !== undefined || acceptedEvaluatorPath !== undefined)) {
    throw new UsageError("--structural, --repo, and --accepted-evaluator are only valid for bundle validation");
  }
  if (kind !== "bundle" && guardAuthorityPath !== undefined) {
    throw new UsageError("--guard-authority is only valid for bundle validation");
  }
  if (kind !== "bundle" && pinFlags.length > 0) {
    throw new UsageError(`${TRUST_POLICY_PIN_FLAG} is only valid for bundle validation`);
  }
  let pins: string[] = [];
  try {
    if (kind === "bundle") pins = trustPolicyPins(pinFlags, process.env);
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  if (acceptedEvaluatorPath !== undefined && !isAbsolute(acceptedEvaluatorPath)) {
    throw new UsageError("--accepted-evaluator requires an absolute path");
  }
  if (structural && acceptedEvaluatorPath !== undefined) {
    throw new UsageError("--accepted-evaluator is only valid for live bundle validation");
  }
  if (guardAuthorityPath !== undefined && !isAbsolute(guardAuthorityPath)) {
    throw new UsageError("--guard-authority requires an absolute path");
  }
  if (structural && guardAuthorityPath !== undefined) {
    throw new UsageError("--guard-authority is only valid for live bundle validation");
  }
  if (template && !inside(join(packageRoot(import.meta.url), "assets"), path)) {
    io.stderr("ERROR: --template is only valid for the skill's bundled assets/ templates; a real record must validate without placeholders");
    return 2;
  }

  if (kind === "bundle") {
    let bound: ValidatedBundleBinding | undefined;
    const result = await nodeCloseoutEngine.validateBundle(path, {
      allowPlaceholders: template,
      verifyLive: !structural,
      runtimeAttestation,
      ...(repo === undefined ? {} : { repoPath: repo }),
      ...(acceptedEvaluatorPath === undefined ? {} : { acceptedEvaluatorPath }),
      ...(guardAuthorityPath === undefined ? {} : { guardAuthorityPath }),
      trustPolicyPins: pins,
      onValidated: (binding) => { bound = binding; },
    });
    if (result.failureKind === "load") {
      result.errors.forEach((error) => io.stderr(`ERROR: ${error}`));
      return 2;
    }
    // The VALIDATE receipt is the only machine record of CLEAN.
    if (!template && bound !== undefined) {
      onValidated?.({
        root: repo ?? dirname(resolve(path)),
        verdict: validateReceiptVerdict({ ok: result.ok, live: !structural, reportVerdict: bound.report_verdict }),
        validation: {
          bundle_sha256: bound.bundle_sha256,
          subject_commit: bound.subject_commit,
          trust_policy_pins: pins,
          trust_policy_pins_used: [...(result.trustPolicyPinsUsed ?? [])],
          live: !structural,
        },
      });
    }
    if (!result.ok) {
      result.errors.forEach((error) => io.stderr(`ERROR: ${error}`));
      io.stderr(`FAIL errors=${result.errors.length}`);
      return 1;
    }
    io.stdout(`PASS kind=bundle path=${path} live=${!structural}`);
    return 0;
  }

  let data: unknown;
  try {
    data = readJson(path);
  } catch (error) {
    if (error instanceof ExecutionResourceBusyError) io.stderr(executionContentionJson(error));
    io.stderr(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  const errors = nodeCloseoutEngine.validateRecord(kind === "report" ? "report" : "manifest", data, template);
  if (errors.length) {
    errors.forEach((error) => io.stderr(`ERROR: ${error}`));
    io.stderr(`FAIL errors=${errors.length}`);
    return 1;
  }
  io.stdout(`PASS kind=${kind} path=${path}`);
  return 0;
}

async function runDetect(args: string[], io: CliIO): Promise<number> {
  if (args.shift() !== "stack") throw new UsageError("detect requires stack");
  const root = args.shift();
  if (!root) throw new UsageError("detect stack requires a repository path");
  const listOnly = removeFlag(args, "--list");
  const json = removeFlag(args, "--json");
  assertNoArgs(args);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    io.stderr(`ERROR: not a directory: ${resolve(root)}`);
    return 2;
  }
  const result = await nodeCloseoutEngine.detectStack(root);
  if (json) {
    io.stdout(JSON.stringify({ resolved_root: resolve(root), ...result }, null, 2));
    return result.exitCode;
  }
  if (result.status === "unknown") {
    io.stdout("NO KNOWN ECOSYSTEM DETECTED -- inspect manually; adapter checks may not be silently skipped");
    return result.exitCode;
  }
  io.stdout(`detected: ${result.ecosystems.join(" ")}`);
  if (listOnly) return 0;
  const reference = join(packageRoot(import.meta.url), "references", "stack-adapters.md");
  if (!existsSync(reference)) return 0;
  const text = readFileSync(reference, "utf8");
  for (const ecosystem of result.ecosystems) {
    const header = `## ${ecosystem}`;
    const start = text.indexOf(header);
    if (start < 0) continue;
    const next = text.indexOf("\n## ", start + header.length);
    io.stdout(`\n${text.slice(start, next < 0 ? undefined : next).trimEnd()}`);
  }
  return 0;
}

/** The audit kinds as the usage texts name them: in alphabetical order. */
const AUDIT_KIND_NAMES: readonly string[] = [...AUDIT_KINDS].sort();

async function runAudit(args: string[], io: CliIO, onResult?: AuditResultSink): Promise<number> {
  const kind = args.shift();
  const phase = kind === undefined ? undefined : phaseByAuditKind(kind);
  if (phase === undefined) {
    throw new UsageError(`audit requires ${AUDIT_KIND_NAMES.slice(0, -1).join(", ")}, or ${AUDIT_KIND_NAMES.at(-1)}`);
  }
  // The kind picks the option grammar and the output below; the family it reports comes from the registry.
  const auditKind = phase.auditKind;
  const root = args[0]?.startsWith("--") === false ? (args.shift() as string) : process.cwd();
  if (auditKind === "planning") {
    const json = removeFlag(args, "--json");
    const deadlineOption = removeOption(args, "--deadline-ms");
    assertNoArgs(args);
    const deadlineMs = deadlineOption === undefined ? DEFAULT_PLANNING_DEADLINE_MS : Number(deadlineOption);
    if (!Number.isSafeInteger(deadlineMs) || deadlineMs <= 0) {
      throw new UsageError("--deadline-ms requires a positive integer number of milliseconds");
    }
    let result;
    try {
      result = await nodeCloseoutEngine.auditPlanning(root, { deadline_ms: deadlineMs });
    } catch (error) {
      // A deadline hit is a typed partial: never empty output, never the silence
      // the adopter saw on a very large workspace.
      if (error instanceof PlanningConfigInvalidError) {
        // A typed refusal, never a silent fall back to the heuristic.
        const refusal = { code: error.code, path: error.path, reason: error.reason };
        if (json) io.stdout(JSON.stringify(refusal, null, 2));
        io.stderr(`ERROR: ${error.message}`);
        return 2;
      }
      if (!(error instanceof PlanningAuditTimeout)) throw error;
      if (json) io.stdout(JSON.stringify(error.partial, null, 2));
      else {
        io.stdout(`planning: TIMEOUT deadline_ms=${error.partial.deadline_ms} elapsed_ms=${error.partial.elapsed_ms} artifacts=${error.partial.covered.artifacts.length} pending=${error.partial.pending_count}`);
        for (const path of error.partial.covered.artifacts) io.stdout(`covered\t${path}`);
      }
      return 1;
    }
    if (json) io.stdout(JSON.stringify(result, null, 2));
    else {
      for (const finding of result.findings) {
        io.stdout(`${finding.code}\t${finding.path}\t${finding.subject}\t${finding.detail}`);
      }
      io.stdout(`planning: ${result.status.toLocaleUpperCase("und")} artifacts=${result.artifactCount} structured=${result.structuredArtifactCount} findings=${result.findings.length}`);
    }
    onResult?.({ root, family: phase.id, result });
    return result.exitCode;
  }
  if (auditKind === "semantic") {
    const json = removeFlag(args, "--json");
    const execute = removeFlag(args, "--execute");
    const manifestPath = removeOption(args, "--manifest");
    const evidencePackagePath = removeOption(args, "--evidence-package");
    const trustPolicyPath = removeOption(args, "--trust-policy");
    assertNoArgs(args);
    if (execute && manifestPath === undefined) throw new UsageError("audit semantic --execute requires --manifest");
    if (evidencePackagePath !== undefined && (manifestPath !== undefined || execute)) {
      throw new UsageError("audit semantic --evidence-package is mutually exclusive with --manifest and --execute");
    }
    if ((evidencePackagePath === undefined) !== (trustPolicyPath === undefined)) {
      throw new UsageError("audit semantic v2 requires both --evidence-package and --trust-policy");
    }
    const result = await nodeCloseoutEngine.auditSemantic(root, {
      execute,
      ...(evidencePackagePath === undefined ? {} : { evidencePackagePath }),
      ...(manifestPath === undefined ? {} : { manifestPath }),
      ...(trustPolicyPath === undefined ? {} : { trustPolicyPath }),
    });
    if (json) io.stdout(JSON.stringify(result, null, 2));
    else {
      for (const finding of result.findings) {
        io.stdout(`${finding.code}\t${finding.candidate_id}\t${finding.detail}`);
      }
      io.stdout(`semantic: ${result.status.toLocaleUpperCase("und")} candidates=${result.candidate_probe_count} executed=${result.executed_probe_count} findings=${result.findings.length}`);
    }
    onResult?.({ root, family: phase.id, result });
    return result.exitCode;
  }
  if (auditKind === "github-actions") {
    const json = removeFlag(args, "--json");
    assertNoArgs(args);
    const result = await nodeCloseoutEngine.auditGitHubActions(root);
    if (json) io.stdout(JSON.stringify(result, null, 2));
    else {
      for (const finding of result.findings) {
        io.stdout(`${finding.severity}\t${finding.rule}\t${finding.path}\t${finding.detail}`);
      }
      io.stdout(`github-actions: ${result.status.toLocaleUpperCase("und")} workflows=${result.workflow_count} sensitive=${result.sensitive_workflow_count} findings=${result.findings.length}`);
    }
    onResult?.({ root, family: phase.id, result });
    return result.exitCode;
  }
  if (auditKind === "language-policy") {
    const json = removeFlag(args, "--json");
    assertNoArgs(args);
    let result;
    try {
      result = auditLanguagePolicy(root);
    } catch (error) {
      // A malformed declared policy is a typed refusal, never a silent pass.
      if (!(error instanceof LanguagePolicyInvalidError)) throw error;
      if (json) io.stdout(JSON.stringify({ code: error.code, path: error.path, reason: error.reason }, null, 2));
      io.stderr(`ERROR: ${error.message}`);
      return 2;
    }
    if (json) io.stdout(JSON.stringify(result, null, 2));
    else {
      for (const policyFinding of result.findings) io.stdout(`${policyFinding.rule}\t${policyFinding.path}\t${policyFinding.extension}`);
      io.stdout(`language-policy: ${result.status.toLocaleUpperCase("und")} tracked=${result.tracked_path_count} generated_exempt=${result.generated_exempt.count} allowed=${result.allowed_count} findings=${result.findings.length}`);
    }
    onResult?.({ root, family: phase.id, result });
    return result.exitCode;
  }
  if (auditKind === "repository-boundaries") {
    const json = removeFlag(args, "--json");
    assertNoArgs(args);
    const result = await nodeCloseoutEngine.auditRepositoryBoundaries(root);
    if (json) io.stdout(JSON.stringify(result, null, 2));
    else {
      for (const boundaryFinding of result.findings) {
        io.stdout(`${boundaryFinding.rule}\t${boundaryFinding.path}\t${boundaryFinding.detail}`);
      }
      io.stdout(`repository-boundaries: ${result.status.toLocaleUpperCase("und")} parsers=${result.parser_surfaces.length} contracts=${result.external_contract_count} findings=${result.findings.length}`);
    }
    onResult?.({ root, family: phase.id, result });
    return result.exitCode;
  }
  // Every other kind returned above; a kind added to the registry without a branch does not compile.
  auditKind satisfies "public-safety";
  const json = removeFlag(args, "--json");
  const tracked = removeFlag(args, "--tracked");
  const denylist = removeOption(args, "--denylist-file");
  assertNoArgs(args);
  const result = tracked
    ? scanTrackedPublicSafetySync(
      root,
      trackedShippablePaths(root),
      await loadDenylist(denylist),
    )
    : await nodeCloseoutEngine.scanPublicSafety(root, denylist);
  if (json) {
    io.stdout(JSON.stringify(result, null, 2));
    onResult?.({ root, family: phase.id, result });
    return result.exitCode;
  }
  for (const finding of result.findings) io.stdout(`${finding.path}:${finding.line}: ${finding.rule}`);
  if (result.status === "fail") io.stderr(`public-safety: FAIL (${result.findings.length} finding(s))`);
  else io.stdout("public-safety: PASS");
  onResult?.({ root, family: phase.id, result });
  return result.exitCode;
}

async function runManifest(args: string[], io: CliIO): Promise<number> {
  const root = args.shift() ?? packageRoot(import.meta.url);
  const check = removeFlag(args, "--check");
  const packageSurface = removeFlag(args, "--package");
  assertNoArgs(args);
  if (packageSurface) {
    const pin = checkToolchainPin(root, runningBunVersion());
    if (!pin.ok) {
      io.stderr(`manifest: TOOLCHAIN MISMATCH (bun ${pin.actual}; repository pins ${pin.version} in .bun-version)`);
      return 2;
    }
  }
  const result = packageSurface
    ? await nodeCloseoutEngine.generatePackageManifest(root)
    : await nodeCloseoutEngine.generateManifest(root);
  const path = join(resolve(root), "MANIFEST.sha256");
  if (check) {
    if (!existsSync(path) || readFileSync(path, "utf8") !== result.content) {
      io.stderr("manifest: FAIL (MANIFEST.sha256 is stale)");
      return 1;
    }
    io.stdout(`manifest: PASS (${result.entries.length} entries)`);
    return 0;
  }
  writeFileSync(path, result.content, "utf8");
  io.stdout(`manifest: wrote ${result.entries.length} entries`);
  return 0;
}

async function runInspect(args: string[], io: CliIO): Promise<number> {
  const subcommand = args.shift();
  if (subcommand !== "repository-object") throw new UsageError("inspect requires repository-object");
  const root = args.shift();
  if (!root) throw new UsageError("inspect repository-object requires a repository path");
  const json = removeFlag(args, "--json");
  assertNoArgs(args);
  const result = inspectRepositoryObject(root);
  if (json) io.stdout(JSON.stringify(result, null, 2));
  else io.stdout(`RepositoryObject ${result.sha256} entries=${result.entry_count} head=${result.head_commit}`);
  return 0;
}

function loadFileCensus(path: string): FileCensus {
  const candidate = readJson(path) as Partial<FileCensus>;
  if (candidate.record_type !== "mister-clean.file-census" || candidate.schema_version !== "1.0"
    || !candidate.scope || !candidate.summary || !Array.isArray(candidate.entries)) {
    throw new UsageError(`${path}: not a Mister Clean file census 1.0 record`);
  }
  const census = candidate as FileCensus;
  const errors = validateFileCensus(census);
  if (errors.length) throw new UsageError(`${path}: ${errors.join("; ")}`);
  return census;
}

async function runCensus(args: string[], io: CliIO): Promise<number> {
  const subcommand = args.shift();
  if (subcommand === "capture") {
    const repository = removeOption(args, "--repo", true) as string;
    const roots = removeRepeatedOption(args, "--root");
    const exclusions = removeRepeatedOption(args, "--exclude");
    const output = removeOption(args, "--output", true) as string;
    assertNoArgs(args);
    if (!roots.length) throw new UsageError("census capture requires at least one --root");
    const census = await captureFileCensus({
      repository_root: repository,
      roots,
      exclusions,
      output_path: output,
    });
    writeFileSync(output, canonicalJson(census), { encoding: "utf8", flag: "wx" });
    io.stdout(`CENSUS file_count=${census.summary.file_count} direct=${census.summary.direct_file_count} nested=${census.summary.nested_file_count} bytes=${census.summary.total_bytes} aggregate_sha256=${census.summary.aggregate_sha256} path=${resolve(output)}`);
    return 0;
  }
  if (subcommand === "validate") {
    const path = args.shift();
    if (!path) throw new UsageError("census validate requires a census path");
    assertNoArgs(args);
    const census = loadFileCensus(path);
    io.stdout(`PASS kind=file-census path=${path} files=${census.summary.file_count}`);
    return 0;
  }
  if (subcommand === "compare") {
    const beforePath = args.shift();
    const afterPath = args.shift();
    if (!beforePath || !afterPath) throw new UsageError("census compare requires before and after census paths");
    const json = removeFlag(args, "--json");
    assertNoArgs(args);
    const comparison = compareFileCensuses(loadFileCensus(beforePath), loadFileCensus(afterPath));
    if (json) io.stdout(JSON.stringify(comparison, null, 2));
    else io.stdout(`CENSUS_DELTA status=${comparison.status}`);
    if (comparison.status === "present") return 1;
    if (comparison.status === "absent") return 0;
    return 2;
  }
  throw new UsageError("census requires capture, validate, or compare");
}

async function runAttest(args: string[], io: CliIO): Promise<number> {
  const root = args[0]?.startsWith("--") === false
    ? (args.shift() as string)
    : packageRoot(import.meta.url);
  const json = removeFlag(args, "--json");
  const strict = removeFlag(args, "--strict");
  assertNoArgs(args);
  const result = await verifyReleaseAttestation(root, { strict });
  if (json) io.stdout(JSON.stringify(result, null, 2));
  else if (result.status === "pass") {
    io.stdout(`attestation: PASS ${result.package?.name}@${result.package?.version} claimed-source=${result.claimed_source?.git_commit}`);
  } else {
    result.errors.forEach((error) => io.stderr(`ERROR: ${error}`));
    io.stderr(`attestation: FAIL errors=${result.errors.length}`);
  }
  return result.status === "pass" ? 0 : 1;
}

async function bindCliRuntime(io: CliIO): Promise<FileRuntimeAttestationBinding | undefined> {
  const root = packageRoot(import.meta.url);
  try {
    return await bindRuntimeAttestation(root, {
      moduleUrl: import.meta.url,
      expectedEntrypoint: "./bin/mister-clean.js",
      allowSourceDevelopment: process.env.MISTER_CLEAN_SOURCE_DEVELOPMENT === "1"
        && isSourceDevelopmentEntrypoint(root, import.meta.url),
      sourceDevelopmentReason: "explicit source-development CLI execution",
    });
  } catch (error) {
    io.stderr(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    io.stderr(`Run mister-clean attest ${JSON.stringify(root)} --json --strict for the exact runtime diagnosis.`);
    return undefined;
  }
}

/** Receipt-run options every receipt-writing command accepts; stripped before family parsing. */
interface ReceiptRunOptions {
  readonly agent: ReceiptAgent;
  readonly subjectHash: boolean;
}

function takeReceiptRunOptions(args: string[]): ReceiptRunOptions {
  const agentCard = removeOption(args, "--agent-card");
  const subjectHash = !removeFlag(args, "--no-subject-hash");
  return { agent: agentFromEnvironment(agentCard, process.env), subjectHash };
}

interface WriteReceiptInput {
  readonly root: string;
  readonly mode: ReceiptMode;
  readonly results: readonly { readonly family: ReceiptFamily; readonly result: unknown }[];
  readonly verdict: ReceiptVerdict;
  readonly exitCode: number;
  readonly observedAt: string;
  readonly runtimeAttestation: FileRuntimeAttestationBinding;
  readonly options: ReceiptRunOptions;
  readonly invocationId: string | null;
  /** A prepare run already bound its subject; reuse it instead of a second capture. */
  readonly subjectFromBundle?: RepositoryObject;
  readonly pathsRelativeToToplevel?: boolean;
  readonly validation?: ReceiptValidation;
}

/**
 * Write one run receipt for a finished audit, prepare or bundle validation. A root that is not a
 * Git worktree cannot carry a repository identity and is reported as skipped;
 * a refused receipt (root inside the repository, private content) fails the run.
 */
function writeRunReceipt(io: CliIO, receipts: LocalRunReceiptStore, input: WriteReceiptInput): void {
  const captured = captureReceiptSubject(input.root, { subject_hash: subjectHashFor(input) });
  if (captured === undefined) {
    io.stderr("receipt: SKIPPED reason=not_a_git_worktree");
    return;
  }
  const capture = {
    ...captured,
    ...(input.pathsRelativeToToplevel ? { path_prefix: "" } : {}),
    subject: input.subjectFromBundle !== undefined && input.subjectFromBundle.head_commit === captured.subject.head_commit
      ? { ...captured.subject, repository_object: input.subjectFromBundle }
      : captured.subject,
  };
  receipts.assertOutsideRepository(capture.repository);
  const context = { repository: capture.repository, path_prefix: capture.path_prefix };
  const findings = input.results.flatMap((entry) => receiptFindingsFromAudit(entry.family, entry.result, context).map((item) => item.finding));
  const receipt = assembleRunReceipt({
    capture,
    mode: input.mode,
    invocation_id: input.invocationId,
    runtimeAttestation: input.runtimeAttestation,
    agent: input.options.agent,
    families: input.results.map((entry) => entry.family),
    findings,
    verdict: input.verdict,
    exit_code: input.exitCode,
    observed_at: input.observedAt,
    finished_at: new Date().toISOString(),
    ...(input.validation === undefined ? {} : { validation: input.validation }),
  });
  receipts.write(receipt, capture.repository);
  io.stderr(`receipt: WROTE id=${receipt.receipt_id} mode=${receipt.mode} families=${receipt.families.join(",")} findings=${receipt.findings.length}`);
}

function subjectHashFor(input: WriteReceiptInput): boolean {
  return input.subjectFromBundle !== undefined ? false : input.options.subjectHash;
}

async function runSecondPassCommand(
  args: string[],
  io: CliIO,
  runtimeAttestation: FileRuntimeAttestationBinding,
  receipts: LocalRunReceiptStore | undefined,
  options: ReceiptRunOptions,
  invocationId: string | null,
): Promise<number> {
  const root = args[0]?.startsWith("--") === false ? (args.shift() as string) : process.cwd();
  const against = removeOption(args, "--against");
  const denylistPath = removeOption(args, "--denylist-file");
  const json = removeFlag(args, "--json");
  assertNoArgs(args);
  if (receipts === undefined) throw new UsageError("second-pass requires a receipt store (set HOME, XDG_STATE_HOME or MISTER_CLEAN_RECEIPT_ROOT)");
  const { result, receipt } = runSecondPass({
    store: receipts,
    root,
    ...(against === undefined ? {} : { against }),
    ...(denylistPath === undefined ? {} : { denylistPath }),
    runtimeAttestation,
    agent: options.agent,
    invocation_id: invocationId,
    subject_hash: options.subjectHash,
  });
  io.stderr(`receipt: WROTE id=${receipt.receipt_id} mode=SECOND_PASS families=${receipt.families.join(",")} findings=${receipt.findings.length}`);
  if (json) io.stdout(JSON.stringify(result, null, 2));
  else {
    for (const row of result.rows) io.stdout(`${row.classification}\t${row.family}\t${row.rule}\t${row.path}\t${row.basis}`);
    const summary = SECOND_PASS_CLASSES.map((name) => `${name}=${result.counts[name]}`).join(" ");
    io.stdout(`second-pass: MISSES=${result.miss_count} against=${result.against.kind}:${result.against.head_commit.slice(0, 12)} ${summary}`);
  }
  return result.exitCode;
}

function canaryUsage(io: CliIO): void {
  io.stderr("usage: mister-clean canary check --policy <policy.json> --baseline <decision-evidence.jsonl> --candidate <decision-evidence.jsonl> --atlas <model-atlas-export.json> --ledger <ledger.jsonl> --now <RFC 3339 UTC ending in Z> [--json]");
  io.stderr("       mister-clean canary status --ledger <ledger.jsonl> [--json]");
}

function reportCanaryProblems(label: string, problems: readonly CanaryProblem[], io: CliIO): void {
  for (const problem of problems) {
    io.stderr(`ERROR: ${label} ${problem.line === null ? "" : `line ${problem.line} `}${problem.path} ${problem.code}: ${problem.detail}`);
  }
}

function sidecarBeside(path: string): string | null {
  const sidecarPath = join(dirname(path), `${basename(path, extname(path))}.sha256`);
  return existsSync(sidecarPath) ? readFileSync(sidecarPath, "utf8") : null;
}

function runCanaryCheck(args: string[], io: CliIO): number {
  const policyPath = removeOption(args, "--policy", true) as string;
  const baselinePath = removeOption(args, "--baseline", true) as string;
  const candidatePath = removeOption(args, "--candidate", true) as string;
  const atlasPath = removeOption(args, "--atlas", true) as string;
  const ledgerPath = removeOption(args, "--ledger", true) as string;
  const now = removeOption(args, "--now", true) as string;
  const json = removeFlag(args, "--json");
  assertNoArgs(args);

  let policyBytes: Uint8Array;
  let baselineBytes: Uint8Array;
  let candidateBytes: Uint8Array;
  let atlasBytes: Uint8Array;
  let ledgerText: string;
  let baselineSidecar: string | null;
  let candidateSidecar: string | null;
  try {
    policyBytes = readFileSync(policyPath);
    baselineBytes = readFileSync(baselinePath);
    candidateBytes = readFileSync(candidatePath);
    atlasBytes = readFileSync(atlasPath);
    baselineSidecar = sidecarBeside(baselinePath);
    candidateSidecar = sidecarBeside(candidatePath);
    ledgerText = existsSync(ledgerPath) ? readFileSync(ledgerPath, "utf8") : "";
  } catch (error) {
    io.stderr(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  const policy = parseCanaryPolicy(new TextDecoder().decode(policyBytes));
  if (!policy.ok) {
    reportCanaryProblems("policy", policy.problems, io);
    return 2;
  }
  const baseline = readCanaryEvidence(baselineBytes, baselineSidecar);
  const candidate = readCanaryEvidence(candidateBytes, candidateSidecar);
  const atlas = readCanaryAtlas(atlasBytes);
  const ledger = readCanaryLedger(ledgerText);
  if (!baseline.ok || !candidate.ok || !atlas.ok || !ledger.ok) {
    if (!baseline.ok) reportCanaryProblems("baseline", baseline.problems, io);
    if (!candidate.ok) reportCanaryProblems("candidate", candidate.problems, io);
    if (!atlas.ok) reportCanaryProblems("atlas", atlas.problems, io);
    if (!ledger.ok) reportCanaryProblems("ledger", ledger.problems, io);
    return 2;
  }
  const decided = decideCanary({
    policy: policy.value,
    policy_sha256: sha256Bytes(policyBytes),
    baseline: baseline.value,
    candidate: candidate.value,
    atlas: atlas.value,
    ledger: ledger.value,
    now,
  });
  if (!decided.ok) {
    reportCanaryProblems("check", decided.problems, io);
    return 2;
  }
  try {
    appendFileSync(ledgerPath, canaryEventLines(decided.value));
  } catch (error) {
    io.stderr(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  const events = decided.value;
  const quarantined = events.filter((event) => event.state_after === "quarantined").length;
  if (json) {
    io.stdout(JSON.stringify(events, null, 2));
  } else {
    for (const event of events) {
      io.stdout(`${event.outcome} ${event.state_before}->${event.state_after} streak=${event.streak} ${describeRouteKey(event.route_key)}`);
      for (const entry of event.breaches) {
        io.stdout(`  ${entry.code} baseline=${entry.baseline ?? "-"} candidate=${entry.candidate ?? "-"} limit=${entry.limit ?? "-"}`);
      }
    }
    io.stdout(`canary: routes=${events.length} qualified=${events.length - quarantined} quarantined=${quarantined}`);
  }
  return quarantined === 0 ? 0 : 1;
}

function runCanaryStatus(args: string[], io: CliIO): number {
  const ledgerPath = removeOption(args, "--ledger", true) as string;
  const json = removeFlag(args, "--json");
  assertNoArgs(args);
  let text: string;
  try {
    text = readFileSync(ledgerPath, "utf8");
  } catch (error) {
    io.stderr(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  const ledger = readCanaryLedger(text);
  if (!ledger.ok) {
    reportCanaryProblems("ledger", ledger.problems, io);
    return 2;
  }
  if (ledger.value.routes.size === 0) {
    io.stderr("ERROR: ledger has no events, so no route has a recorded state");
    return 2;
  }
  const rows = [...ledger.value.routes.entries()].sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  if (json) {
    io.stdout(JSON.stringify(rows.map(([route_key, status]) => ({ route_key, ...status })), null, 2));
  } else {
    for (const [key, status] of rows) {
      io.stdout(`${status.state} streak=${status.streak} reason=${status.quarantine_reason ?? "none"} last=${status.outcome} at=${status.now} ${describeRouteKey(key)}`);
    }
  }
  return rows.some(([, status]) => status.state === "quarantined") ? 1 : 0;
}

function runCanary(args: string[], io: CliIO): number {
  const subcommand = args.shift();
  if (subcommand !== "check" && subcommand !== "status") {
    canaryUsage(io);
    return 2;
  }
  try {
    return subcommand === "check" ? runCanaryCheck(args, io) : runCanaryStatus(args, io);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    io.stderr(`ERROR: ${error.message}`);
    canaryUsage(io);
    return 2;
  }
}

function usage(io: CliIO): void {
  io.stderr(`usage: mister-clean <prepare|action|validate|detect|audit|inspect|census|manifest|semantic|second-pass|attest> ... (action: begin|finish; audit: ${AUDIT_KIND_NAMES.join("|")}; semantic: plan|verify; inspect: repository-object; census: capture|validate|compare; second-pass <repo> [--against <receipt_id|bundle>] [--json]; audit/prepare/second-pass accept --agent-card <card.json> and --no-subject-hash)`);
}

export function receiptStoreFromEnvironment(environment: NodeJS.ProcessEnv): LocalRunReceiptStore {
  return new LocalRunReceiptStore(receiptRootFromEnvironment(environment));
}

export async function runCli(
  argv: readonly string[],
  io: CliIO = defaultIO(),
  lifecycle: MisterCleanRunLifecycle | undefined = undefined,
  journal: MisterCleanInvocationJournal | undefined = undefined,
  receipts: LocalRunReceiptStore | undefined = undefined,
): Promise<number> {
  const args = [...argv];
  const command = args.shift();
  let invocationId: string | undefined;
  let lifecycleRunEventId: string | null = null;
  let terminalRecorded = false;
  try {
    if (!new Set(["prepare", "action", "validate", "detect", "audit", "inspect", "census", "manifest", "semantic", "second-pass", "attest", "customer-test", "canary"]).has(String(command))) {
      usage(io);
      return 2;
    }
    // Every actual CLI hygiene invocation has an identity-unobserved receipt
    // before execution. A strict evaluator event is linked only if one was
    // explicitly supplied; no tuple or telemetry is invented otherwise.
    invocationId = journal?.recordStart({ command: command!, argv, occurred_at: new Date().toISOString() });
    if (lifecycle !== undefined) {
      const evaluation = await lifecycle.recordRunStart();
      lifecycleRunEventId = evaluation.run_event_id;
      if (invocationId !== undefined) journal?.recordEvaluationLink({ invocation_id: invocationId, run_event_id: evaluation.run_event_id, occurred_at: new Date().toISOString() });
    }
    let exitCode: number;
    if (command === "attest") exitCode = await runAttest(args, io);
    else {
    const runtimeAttestation = await bindCliRuntime(io);
      if (!runtimeAttestation) exitCode = 2;
      else if (command === "prepare" || command === "audit" || command === "second-pass") {
        // Receipt-writing commands. Identity enters only through an explicit
        // card; the receipt is written after the run, outside the repository.
        const receiptOptions = takeReceiptRunOptions(args);
        const observedAt = new Date().toISOString();
        if (command === "second-pass") {
          exitCode = await runSecondPassCommand(args, io, runtimeAttestation, receipts, receiptOptions, invocationId ?? null);
        } else if (command === "audit") {
          let observed: { readonly root: string; readonly family: ReceiptFamily; readonly result: unknown } | undefined;
          exitCode = await runAudit(args, io, (entry) => { observed = entry; });
          if (receipts !== undefined && observed !== undefined) {
            writeRunReceipt(io, receipts, {
              root: observed.root,
              mode: "AUDIT",
              results: [{ family: observed.family, result: observed.result }],
              verdict: "AUDIT_ONLY",
              exitCode,
              observedAt,
              runtimeAttestation,
              options: receiptOptions,
              invocationId: invocationId ?? null,
            });
          }
        } else {
          let prepared: { readonly repo: string; readonly bundleDirectory: string; readonly mode: "CLOSE" | "GUARD" } | undefined;
          exitCode = await runPrepare(args, io, runtimeAttestation, (entry) => { prepared = entry; });
          if (receipts !== undefined && prepared !== undefined) {
            const bundle = prepared.bundleDirectory;
            const results = CLOSEOUT_BUNDLE_FILES
              .filter((entry) => existsSync(join(bundle, entry.file)))
              .map((entry) => ({ family: entry.family, result: readJson(join(bundle, entry.file)) }));
            const delta = record(readJson(join(bundle, "regression-delta.json")));
            const baselineObject = record(delta?.baseline_repository_object);
            // prepare never decides CLEAN; only a VALIDATE receipt records it.
            const verdict = "NOT_CLEAN";
            writeRunReceipt(io, receipts, {
              root: prepared.repo,
              mode: "CLOSE",
              results,
              verdict,
              exitCode,
              observedAt,
              runtimeAttestation,
              options: receiptOptions,
              invocationId: invocationId ?? null,
              ...(baselineObject === undefined ? {} : { subjectFromBundle: baselineObject as unknown as RepositoryObject }),
              pathsRelativeToToplevel: true,
            });
          }
        }
      }
      else if (command === "action") exitCode = await runAction(args, io, runtimeAttestation);
      else if (command === "validate") {
        const receiptOptions = takeReceiptRunOptions(args);
        const observedAt = new Date().toISOString();
        let validated: ValidatedBundle | undefined;
        exitCode = await runValidate(args, io, runtimeAttestation, (entry) => { validated = entry; });
        if (receipts !== undefined && validated !== undefined) {
          writeRunReceipt(io, receipts, {
            root: validated.root,
            mode: "VALIDATE",
            results: [],
            verdict: validated.verdict,
            exitCode,
            observedAt,
            runtimeAttestation,
            options: receiptOptions,
            invocationId: invocationId ?? null,
            validation: validated.validation,
          });
        }
      }
      else if (command === "detect") exitCode = await runDetect(args, io);
      else if (command === "inspect") exitCode = await runInspect(args, io);
      else if (command === "census") exitCode = await runCensus(args, io);
      else if (command === "manifest") exitCode = await runManifest(args, io);
      else if (command === "semantic") exitCode = await runSemantic(args, io);
      else if (command === "customer-test") exitCode = await runCustomerTest(args, io);
      else if (command === "canary") exitCode = runCanary(args, io);
      else exitCode = 2;
    }
    if (invocationId !== undefined) {
      journal?.recordEnd({ invocation_id: invocationId, run_event_id: lifecycleRunEventId, status: exitCode === 0 ? "SUCCEEDED" : "FAILED", exit_code: exitCode, occurred_at: new Date().toISOString() });
      terminalRecorded = true;
    }
    return exitCode;
  } catch (error) {
    if (invocationId !== undefined && !terminalRecorded) {
      try { journal?.recordEnd({ invocation_id: invocationId, run_event_id: lifecycleRunEventId, status: "FAILED", exit_code: 2, occurred_at: new Date().toISOString() }); } catch (journalError) { io.stderr(`ERROR: ${journalError instanceof Error ? journalError.message : String(journalError)}`); }
    }
    io.stderr(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
    if (error instanceof UsageError) usage(io);
    return 2;
  }
}

export function isDirectInvocation(argvPath: string | undefined, moduleUrl: string): boolean {
  if (!argvPath) return false;
  try {
    return realpathSync(argvPath) === realpathSync(fileURLToPath(moduleUrl));
  } catch {
    const invokedPath = resolve(argvPath);
    return invokedPath === fileURLToPath(moduleUrl) || pathToFileURL(invokedPath).href === moduleUrl;
  }
}

if (isDirectInvocation(process.argv[1], import.meta.url)) {
  const directArgs = process.argv.slice(2);
  const directCommand = directArgs[0];
  const isHelpOrVersion = directCommand === undefined || directCommand === "--help" || directCommand === "help" || directCommand === "--version" || directCommand === "version";
  try {
    process.exitCode = await runCli(
      directArgs,
      defaultIO(),
      undefined,
      isHelpOrVersion ? undefined : journalFromEnvironment(process.env),
      isHelpOrVersion ? undefined : receiptStoreFromEnvironment(process.env),
    );
  } catch (error) {
    process.stderr.write(`ERROR: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
