/**
 * Live-bound Mister Clean closure-bundle validation.
 *
 * The domain rules consume `unknown` and accumulate errors. Filesystem and Git
 * effects sit behind narrow ports so the same rules can be exercised with
 * deterministic adapters while the default adapter remains Node/Bun portable.
 */
import { dirname, isAbsolute, resolve } from "node:path";

import {
  captureFileCensus,
  compareFileCensuses,
  validateCensusRootSet,
  validateFileCensus,
  type FileCensus,
} from "../census.js";

import {
  findPlaceholders,
  validateManifest,
  validateReport,
} from "./records.js";
import {
  discoverPlanningRootsAsync,
  loadPlanningConfig,
  PlanningConfigInvalidError,
  planningRootExclusions,
} from "./repository.js";
import {
  auditPlanningArtifacts,
  isNonArtifactPlanningClass,
  isPlanningTextPath,
  type PlanningSource,
} from "./planning.js";
import {
  createDetectorRuntimeIdentity,
  type DetectorRuntimeIdentity,
} from "./detector-coverage.js";
import { isVerifiedServerAttestationBinding } from "../runtime-binding.js";
import { verifyAcceptedReleaseBoundary } from "./accepted-release.js";
import {
  validateBoundExecutionRecords,
  validateSuccessor,
} from "./bundle-action-evidence.js";
import { validateRegressionDelta } from "./bundle-regression.js";
import { validateLive } from "./bundle-live-validation.js";
import {
  HEX64,
  array,
  compareCodePoints,
  contained,
  evidenceClock,
  evidenceRef,
  identity,
  iso,
  loadRef,
  nodeBundlePorts,
  object,
  requireObject,
  sha256,
  stableEqual,
  text,
  validateEvidenceClock,
  type BundleValidationOptions,
  type BundleValidationResult,
  type EvidenceClock,
  type FilePort,
  type GitPort,
  type JsonObject,
} from "./bundle-runtime.js";

export {
  nodeBundlePorts,
  nodeFilePort,
  nodeGitPort,
  type BundlePorts,
  type BundleValidationOptions,
  type BundleValidationResult,
  type FileDirectoryEntry,
  type FileObservation,
  type FilePort,
  type GitPort,
  type GitResult,
} from "./bundle-runtime.js";

/** The planning type a document declares in its leading YAML front matter (artifact_type, kind or type), if any. */
function declaredPlanningType(content: string): string | undefined {
  const frontMatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!frontMatter) return undefined;
  for (const key of ["artifact_type", "kind", "type"]) {
    const line = frontMatter[1]!.match(new RegExp(`^${key}:[ \\t]*["']?([^"'\\r\\n#]+?)["']?[ \\t]*(?:#.*)?$`, "m"));
    if (line) return line[1]!.trim();
  }
  return undefined;
}

function requiresAcceptedReleaseBoundary(report: JsonObject, manifest: JsonObject): boolean {
  const barrierState = object(object(manifest.guard ?? report.guard)?.commit_barrier)?.state;
  if (report.mode === "GUARD" && (barrierState === "open" || barrierState === "crossed")) return true;
  return [...array(report.actions), ...array(manifest.actions)].some((raw) => {
    const action = object(raw);
    return action?.kind === "git_commit" && action.status === "executed";
  });
}

function selectedMisterCleanEvaluator(report: JsonObject, manifest: JsonObject): unknown {
  const guard = object(manifest.guard ?? report.guard);
  const receipts = array(guard?.receipts).map(object).filter((value): value is JsonObject => value !== undefined);
  const selected = new Set(array(object(guard?.commit_barrier)?.receipt_ids).flatMap((raw) => {
    const seal = object(raw);
    return typeof seal?.receipt_id === "string" ? [seal.receipt_id] : [];
  }));
  const selectedMisterClean = receipts.filter((receipt) => receipt.role === "mister_clean" && selected.has(String(receipt.id)));
  return selectedMisterClean.length === 1 ? selectedMisterClean[0]?.mister_clean_evaluator : undefined;
}
async function validateLiveRootSet(
  files: FilePort,
  repo: string,
  roots: readonly string[],
  path: string,
  errors: string[],
): Promise<boolean> {
  const repoReal = await files.realpath(repo);
  let allValid = true;
  for (const [index, rawRoot] of roots.entries()) {
    const rpath = `${path}[${index}]`;
    const target = await contained(files, repo, rawRoot);
    if (!target) {
      errors.push(`${rpath}: root escapes repository`);
      allValid = false;
      continue;
    }
    const lexical = resolve(repoReal, ...rawRoot.split("/"));
    if (!(await files.exists(lexical))) {
      errors.push(`${rpath}: root does not exist inside repository`);
      allValid = false;
      continue;
    }
    const canonical = await files.realpath(lexical);
    if (canonical !== lexical) {
      errors.push(`${rpath}: root resolves through a symbolic link (symlink)`);
      allValid = false;
    }
  }
  return allValid;
}

const PLANNING_KINDS = new Set(["repo_files", "external_snapshot", "none"]);

function safeScalar(value: unknown): string {
  return typeof value === "object" && value !== null ? "[object]" : String(value);
}

/**
 * Live planning roots for bundle validation. The repository-level planning
 * config is loaded and validated by the same `loadPlanningConfig` that
 * `audit planning` and `prepare` use, so declared roots and excludes apply here
 * identically; an invalid config throws `planning_config_invalid`.
 */
export async function discoverBundlePlanningRoots(repo: string, files: FilePort): Promise<Set<string>> {
  return new Set(await discoverPlanningRootsAsync(repo, files));
}

async function validateCriteria(
  bundle: JsonObject, report: JsonObject, base: string, files: FilePort,
  clean: boolean, allowPlaceholders: boolean, clock: EvidenceClock | undefined, errors: string[],
): Promise<void> {
  const path = "$.criteria_discovery";
  const proof = requireObject(bundle.criteria_discovery,
    ["source_kind", "request_source", "source_refs", "request_sha256", "discovered_count", "none_found", "criteria_ids"], path, errors);
  if (!proof) return;
  if (!new Set(["exact_bytes", "reference_only"]).has(String(proof.source_kind))) errors.push(`${path}.source_kind: expected exact_bytes or reference_only`);
  if (clean && proof.source_kind !== "exact_bytes") errors.push(`${path}.source_kind: CLEAN requires exact operative request bytes`);
  if (proof.source_kind === "exact_bytes") {
    const ref = requireObject(proof.request_source, ["path", "sha256"], `${path}.request_source`, errors);
    if (ref && !(allowPlaceholders && String(ref.path).includes("<"))) {
      const request = await contained(files, base, ref.path);
      if (!request || !(await files.isFile(request))) errors.push(`${path}.request_source.path: file not found, not a regular file, or outside bundle directory`);
      else {
        const digest = sha256(await files.readBytes(request));
        if (digest !== ref.sha256) errors.push(`${path}.request_source.sha256: digest mismatch`);
        if (digest !== proof.request_sha256) errors.push(`${path}.request_source: exact request bytes do not match request_sha256`);
      }
    }
  } else if (proof.request_source !== null) errors.push(`${path}.request_source: reference_only requires null`);
  if (!Array.isArray(proof.criteria_ids) || !array(proof.criteria_ids).every(text)) errors.push(`${path}.criteria_ids: required string array`);
  if (!Number.isInteger(proof.discovered_count) || Number(proof.discovered_count) < 0) errors.push(`${path}.discovered_count: required nonnegative integer`);
  if (typeof proof.none_found !== "boolean") errors.push(`${path}.none_found: required boolean`);
  const ids = array(proof.criteria_ids).filter(text);
  const refs = array(proof.source_refs);
  if (refs.length === 0) errors.push(`${path}.source_refs: required nonempty digest-bound evidence array`);
  if (!allowPlaceholders && (typeof proof.request_sha256 !== "string" || !HEX64.test(proof.request_sha256))) errors.push(`${path}.request_sha256: required lowercase SHA-256`);
  if (proof.discovered_count !== ids.length) errors.push(`${path}: discovered_count (${String(proof.discovered_count)}) != criteria_ids (${ids.length})`);
  if (proof.none_found !== (ids.length === 0)) errors.push(`${path}.none_found: must be true exactly when discovered_count is zero`);
  const reportIds = array(report.acceptance_criteria).map((item) => object(item)?.id).filter(text).sort();
  if (!stableEqual([...ids].sort(), reportIds)) errors.push(`${path}.criteria_ids: must equal report acceptance_criteria ids`);
  const records = await Promise.all(refs.map((ref, index) => evidenceRef(files, base, ref, `${path}.source_refs[${index}]`, errors, allowPlaceholders, clock, "mister-clean.criteria-source")));
  for (const [index, record] of records.entries()) if (record && (!Array.isArray(record.criteria_ids) || !array(record.criteria_ids).every(text))) {
    errors.push(`${path}.source_refs[${index}]: criteria-source record requires criteria_ids string array`);
  }
  if (!allowPlaceholders && !records.some((record) => record !== undefined && record.request_ref === bundle.request_ref && record.request_sha256 === proof.request_sha256 && stableEqual([...array(record.criteria_ids)].sort(), [...ids].sort()))) {
    errors.push(`${path}.source_refs: no bound source record matches request_ref, request_sha256, and criteria_ids`);
  }
}

async function validatePlanning(
  bundle: JsonObject, repo: string | undefined, files: FilePort,
  clean: boolean, allowPlaceholders: boolean, errors: string[],
): Promise<void> {
  const path = "$.planning_discovery";
  const planning = requireObject(bundle.planning_discovery, ["unknown", "systems"], path, errors);
  if (!planning) return;
  let rootPreflightFailed = false;
  if (typeof planning.unknown !== "boolean") {
    errors.push(`${path}.unknown: required boolean`);
    rootPreflightFailed = true;
  } else if (clean && planning.unknown !== false) {
    errors.push(`${path}.unknown: CLEAN requires false`);
  }
  const systems = array(planning.systems);
  if (systems.length === 0) { errors.push(`${path}.systems: required nonempty array`); return; }
  const declared = new Set<string>();
  const none = systems.filter((item) => object(item)?.kind === "none");
  if (none.length && systems.length !== 1) {
    errors.push(`${path}.systems: kind=none is only valid as the sole discovered planning system`);
    rootPreflightFailed = true;
  }
  const systemIds = new Set<string>();
  const globalArtifacts = new Set<string>();
  const parsedSystems: Array<{
    readonly spath: string;
    readonly kind: string;
    readonly corpusRoots: readonly string[] | undefined;
    readonly artifacts: readonly unknown[];
    readonly fileCensus: FileCensus | undefined;
    readonly censusRoots: readonly string[] | undefined;
    readonly rootsDisagree: boolean;
  }> = [];
  for (const [index, raw] of systems.entries()) {
    const spath = `${path}.systems[${index}]`;
    const system = requireObject(raw, ["id", "kind", "sources", "schema_sources", "validators", "corpus"], spath, errors);
    if (!system) {
      rootPreflightFailed = true;
      continue;
    }
    if (!text(system.id)) {
      errors.push(`${spath}.id: required`);
      rootPreflightFailed = true;
    } else if (systemIds.has(system.id)) {
      errors.push(`${spath}.id: duplicate ${JSON.stringify(system.id)}`);
      rootPreflightFailed = true;
    } else systemIds.add(system.id);
    if (typeof system.kind !== "string" || !PLANNING_KINDS.has(system.kind)) {
      errors.push(`${spath}.kind: expected one of ${JSON.stringify([...PLANNING_KINDS].sort())}`);
      rootPreflightFailed = true;
    }
    for (const field of ["sources", "schema_sources", "validators"] as const) {
      if (!Array.isArray(system[field]) || array(system[field]).length === 0 || !array(system[field]).every(text)) {
        errors.push(`${spath}.${field}: required nonempty string array`);
        rootPreflightFailed = true;
      }
    }
    const corpus = requireObject(system.corpus, ["roots", "include_globs", "total", "classified", "unclassified", "artifacts"], `${spath}.corpus`, errors);
    if (!corpus) {
      rootPreflightFailed = true;
      continue;
    }
    let corpusRoots: readonly string[] | undefined;
    if (system.kind === "repo_files") {
      const corpusRootSet = validateCensusRootSet(corpus.roots, `${spath}.corpus.roots`, { requireSorted: true });
      corpusRoots = corpusRootSet.roots;
      if (corpusRootSet.errors.length > 0) {
        errors.push(...corpusRootSet.errors);
        rootPreflightFailed = true;
      }
    } else if (!Array.isArray(corpus.roots) || !array(corpus.roots).every(text)) {
      errors.push(`${spath}.corpus.roots: required string array`);
      rootPreflightFailed = true;
    }
    if (!Array.isArray(corpus.include_globs) || !array(corpus.include_globs).every(text)) {
      errors.push(`${spath}.corpus.include_globs: required string array`);
      rootPreflightFailed = true;
    }
    if (!Array.isArray(corpus.artifacts)) {
      errors.push(`${spath}.corpus.artifacts: required array`);
      rootPreflightFailed = true;
    }
    const roots = array(corpus.roots).filter(text);
    const includeGlobs = array(corpus.include_globs).filter(text);
    const artifacts = array(corpus.artifacts);
    const hasCensus = corpus.census !== undefined;
    const rawFileCensus = object(corpus.census);
    let fileCensus: FileCensus | undefined;
    let censusRoots: readonly string[] | undefined;
    if (system.kind === "repo_files" && (repo || clean) && !hasCensus) {
      errors.push(`${spath}.corpus.census: canonical file census is required for a live or CLEAN repository-file corpus`);
      rootPreflightFailed = true;
    } else if (hasCensus && !rawFileCensus) {
      errors.push(`${spath}.corpus.census: malformed canonical file census`);
      rootPreflightFailed = true;
    } else if (rawFileCensus) {
      const rawScope = object(rawFileCensus.scope);
      if (rawFileCensus.record_type !== "mister-clean.file-census" || rawFileCensus.schema_version !== "1.0"
        || !rawScope || !object(rawFileCensus.summary) || !Array.isArray(rawFileCensus.entries)) {
        errors.push(`${spath}.corpus.census: malformed canonical file census`);
        if (rawScope) {
          const rawScopeRootSet = validateCensusRootSet(rawScope.roots, `${spath}.corpus.census.scope.roots`, { requireSorted: true });
          if (rawScopeRootSet.errors.length > 0) errors.push(...rawScopeRootSet.errors);
        }
        rootPreflightFailed = true;
      } else fileCensus = rawFileCensus as unknown as FileCensus;
    }
    let rootsDisagree = false;
    if (fileCensus) {
      const censusErrors = validateFileCensus(fileCensus);
      for (const error of censusErrors) errors.push(`${spath}.corpus.census: ${error}`);
      if (censusErrors.length > 0) rootPreflightFailed = true;
      const censusRootSet = validateCensusRootSet(fileCensus.scope.roots, `${spath}.corpus.census.scope.roots`, { requireSorted: true });
      censusRoots = censusRootSet.roots;
      if (censusRootSet.errors.length > 0) rootPreflightFailed = true;
      if (!stableEqual(fileCensus.scope.roots, roots)) {
        errors.push(`${spath}.corpus.census.scope.roots: must equal corpus.roots`);
        rootsDisagree = true;
      }
      if (fileCensus.summary.file_count !== artifacts.length) errors.push(`${spath}.corpus.census.summary.file_count: must equal artifact rows`);
    }
    if (system.kind === "repo_files" && includeGlobs.length === 0) {
      errors.push(`${spath}.corpus.include_globs: repo_files requires at least one discovery glob`);
      rootPreflightFailed = true;
    }
    if (system.kind === "none" && (roots.length || includeGlobs.length)) {
      errors.push(`${spath}.corpus: kind=none requires empty roots and include_globs`);
      rootPreflightFailed = true;
    }
    if (system.kind === "repo_files") roots.forEach((root) => declared.add(root.replace(/\/$/, "")));
    const seen = new Set<string>();
    let unclassified = 0;
    for (const [artifactIndex, rawArtifact] of artifacts.entries()) {
      const apath = `${spath}.corpus.artifacts[${artifactIndex}]`;
      const artifact = requireObject(rawArtifact, ["path", "class", "sha256"], apath, errors);
      if (!artifact) {
        rootPreflightFailed = true;
        continue;
      }
      if (!text(artifact.path) || seen.has(artifact.path)) {
        errors.push(`${apath}.path: required unique repository-relative path`);
        rootPreflightFailed = true;
      } else {
        seen.add(artifact.path);
        if (globalArtifacts.has(artifact.path)) {
          errors.push(`${apath}.path: artifact appears in more than one planning system`);
          rootPreflightFailed = true;
        }
        globalArtifacts.add(artifact.path);
      }
      if (!text(artifact.class)) {
        errors.push(`${apath}.class: required explicit class`);
        unclassified += 1;
        rootPreflightFailed = true;
      } else if (new Set(["not assessed", "not_assessed", "unclassified", "unknown"]).has(identity(artifact.class))) {
        unclassified += 1;
      }
      if (text(artifact.class) && isNonArtifactPlanningClass(artifact.class)
        && !text(artifact.classification_rationale)) {
        errors.push(`${apath}.classification_rationale: non-artifact class requires an explicit rationale`);
      }
      if (!text(artifact.sha256) || (!allowPlaceholders && !HEX64.test(artifact.sha256))) {
        errors.push(`${apath}.sha256: required lowercase SHA-256`);
        rootPreflightFailed = true;
      }
      if (fileCensus && text(artifact.path)) {
        const censusEntry = fileCensus.entries.find((entry) => Boolean(object(entry) && text(entry.path) && entry.path === artifact.path));
        if (!censusEntry) errors.push(`${apath}: missing from canonical file census`);
        else {
          if (artifact.sha256 !== censusEntry.sha256) errors.push(`${apath}.sha256: disagrees with canonical file census`);
          if (artifact.byte_length !== censusEntry.byte_length) errors.push(`${apath}.byte_length: disagrees with canonical file census`);
        }
      }
    }
    if (corpus.total !== seen.size) {
      errors.push(`${spath}.corpus.total (${safeScalar(corpus.total)}) != unique artifacts (${seen.size})`);
      rootPreflightFailed = true;
    }
    if (corpus.classified !== seen.size - unclassified) {
      errors.push(`${spath}.corpus.classified (${safeScalar(corpus.classified)}) != classified artifact rows (${seen.size - unclassified})`);
      rootPreflightFailed = true;
    }
    if (corpus.unclassified !== unclassified) {
      errors.push(`${spath}.corpus.unclassified (${safeScalar(corpus.unclassified)}) != unclassified artifact rows (${unclassified})`);
      rootPreflightFailed = true;
    }
    if (clean && corpus.unclassified !== 0) errors.push(`${spath}.corpus.unclassified: CLEAN requires zero`);
    parsedSystems.push({
      spath,
      kind: typeof system.kind === "string" ? system.kind : "",
      corpusRoots,
      artifacts,
      fileCensus,
      censusRoots,
      rootsDisagree,
    });
  }
  if (!repo || rootPreflightFailed) return;
  let liveRootFailed = false;
  for (const parsed of parsedSystems) {
    if (parsed.kind !== "repo_files") continue;
    if (parsed.corpusRoots && (!parsed.censusRoots || !stableEqual(parsed.corpusRoots, parsed.censusRoots))) {
      const ok = await validateLiveRootSet(files, repo, parsed.corpusRoots, `${parsed.spath}.corpus.roots`, errors);
      if (!ok) liveRootFailed = true;
    }
    if (parsed.censusRoots) {
      const ok = await validateLiveRootSet(files, repo, parsed.censusRoots, `${parsed.spath}.corpus.census.scope.roots`, errors);
      if (!ok) liveRootFailed = true;
    }
  }
  if (liveRootFailed) return;
  let discovered: Set<string>;
  try {
    discovered = await discoverBundlePlanningRoots(repo, files);
  } catch (error) {
    if (!(error instanceof PlanningConfigInvalidError)) throw error;
    errors.push(`${path}: ${error.message}`);
    return;
  }
  if (none.length && discovered.size) errors.push(`${path}.systems: kind=none contradicts live planning candidates ${JSON.stringify([...discovered].sort())}`);
  const planningConfig = loadPlanningConfig(repo);
  const planningSourcePaths = new Set<string>();
  const planningSources: PlanningSource[] = [];
  for (const parsed of parsedSystems) {
    if (parsed.kind !== "repo_files" || parsed.rootsDisagree) continue;
    const { spath, artifacts, fileCensus, censusRoots } = parsed;
    for (const [artifactIndex, rawArtifact] of artifacts.entries()) {
      const artifact = object(rawArtifact);
      if (!artifact || !text(artifact.path)) continue;
      const apath = `${spath}.corpus.artifacts[${artifactIndex}]`;
      const target = await contained(files, repo, artifact.path);
      if (!target || !(await files.isFile(target))) errors.push(`${apath}.path: missing, not a regular file, or outside repository`);
      else {
        const liveBytes = await files.readBytes(target);
        if (typeof artifact.sha256 === "string" && HEX64.test(artifact.sha256) && sha256(liveBytes) !== artifact.sha256) errors.push(`${apath}.sha256: live digest mismatch`);
        if (fileCensus && artifact.byte_length !== liveBytes.byteLength) errors.push(`${apath}.byte_length: live byte length mismatch`);
      }
    }
    if (fileCensus && censusRoots) {
      try {
        const expectedExclusions = [...new Set(
          censusRoots.flatMap((rootText) => planningRootExclusions(repo, rootText, planningConfig)),
        )].sort(compareCodePoints);
        const recordedExclusions = Array.isArray(fileCensus.scope.exclusions)
          ? [...fileCensus.scope.exclusions]
          : [];
        if (!stableEqual(recordedExclusions, expectedExclusions)) {
          errors.push(
            `${spath}.corpus.census.scope.exclusions: recorded exclusions ${JSON.stringify(recordedExclusions)} do not match expected repository exclusions ${JSON.stringify(expectedExclusions)}; run \`prepare\` to write a fresh bundle`,
          );
        }
        const liveCensus = await captureFileCensus({
          repository_root: repo,
          roots: censusRoots,
          exclusions: expectedExclusions,
        });
        const comparison = compareFileCensuses(fileCensus, liveCensus);
        if (comparison.status !== "absent") {
          if (comparison.status === "present") {
            const claimedByPath = new Map(fileCensus.entries.map((entry) => [entry.path, entry]));
            const liveByPath = new Map(liveCensus.entries.map((entry) => [entry.path, entry]));
            const missingFromBundle = liveCensus.entries
              .filter((entry) => !claimedByPath.has(entry.path))
              .map((entry) => entry.path);
            const absentFromLive = fileCensus.entries
              .filter((entry) => !liveByPath.has(entry.path))
              .map((entry) => entry.path);
            const changed = fileCensus.entries
              .filter((entry) => {
                const live = liveByPath.get(entry.path);
                return live !== undefined
                  && (entry.byte_length !== live.byte_length || entry.sha256 !== live.sha256);
              })
              .map((entry) => entry.path);
            errors.push(`${spath}.corpus: live canonical census mismatch missing_from_bundle=${JSON.stringify(missingFromBundle)} absent_from_live=${JSON.stringify(absentFromLive)} changed=${JSON.stringify(changed)}`);
          } else {
            errors.push(`${spath}.corpus: live canonical census is incompatible: ${comparison.status}: ${comparison.detail}`);
          }
        }
      } catch (error) {
        errors.push(`${spath}.corpus: live canonical census failed: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (clean) {
        for (const rawArtifact of artifacts) {
          const artifact = object(rawArtifact);
          if (!artifact || !text(artifact.path)) continue;
          if (!isPlanningTextPath(artifact.path)) {
            if (!text(artifact.class) || !isNonArtifactPlanningClass(artifact.class)
              || !text(artifact.classification_rationale)) {
              errors.push(`${spath}.corpus: unsupported planning entry ${artifact.path} requires an explicit non-artifact class and classification_rationale`);
            }
            continue;
          }
          const target = await contained(files, repo, artifact.path);
          if (!target || !(await files.exists(target))) continue;
          let content: string;
          try { content = await files.readText(target); } catch {
            errors.push(`${spath}.corpus: planning entry ${artifact.path} is not valid UTF-8 text`);
            continue;
          }
          if (content.includes("\0")) {
            errors.push(`${spath}.corpus: planning entry ${artifact.path} contains binary NUL bytes`);
            continue;
          }
          const declaredType = declaredPlanningType(content);
          const procedure = declaredType === undefined || !isNonArtifactPlanningClass(declaredType);
          const earlyDone = /\b(implementation|dev|code)\b/i.test(content) && /\b(done|complete|completed|merged)\b/i.test(content);
          const laterUnrun = /\b(review|qa|acceptance|holdout)\b/i.test(content) && /\b(not[_ -]?run|pending|todo|backlog|unexecuted)\b/i.test(content);
          if (procedure && earlyDone && laterUnrun) errors.push(`${spath}.corpus: ${artifact.path} contains an executed-early/unexecuted-later procedure and cannot be CLEAN`);
          if (planningSourcePaths.has(artifact.path)) continue;
          planningSourcePaths.add(artifact.path);
          planningSources.push({
            ...(text(artifact.classification_rationale)
              ? { classificationRationale: artifact.classification_rationale }
              : {}),
            content,
            declaredClass: safeScalar(artifact.class),
            path: artifact.path,
          });
        }
      }
    }
  }
  if (clean) {
    const audit = auditPlanningArtifacts(planningSources, declared.size);
    for (const finding of audit.findings) {
      errors.push(`${path}.corpus: ${finding.code} at ${finding.path} (${finding.subject}): ${finding.detail}; related=${JSON.stringify(finding.related)}`);
    }
  }
  const uncovered = [...discovered].filter((candidate) => ![...declared].some((root) => candidate === root || candidate.startsWith(`${root}/`))).sort();
  if (uncovered.length) errors.push(`${path}.systems: independently discovered planning roots are not fully covered: ${JSON.stringify(uncovered)}`);
}

async function validateChangeInventory(
  bundle: JsonObject, report: JsonObject, manifest: JsonObject, repo: string | undefined,
  git: GitPort, base: string, files: FilePort, clean: boolean, allowPlaceholders: boolean,
  clock: EvidenceClock | undefined, errors: string[],
): Promise<void> {
  const path = "$.change_inventory";
  const inventory = requireObject(bundle.change_inventory, ["start_commit", "subject_commit", "changes"], path, errors);
  if (!inventory) return;
  const subject = object(report.repo)?.commit;
  if (!allowPlaceholders && inventory.subject_commit !== subject) errors.push(`${path}.subject_commit: must equal report repo.commit`);
  const startSnapshotRecord = object(object(object(bundle.successor_readiness)?.snapshots)?.start);
  const startSnapshot = startSnapshotRecord?.commit ?? startSnapshotRecord?.object;
  if (!allowPlaceholders && inventory.start_commit !== startSnapshot) errors.push(`${path}.start_commit: must equal start snapshot object`);
  const actions = new Map(array(manifest.actions).map((raw) => object(raw)).filter(Boolean).map((item) => [String(item!.id), item!]));
  const reported = new Map<string, string>();
  if (!Array.isArray(inventory.changes)) { errors.push(`${path}.changes: required array`); return; }
  for (const [index, raw] of array(inventory.changes).entries()) {
    const cpath = `${path}.changes[${index}]`;
    const change = requireObject(raw, ["status", "path", "action_ids", "exclusion"], cpath, errors);
    if (!change || !text(change.path)) continue;
    if (isAbsolute(change.path) || change.path.split(/[\\/]/).includes("..") || reported.has(change.path)) errors.push(`${cpath}.path: required unique repository-relative path`);
    reported.set(change.path, String(change.status));
    if (!new Set(["A", "M", "D", "T"]).has(String(change.status))) errors.push(`${cpath}.status: expected A, M, D, or T`);
    if (!Array.isArray(change.action_ids) || !array(change.action_ids).every(text)) errors.push(`${cpath}.action_ids: required string array`);
    const ids = array(change.action_ids).filter(text);
    for (const id of ids) {
      const action = actions.get(String(id));
      if (!action) errors.push(`${cpath}.action_ids: unknown action ${JSON.stringify(id)}`);
      else {
        const target = String(action.target ?? "");
        if (![change.path, ".", "repository"].includes(target) && !change.path.startsWith(`${target.replace(/\/$/, "")}/`)) errors.push(`${cpath}.action_ids: action ${JSON.stringify(id)} target does not cover ${change.path}`);
      }
    }
    if (clean && ids.length === 0) errors.push(`${cpath}: CLEAN requires an executed action mapping`);
    if (change.exclusion !== null) {
      const record = await evidenceRef(files, base, change.exclusion, `${cpath}.exclusion`, errors, allowPlaceholders, clock, "mister-clean.change-exclusion");
      if (record && !allowPlaceholders) {
        const expected = {
          path: change.path, status: change.status, start_commit: inventory.start_commit,
          subject_commit: subject, request_sha256: object(bundle.criteria_discovery)?.request_sha256,
        };
        for (const [key, value] of Object.entries(expected)) if (record[key] !== value) errors.push(`${cpath}.exclusion: bound exclusion disagrees on ${key}`);
        for (const key of ["actor", "scope", "rationale"] as const) if (!text(record[key])) errors.push(`${cpath}.exclusion: requires ${key}`);
      }
    }
  }
  if (repo && text(inventory.start_commit) && text(subject)) {
    const output = (await git.run(repo, ["diff", "--name-status", "--no-renames", inventory.start_commit, subject])).stdout;
    const live = new Map(output.split("\n").filter(Boolean).map((line) => { const [status = "", path = ""] = line.split("\t", 2); return [path, status]; }));
    if (!stableEqual([...live.entries()].sort(), [...reported.entries()].sort())) errors.push(`${path}.changes: live start-to-subject diff differs`);
  }
}

/** Validate an already-parsed closure bundle and all digest-bound sidecars. */
async function validateBundleUnsafe(
  data: unknown,
  bundlePath: string,
  options: BundleValidationOptions = {},
): Promise<BundleValidationResult> {
  const errors: string[] = [];
  const clock = evidenceClock(options, errors);
  const allowPlaceholders = options.allowPlaceholders ?? false;
  const verifyLive = options.verifyLive ?? true;
  const ports = options.ports ?? nodeBundlePorts;
  if (clock) validateEvidenceClock(data, "$", clock, errors);
  const bundle = requireObject(data, ["record_type", "schema_version", "run_id", "request_ref", "report", "manifest", "custody", "criteria_discovery", "change_inventory", "planning_discovery", "successor_readiness"], "$", errors);
  if (!bundle) return { errors, ok: false };
  if (bundle.record_type !== "mister-clean.closure-bundle") errors.push("$.record_type: expected mister-clean.closure-bundle");
  if (bundle.schema_version !== "1.0") errors.push("$.schema_version: expected 1.0");
  for (const field of ["run_id", "request_ref"] as const) if (!text(bundle[field])) errors.push(`$.${field}: required`);
  const base = dirname(resolve(bundlePath));
  const reportLoad = await loadRef(ports.files, base, bundle.report, "$.report", errors, allowPlaceholders);
  const manifestLoad = await loadRef(ports.files, base, bundle.manifest, "$.manifest", errors, allowPlaceholders);
  const report = reportLoad.data;
  const manifest = manifestLoad.data;
  if (!report || !manifest) return { errors, ok: errors.length === 0 };
  if (clock) {
    validateEvidenceClock(report, "$.report", clock, errors);
    validateEvidenceClock(manifest, "$.manifest", clock, errors);
  }
  errors.push(...validateReport(report, allowPlaceholders, true).map((error) => `$.report::${error}`));
  errors.push(...validateManifest(manifest, allowPlaceholders).map((error) => `$.manifest::${error}`));
  if (!allowPlaceholders && !iso(report.generated_at)) errors.push("$.report.generated_at: required ISO-8601 timestamp");
  if (!allowPlaceholders && !iso(object(report.target_binding)?.measured_at)) errors.push("$.report.target_binding.measured_at: required ISO-8601 timestamp");
  if (bundle.request_ref !== object(report.authorization_basis)?.ref) errors.push("$.request_ref: must equal report authorization_basis.ref");
  if (bundle.request_ref !== manifest.request_ref) errors.push("$.request_ref: must equal manifest request_ref");
  for (const field of ["id", "commit"] as const) if (object(report.repo)?.[field] !== object(manifest.repo)?.[field]) errors.push(`$.report/manifest.repo.${field}: must match`);
  if (report.mode !== manifest.mode) errors.push("$.report/manifest.mode: must match");
  const reportActions = array(report.actions).map(object).filter(Boolean) as JsonObject[];
  const manifestActions = array(manifest.actions).map(object).filter(Boolean) as JsonObject[];
  const reportIds = reportActions.map((item) => item.id);
  const manifestIds = manifestActions.map((item) => item.id);
  if (new Set(reportIds).size !== reportActions.length) errors.push("$.report.actions: every action requires a unique id");
  if (!stableEqual([...reportIds].sort(), [...manifestIds].sort())) errors.push("$.report/manifest.actions: exact action id sets must match");
  else if (!stableEqual(reportActions, manifestActions)) errors.push("$.report/manifest.actions: canonical action records must match exactly");
  const clean = report.verdict === "CLEAN";
  let liveRuntimeIdentity: DetectorRuntimeIdentity | undefined;
  const runtimeCandidate: unknown = options.runtimeAttestation;
  if (runtimeCandidate !== undefined) {
    if (!isVerifiedServerAttestationBinding(runtimeCandidate)) {
      errors.push("$.runtime_attestation: must be minted by Mister Clean's live verifier");
    } else if (runtimeCandidate.status === "bundled_content") {
      errors.push("$.runtime_attestation: bundled-content identity cannot validate repository detector execution");
    } else {
      try {
        liveRuntimeIdentity = createDetectorRuntimeIdentity(runtimeCandidate);
      } catch (error) {
        errors.push(`$.runtime_attestation: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  if (clean) {
    if (!liveRuntimeIdentity) {
      errors.push("$.runtime_attestation: CLEAN requires a live verifier-minted file runtime binding");
    } else if (liveRuntimeIdentity.status !== "release_attested") {
      errors.push("$.runtime_attestation.status: CLEAN requires a release-attested CLI runtime");
    }
  }
  if (clean && manifestActions.length > 0 && manifest.execution_state !== "executed") errors.push("$.manifest.execution_state: CLEAN with actions requires executed");
  if (clean) for (const action of reportActions) if (action.status !== "executed") errors.push(`$.report.actions[${JSON.stringify(action.id)}].status: CLEAN requires executed`);
  const custody = requireObject(bundle.custody, ["mode", "subject_commit", "evidence_root", "evidence_paths"], "$.custody", errors);
  if (custody) {
    if (custody.mode !== "sidecar") errors.push("$.custody.mode: only sidecar is supported");
    if (!allowPlaceholders && custody.subject_commit !== object(report.repo)?.commit) errors.push("$.custody.subject_commit: must equal report repo.commit");
    if (!Array.isArray(custody.evidence_paths) || !array(custody.evidence_paths).every((entry) => text(entry) && !isAbsolute(entry) && !entry.split(/[\\/]/).includes(".."))) errors.push("$.custody.evidence_paths: required repository-relative string array");
    if (custody.evidence_root !== null || !stableEqual(custody.evidence_paths, [])) errors.push("$.custody: sidecar mode requires null evidence_root and empty evidence_paths");
  }
  let repo = options.repoPath ? resolve(options.repoPath) : undefined;
  if (verifyLive && !allowPlaceholders && !repo) {
    const probe = await ports.git.run(base, ["rev-parse", "--show-toplevel"], [0, 128]);
    if (probe.code === 0 && probe.stdout) repo = resolve(probe.stdout);
    else errors.push("$.live_repo: pass --repo or store the bundle inside the repository");
  }
  const repoExists = repo ? await ports.files.exists(repo) : false;
  if (verifyLive && !allowPlaceholders && repo && !repoExists) errors.push(`$.live_repo: repository not found: ${repo}`);
  const structuralRepo = repoExists ? repo : undefined;
  if (verifyLive && !allowPlaceholders && requiresAcceptedReleaseBoundary(report, manifest)) {
    if (!options.acceptedEvaluatorPath) {
      errors.push("$.accepted_release_ref.path: live GUARD acceptance requires --accepted-evaluator <absolute path>");
    } else if (structuralRepo) {
      const accepted = await verifyAcceptedReleaseBoundary({
        acceptedEvaluatorPath: options.acceptedEvaluatorPath,
        candidateRepoPath: structuralRepo,
        evaluator: selectedMisterCleanEvaluator(report, manifest),
        files: ports.files,
      });
      errors.push(...accepted.errors);
    }
  }
  await validateCriteria(bundle, report, base, ports.files, clean, allowPlaceholders, clock, errors);
  await validateBoundExecutionRecords(bundle, report, manifest, structuralRepo, ports.git, base, ports.files, allowPlaceholders, clock, errors);
  await validateChangeInventory(bundle, report, manifest, structuralRepo, ports.git, base, ports.files, clean, allowPlaceholders, clock, errors);
  await validateRegressionDelta(
    bundle,
    report,
    manifest,
    base,
    ports.files,
    clean,
    allowPlaceholders,
    clock,
    liveRuntimeIdentity,
    errors,
  );
  await validatePlanning(bundle, structuralRepo, ports.files, clean, allowPlaceholders, errors);
  await validateSuccessor(bundle, report, base, ports.files, clean, allowPlaceholders, clock, errors);
  if (!allowPlaceholders) for (const path of findPlaceholders(bundle)) errors.push(`${path}: unresolved template placeholder`);
  const liveGuard = manifest.mode === "GUARD" && !allowPlaceholders;
  if (clean || liveGuard) {
    if (clean && !verifyLive) errors.push("$.verdict: CLEAN requires live verification");
    else if (verifyLive && repo && repoExists) await validateLive(bundle, report, manifest, bundlePath, repo, ports, options.guardAuthorityPath, errors);
  }
  return { errors, ok: errors.length === 0 };
}

/**
 * Public trust boundary. Parsed input may be cyclic, proxied, or otherwise
 * hostile; no such value is allowed to turn validation into an exception.
 */
export async function validateBundle(
  data: unknown,
  bundlePath: string,
  options: BundleValidationOptions = {},
): Promise<BundleValidationResult> {
  try {
    return await validateBundleUnsafe(data, bundlePath, options);
  } catch (error) {
    return {
      errors: [`$: validation input could not be safely inspected: ${error instanceof Error ? error.message : String(error)}`],
      ok: false,
    };
  }
}

/** Parse and validate a closure bundle from disk without exposing CLI effects. */
export async function validateBundleFile(
  bundlePath: string,
  options: BundleValidationOptions = {},
): Promise<BundleValidationResult> {
  const ports = options.ports ?? nodeBundlePorts;
  try {
    const data = JSON.parse(await ports.files.readText(bundlePath));
    return validateBundle(data, bundlePath, { ...options, ports });
  } catch (error) {
    return { errors: [error instanceof Error ? error.message : String(error)], failureKind: "load", ok: false };
  }
}
