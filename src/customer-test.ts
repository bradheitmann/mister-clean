export const CUSTOMER_TEST_TMP_PREFIX = "mister-clean-customer-test-";

export interface CustomerTestProblem {
  readonly path: string;
  readonly code: string;
  readonly detail: string;
}

export interface CustomerTestValidation {
  readonly valid: boolean;
  readonly problems: readonly CustomerTestProblem[];
}

export interface CustomerTestContext {
  readonly directoryName: string;
  readonly present: (path: string, type: "file" | "directory") => boolean;
}

export interface CustomerTestManifest {
  readonly id: string;
  readonly focus: string;
  readonly artifact: { readonly name: string; readonly version: string; readonly sha256: string; readonly fetch: string };
  readonly fixture: string | null;
  readonly run: {
    readonly argv: readonly string[];
    readonly cwd: string;
    readonly timeout_s: number;
    readonly env: Readonly<Record<string, string>>;
  };
  readonly mutants: readonly { readonly ref: string }[];
}

export type PatchOutcome =
  | { readonly applied: true; readonly bytes: Uint8Array }
  | { readonly applied: false; readonly reason: string };

export interface PlannedRun {
  readonly directory: string;
  readonly artifactPath: string;
  readonly bytes: Uint8Array;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

export interface PlannedMutant {
  readonly ref: string;
  readonly run: PlannedRun | null;
  readonly reason: string | null;
}

export interface RunPlan {
  readonly refusal: "pinned_sha_mismatch" | "mutant_not_applicable" | null;
  readonly pinned: PlannedRun | null;
  readonly current: PlannedRun | null;
  readonly neutralControl: PlannedRun | null;
  readonly mutants: readonly PlannedMutant[];
}

export interface PlanInput {
  readonly manifest: CustomerTestManifest;
  readonly consumerRoot: string;
  readonly pinnedBytes: Uint8Array;
  readonly currentBytes: Uint8Array | null;
  readonly currentName: string;
  readonly patches: ReadonlyMap<string, string>;
  readonly workRoot: string;
  readonly environment: { readonly PATH: string; readonly HOME: string };
}

export interface CustomerTestResult {
  readonly schema: string;
  readonly id: string;
  readonly consumer_commit: string;
  readonly upstream_commit: string;
  readonly current_path: string;
  readonly pass_pinned: boolean;
  readonly pass_current: boolean;
  readonly neutral_control_pass: boolean;
  readonly mutants: readonly { readonly ref: string; readonly red: boolean; readonly exit: number | null }[];
  readonly exit: {
    readonly pinned: number | null;
    readonly current: number | null;
    readonly neutral_control: number | null;
  };
  readonly duration_ms: number;
  readonly refusal: string | null;
  readonly pass: boolean;
}

export interface CustomerTestReport {
  readonly results: readonly CustomerTestResult[];
  readonly summary: {
    readonly schema: string;
    readonly tests: number;
    readonly passed: number;
    readonly failed: number;
    readonly refused: number;
  };
}

export interface RunCustomerTestsOptions {
  readonly consumer: string;
  readonly upstream: string;
  readonly manifestPaths: readonly string[];
  readonly currentPath: string | null;
  readonly environment: { readonly PATH: string; readonly HOME: string };
  readonly clock?: () => number;
}

const NOT_IMPLEMENTED = "customer-test is declared and not yet implemented";

export function validateCustomerTestManifest(_value: unknown, _context: CustomerTestContext): CustomerTestValidation {
  throw new Error(NOT_IMPLEMENTED);
}

export function parseCustomerTestManifest(_value: unknown): CustomerTestManifest {
  throw new Error(NOT_IMPLEMENTED);
}

export function presenceIn(_root: string): CustomerTestContext["present"] {
  throw new Error(NOT_IMPLEMENTED);
}

export function applyUnifiedDiff(_target: Uint8Array, _patchText: string): PatchOutcome {
  throw new Error(NOT_IMPLEMENTED);
}

export function planCustomerTestRuns(_input: PlanInput): RunPlan {
  throw new Error(NOT_IMPLEMENTED);
}

export function runCustomerTests(_options: RunCustomerTestsOptions): Promise<CustomerTestReport> {
  return Promise.reject(new Error(NOT_IMPLEMENTED));
}
