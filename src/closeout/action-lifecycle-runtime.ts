/** Atomic bundle storage, digest-bound evidence, and lifecycle lock custody. */
import { createHash, randomUUID } from "node:crypto";
import {
  type Stats,
  closeSync,
  copyFileSync,
  existsSync,
  fstatSync,
  chmodSync,
  mkdirSync,
  mkdtempSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { canonicalEqual, canonicalJson } from "../canonical-json.js";
import { validateBundleFile } from "./bundle.js";
import type { ActionHygieneSnapshot } from "./action-hygiene.js";
import { sha256File } from "./repository.js";
import type { FileRuntimeAttestationBinding } from "../runtime-binding.js";

export type JsonObject = Record<string, unknown>;

export const HEX64 = /^[0-9a-f]{64}$/;

export type BeginActionStep =
  | "S01" | "S02" | "S03" | "S04" | "S05" | "S06" | "S07" | "S08" | "S09" | "S10"
  | "S11" | "S12" | "S13" | "S14" | "S15" | "S16" | "S17" | "S18" | "S19" | "S20"
  | "S21" | "S22" | "S23" | "S24" | "S25" | "S26" | "S27" | "S28" | "S29" | "S30" | "S31";

export interface EvidenceOpenFile {
  write(bytes: string | Uint8Array): void;
  close(): string;
}

export interface EvidenceFileOptions {
  readonly mode: 0o600;
  readonly flag: "wx";
}

export interface EvidenceDirectoryOptions {
  readonly mode: 0o700;
}

export interface EvidenceWritePort {
  readonly stagingDirectory: string | undefined;
  recordLock(entry: EvidenceJournalEntry): void;
  createStaging(actionRoot: string): string;
  mkdir(path: string, options?: EvidenceDirectoryOptions): void;
  open(path: string, options?: EvidenceFileOptions): EvidenceOpenFile;
  write(path: string, bytes: string | Uint8Array, options?: EvidenceFileOptions): string;
  readText(path: string): string;
  digest(path: string): string;
  publish(actionRoot: string): void;
  cleanup(): void;
  unlink(path: string): void;
  rmdir(path: string): void;
  releaseLock(path: string): void;
}

export interface ActionBeginPort {
  readonly evidence: EvidenceWritePort;
  run<T>(step: BeginActionStep, operation: () => T): T;
  runAsync<T>(step: BeginActionStep, operation: () => Promise<T>): Promise<T>;
}

export interface EvidenceJournalEntry {
  readonly path: string;
  readonly dev: number;
  readonly ino: number;
  readonly kind: "file" | "directory" | "lock";
  sha256?: string;
}


function journalEntry(path: string, kind: EvidenceJournalEntry["kind"], identity: Stats = lstatSync(path)): EvidenceJournalEntry {
  return { path, dev: identity.dev, ino: identity.ino, kind };
}

function isMissing(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}

function checkJournalEntry(entry: EvidenceJournalEntry, action: string, allowMissing = false): boolean {
  let identity: Stats;
  try {
    identity = lstatSync(entry.path);
  } catch (error) {
    if (allowMissing && isMissing(error)) return false;
    throw error;
  }
  const kindMatches = entry.kind === "directory" ? identity.isDirectory() : identity.isFile();
  if (!kindMatches || identity.dev !== entry.dev || identity.ino !== entry.ino) {
    throw new Error(`${action} refuses a changed journal ${entry.kind}: ${entry.path}`);
  }
  return true;
}

function pathPresent(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

class FileEvidenceWritePort implements EvidenceWritePort {
  private readonly files: EvidenceJournalEntry[] = [];
  private readonly directories: EvidenceJournalEntry[] = [];
  private lock: EvidenceJournalEntry | undefined;
  private staging?: string;
  private stagingParent?: string;
  private published = false;

  constructor(private readonly journaled: boolean) {}

  get stagingDirectory(): string | undefined {
    return this.staging;
  }

  recordLock(entry: EvidenceJournalEntry): void {
    if (this.journaled) this.lock = entry;
  }

  createStaging(actionRoot: string): string {
    if (this.staging) throw new Error(`evidence staging already exists: ${this.staging}`);
    const parent = dirname(actionRoot);
    this.stagingParent = parent;
    this.mkdir(parent);
    const staging = mkdtempSync(join(parent, `.${basename(actionRoot)}.staging-`));
    this.staging = staging;
    if (this.journaled) this.directories.push(journalEntry(staging, "directory"));
    chmodSync(staging, 0o700);
    return staging;
  }

  mkdir(path: string, options?: EvidenceDirectoryOptions): void {
    if (!this.journaled) {
      mkdirSync(path, { recursive: true, mode: options?.mode ?? 0o777 });
      return;
    }
    const missing: string[] = [];
    let current = resolve(path);
    while (!existsSync(current)) {
      missing.unshift(current);
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
    for (const directory of missing) {
      mkdirSync(directory, { mode: 0o700 });
      this.directories.push(journalEntry(directory, "directory"));
    }
  }

  open(path: string, options?: EvidenceFileOptions): EvidenceOpenFile {
    this.requireWritablePath(path);
    this.mkdir(dirname(path));
    const descriptor = this.journaled
      ? openSync(path, "wx", 0o600)
      : openSync(path, options?.flag ?? "w", options?.mode ?? 0o666);
    const identity = fstatSync(descriptor);
    const entry = journalEntry(path, "file", identity);
    if (this.journaled) this.files.push(entry);
    let open = true;
    return {
      write: (bytes) => {
        if (!open) throw new Error(`evidence file is already closed: ${path}`);
        writeFileSync(descriptor, bytes);
      },
      close: () => {
        if (!open) throw new Error(`evidence file is already closed: ${path}`);
        closeSync(descriptor);
        open = false;
        const sha256 = this.digest(path);
        entry.sha256 = sha256;
        return sha256;
      },
    };
  }

  write(path: string, bytes: string | Uint8Array, options?: EvidenceFileOptions): string {
    const file = this.open(path, options);
    let writeFailure: unknown;
    try {
      file.write(bytes);
    } catch (error) {
      writeFailure = error;
    }
    let closeFailure: unknown;
    let sha256: string | undefined;
    try {
      sha256 = file.close();
    } catch (error) {
      closeFailure = error;
    }
    if (writeFailure !== undefined && closeFailure !== undefined) {
      throw new AggregateError([writeFailure, closeFailure], `evidence write and close both failed: ${path}`);
    }
    if (writeFailure !== undefined) throw writeFailure;
    if (closeFailure !== undefined) throw closeFailure;
    if (sha256 === undefined) throw new Error(`evidence write produced no digest: ${path}`);
    return sha256;
  }

  readText(path: string): string {
    return readFileSync(path, "utf8");
  }

  digest(path: string): string {
    return sha256File(path);
  }

  publish(actionRoot: string): void {
    if (!this.staging) throw new Error("evidence staging has not been created");
    const entry = this.directories.find((candidate) => candidate.path === this.staging);
    if (!entry) throw new Error(`evidence staging has no recorded identity: ${this.staging}`);
    checkJournalEntry(entry, "evidence publication");
    symlinkSync(relative(dirname(actionRoot), this.staging), actionRoot);
    this.published = true;
  }

  cleanup(): void {
    if (this.published || (!this.staging && !this.stagingParent)) return;
    const errors: unknown[] = [];
    const unowned = new Set<string>();
    for (const file of [...this.files].reverse()) {
      let owned = false;
      try {
        checkJournalEntry(file, "evidence cleanup");
        if (file.sha256 !== undefined && this.digest(file.path) !== file.sha256) {
          throw new Error(`evidence cleanup refuses a digest-changed journal file: ${file.path}`);
        }
        owned = true;
        this.unlink(file.path);
      } catch (error) {
        if (!owned) unowned.add(file.path);
        errors.push(error);
      }
    }
    for (const directory of [...this.directories].sort((left, right) => right.path.length - left.path.length)) {
      let owned = false;
      try {
        checkJournalEntry(directory, "evidence cleanup");
        owned = true;
        this.rmdir(directory.path);
      } catch (error) {
        if (!owned) unowned.add(directory.path);
        if (directory.path === this.stagingParent && isDirectoryNotEmpty(error)) continue;
        errors.push(error);
      }
    }
    if (errors.length > 0) {
      const remaining: string[] = [];
      for (const entry of [...this.files, ...this.directories]) {
        try {
          if (pathPresent(entry.path)) remaining.push(entry.path);
        } catch (error) {
          errors.push(error);
          remaining.push(`${entry.path} (status unknown)`);
        }
      }
      const message = `evidence cleanup remaining paths: ${remaining.join(", ") || "none"}; paths no longer owned: ${[...unowned].join(", ") || "none"}`;
      throw new AggregateError(errors, message);
    }
  }

  unlink(path: string): void {
    unlinkSync(path);
  }

  rmdir(path: string): void {
    rmdirSync(path);
  }

  releaseLock(path: string): void {
    if (!this.journaled) {
      rmSync(path, { force: true });
      return;
    }
    if (!this.lock || this.lock.path !== path) throw new Error(`action lock has no recorded identity: ${path}`);
    if (checkJournalEntry(this.lock, "action lock release", true)) unlinkSync(path);
    this.lock = undefined;
  }

  private requireWritablePath(path: string): void {
    if (!this.journaled) return;
    if (!this.staging) throw new Error("evidence staging has not been created");
    const relation = relative(this.staging, resolve(path));
    if (relation === ".." || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
      throw new Error(`journaled evidence write escapes staging: ${path}`);
    }
  }
}

function isDirectoryNotEmpty(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { readonly code?: unknown }).code;
  return code === "ENOTEMPTY" || code === "EEXIST";
}

export function createEvidenceWritePort(): EvidenceWritePort {
  return new FileEvidenceWritePort(true);
}

export const plainEvidenceWritePort: EvidenceWritePort = new FileEvidenceWritePort(false);

export function createActionBeginPort(): ActionBeginPort {
  return {
    evidence: createEvidenceWritePort(),
    run: <T>(_step: BeginActionStep, operation: () => T): T => operation(),
    runAsync: async <T>(_step: BeginActionStep, operation: () => Promise<T>): Promise<T> => await operation(),
  };
}

export interface BundleContext {
  readonly base: string;
  readonly bundlePath: string;
  readonly reportPath: string;
  readonly manifestPath: string;
  readonly regressionPath: string;
  readonly repository: string;
  readonly bundle: JsonObject;
  readonly report: JsonObject;
  readonly manifest: JsonObject;
  readonly regression: JsonObject;
}

export function object(value: unknown, path: string): JsonObject {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${path}: expected object`);
  return value as JsonObject;
}

export function array(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${path}: expected array`);
  return value;
}

export function text(value: unknown, path: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${path}: required nonempty string`);
  return value;
}

export function clone<T>(value: T): T {
  return structuredClone(value);
}

/** Canonical JSON of an action record; refuses undefined fields and non-finite numbers. */
export function canonical(value: unknown): string {
  return canonicalJson(value);
}

export function equal(left: unknown, right: unknown): boolean {
  return canonicalEqual(left, right);
}

export function frozenDetectorPolicyEqual(left: unknown, right: unknown): boolean {
  const normalize = (value: unknown): JsonObject => {
    const policy = clone(object(value, "detector run policy"));
    const publicSafety = object(policy.public_safety, "detector run policy public_safety");
    // This count is an observation of the compared repository object, not a
    // permission to add/remove a detector or narrow its scope.
    publicSafety.tracked_path_count = "object-relative";
    return policy;
  };
  return equal(normalize(left), normalize(right));
}

export function jsonBytes(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

export function digestBytes(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function readJson(path: string): JsonObject {
  return object(JSON.parse(readFileSync(path, "utf8")), path);
}

export function portablePath(base: string, absolute: string): string {
  return relative(base, absolute).split(sep).join("/");
}

export function resolveContained(base: string, candidate: unknown, label: string): string {
  const path = text(candidate, label);
  if (isAbsolute(path) || path.split(/[\\/]/).includes("..")) throw new Error(`${label}: must be bundle-relative`);
  const absolute = resolve(base, path);
  const relation = relative(base, absolute);
  if (relation === ".." || relation.startsWith(`..${sep}`) || isAbsolute(relation)) {
    throw new Error(`${label}: resolves outside the bundle directory`);
  }
  return absolute;
}

export function digestRef(base: string, path: string): JsonObject {
  const absolute = resolveContained(base, path, "evidence path");
  return { path, sha256: sha256File(absolute) };
}

export function writeEvidenceRecord(
  context: BundleContext,
  path: string,
  record: JsonObject,
): JsonObject {
  const absolute = resolveContained(context.base, path, "action evidence path");
  mkdirSync(dirname(absolute), { recursive: true, mode: 0o700 });
  writeFileSync(absolute, jsonBytes(record), { encoding: "utf8", mode: 0o600, flag: "wx" });
  return digestRef(context.base, path);
}

export function readBoundEvidenceRecord(context: BundleContext, rawRef: unknown, label: string): JsonObject {
  const ref = object(rawRef, label);
  const path = text(ref.path, `${label}.path`);
  const expected = text(ref.sha256, `${label}.sha256`);
  if (!HEX64.test(expected)) throw new Error(`${label}.sha256: required lowercase SHA-256`);
  const absolute = resolveContained(context.base, path, `${label}.path`);
  const actual = sha256File(absolute);
  if (actual !== expected) throw new Error(`${label}.sha256: digest mismatch`);
  return readJson(absolute);
}

export function readActionHygieneSnapshot(context: BundleContext, rawRef: unknown, label: string): ActionHygieneSnapshot {
  return readBoundEvidenceRecord(context, rawRef, label) as unknown as ActionHygieneSnapshot;
}

export function inferRepository(bundle: JsonObject, report: JsonObject): string {
  const readiness = object(bundle.successor_readiness, "$.successor_readiness");
  const topology = object(readiness.topology, "$.successor_readiness.topology");
  const worktrees = array(topology.worktrees, "$.successor_readiness.topology.worktrees").map((raw, index) => (
    object(raw, `$.successor_readiness.topology.worktrees[${index}]`)
  ));
  const repo = object(report.repo, "$.report.repo");
  const branch = repo.branch === "detached" ? "detached" : `refs/heads/${String(repo.branch)}`;
  const matching = worktrees.filter((row) => row.head === repo.commit && row.branch === branch);
  const candidates = matching.length === 1 ? matching : worktrees.filter((row) => row.head === repo.commit);
  if (candidates.length !== 1) {
    throw new Error(`cannot infer one live worktree from the bundle (found ${candidates.length}); prepare a bundle with an unambiguous current worktree`);
  }
  const path = realpathSync(resolve(text(candidates[0]?.path, "$.successor_readiness.topology.worktrees[].path")));
  if (!statSync(path).isDirectory()) throw new Error(`bundle worktree is not a directory: ${path}`);
  return path;
}

export function loadContext(bundleDirectory: string): BundleContext {
  const base = realpathSync(resolve(bundleDirectory));
  if (!statSync(base).isDirectory()) throw new Error(`bundle directory is not a directory: ${base}`);
  const bundlePath = join(base, "closure-bundle.json");
  const bundle = readJson(bundlePath);
  const reportRef = object(bundle.report, "$.report");
  const manifestRef = object(bundle.manifest, "$.manifest");
  const reportPath = resolveContained(base, reportRef.path, "$.report.path");
  const manifestPath = resolveContained(base, manifestRef.path, "$.manifest.path");
  const report = readJson(reportPath);
  const manifest = readJson(manifestPath);
  const regressionRef = object(object(report.regression_control, "$.report.regression_control").evidence_ref, "$.report.regression_control.evidence_ref");
  const regressionPath = resolveContained(base, regressionRef.path, "$.report.regression_control.evidence_ref.path");
  return {
    base,
    bundlePath,
    reportPath,
    manifestPath,
    regressionPath,
    repository: inferRepository(bundle, report),
    bundle,
    report,
    manifest,
    regression: readJson(regressionPath),
  };
}

export async function requireValidBundle(
  context: BundleContext,
  runtimeAttestation: FileRuntimeAttestationBinding,
  verifyLive: boolean,
): Promise<void> {
  const result = await validateBundleFile(context.bundlePath, {
    verifyLive,
    runtimeAttestation,
    ...(verifyLive ? { repoPath: context.repository } : {}),
  });
  if (!result.ok) throw new Error(`bundle validation failed:\n${result.errors.join("\n")}`);
}

export function lockPath(context: BundleContext): string {
  return join(context.base, ".mister-clean-action.lock.json");
}

export function lifecyclePath(context: BundleContext, id: string): string {
  return join(context.base, "action-evidence", id, "lifecycle.json");
}

export interface ExclusiveWriteOperations {
  write(descriptor: number, bytes: string): void;
  close(descriptor: number): void;
}

const defaultExclusiveWriteOperations: ExclusiveWriteOperations = {
  write: (descriptor, bytes) => writeFileSync(descriptor, bytes, "utf8"),
  close: closeSync,
};

export function writeExclusive(
  path: string,
  value: unknown,
  operations: ExclusiveWriteOperations = defaultExclusiveWriteOperations,
): EvidenceJournalEntry {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const descriptor = openSync(path, "wx", 0o600);
  const entry = journalEntry(path, "lock", fstatSync(descriptor));
  const failures: unknown[] = [];
  try {
    operations.write(descriptor, jsonBytes(value));
  } catch (error) {
    failures.push(error);
  }
  try {
    operations.close(descriptor);
  } catch (error) {
    failures.push(error);
  }
  if (failures.length === 0) return entry;
  try {
    if (checkJournalEntry(entry, "action lock cleanup", true)) unlinkSync(path);
  } catch (error) {
    throw new AggregateError([...failures, error], `action lock cleanup failed: ${path}`);
  }
  if (failures.length === 2) {
    throw new AggregateError(failures, `action lock write and close both failed: ${path}`);
  }
  throw failures[0];
}

export function replaceJson(path: string, value: unknown): void {
  const temporary = `${path}.tmp-${process.pid}-${randomUUID()}`;
  writeFileSync(temporary, jsonBytes(value), { encoding: "utf8", mode: 0o600, flag: "wx" });
  renameSync(temporary, path);
}

export async function transactionalWrite(
  context: BundleContext,
  values: {
    readonly report: JsonObject;
    readonly manifest: JsonObject;
    readonly regression?: JsonObject;
    readonly bundle: JsonObject;
    readonly sidecars?: readonly { readonly path: string; readonly value: JsonObject }[];
  },
  runtimeAttestation: FileRuntimeAttestationBinding,
): Promise<void> {
  const sidecars = values.sidecars ?? [];
  const paths = [
    context.reportPath,
    context.manifestPath,
    context.bundlePath,
    ...(values.regression ? [context.regressionPath] : []),
    ...sidecars.map((sidecar) => sidecar.path),
  ];
  if (new Set(paths).size !== paths.length) throw new Error("action transaction contains a duplicate output path");
  const backupDirectory = join(context.base, `.action-transaction-${randomUUID()}`);
  mkdirSync(backupDirectory, { recursive: true, mode: 0o700 });
  for (const path of paths) {
    resolveContained(context.base, portablePath(context.base, path), "action transaction output");
    copyFileSync(path, join(backupDirectory, portablePath(context.base, path).replaceAll("/", "__")));
  }
  try {
    if (values.regression) replaceJson(context.regressionPath, values.regression);
    replaceJson(context.reportPath, values.report);
    replaceJson(context.manifestPath, values.manifest);
    for (const sidecar of sidecars) replaceJson(sidecar.path, sidecar.value);
    replaceJson(context.bundlePath, values.bundle);
    const candidate = loadContext(context.base);
    await requireValidBundle(candidate, runtimeAttestation, true);
  } catch (error) {
    for (const path of paths) {
      const backup = join(backupDirectory, portablePath(context.base, path).replaceAll("/", "__"));
      const restore = `${path}.restore-${randomUUID()}`;
      copyFileSync(backup, restore);
      renameSync(restore, path);
    }
    throw error;
  } finally {
    rmSync(backupDirectory, { recursive: true, force: true });
  }
}

export function rehashBundle(bundle: JsonObject, report: JsonObject, manifest: JsonObject, base: string): JsonObject {
  const next = clone(bundle);
  const reportRef = object(next.report, "$.report");
  const manifestRef = object(next.manifest, "$.manifest");
  reportRef.sha256 = digestBytes(jsonBytes(report));
  manifestRef.sha256 = digestBytes(jsonBytes(manifest));
  // Paths are intentionally retained; action lifecycle never relocates the
  // canonical report or manifest.
  resolveContained(base, reportRef.path, "$.report.path");
  resolveContained(base, manifestRef.path, "$.manifest.path");
  return next;
}
