import { enumOf, field, type Field, type Kind } from "./eval-row.js";

export const CANARY_POLICY_SCHEMA_ID = "mister-clean.canary-policy/1";
export const CANARY_EVENT_SCHEMA_ID = "mister-clean.canary-event/1";
export const ATLAS_EXPORT_SCHEMA_ID = "model-atlas.export/1";
export const GENESIS_PREV_SHA256 = "0".repeat(64);

export const CANARY_OUTCOMES = ["pass", "drift", "stale", "inconclusive"] as const;
export const CANARY_STATES = ["qualified", "quarantined"] as const;
export const QUARANTINE_REASONS = ["never_qualified", "drift", "stale"] as const;
export const BREACH_CODES = [
  "missing_from_candidate",
  "fixture_mismatch",
  "accuracy_drop",
  "coverage_drop",
  "brier_rise",
  "ece_rise",
  "latency_p95_decision",
  "latency_p95_total",
  "route_unresolved",
  "route_superseded",
  "route_expired",
  "n_labeled_below_min_n",
] as const;

export type CanaryOutcome = (typeof CANARY_OUTCOMES)[number];
export type CanaryState = (typeof CANARY_STATES)[number];
export type QuarantineReason = (typeof QUARANTINE_REASONS)[number];
export type BreachCode = (typeof BREACH_CODES)[number];

export type CanaryProblemCode =
  | "C1_not_json"
  | "C1_schema"
  | "C1_unknown_key"
  | "C1_missing_key"
  | "C1_type"
  | "C2_evidence_invalid"
  | "C2_duplicate_route"
  | "C3_atlas_schema"
  | "C3_atlas_record"
  | "C4_ledger_line"
  | "C4_ledger_chain"
  | "C5_now_invalid"
  | "C5_now_regressed"
  | "C5_no_routes";

export interface CanaryProblem {
  readonly line: number | null;
  readonly path: string;
  readonly code: CanaryProblemCode;
  readonly detail: string;
}

export type CanaryResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly problems: readonly CanaryProblem[] };

export interface CanaryThresholds {
  readonly max_accuracy_drop: string;
  readonly max_coverage_drop: string;
  readonly max_brier_rise: string;
  readonly max_ece_rise: string;
  readonly max_latency_p95_ratio: string;
  readonly min_n: number;
}

export interface CanaryPolicy {
  readonly schema: typeof CANARY_POLICY_SCHEMA_ID;
  readonly fixture_source_sha256s: readonly string[];
  readonly thresholds: CanaryThresholds;
  readonly requalify_after: number;
}

export interface CanaryHarness {
  readonly id: string;
  readonly version: string;
}

export interface CanaryBreach {
  readonly code: BreachCode;
  readonly baseline: string | null;
  readonly candidate: string | null;
  readonly limit: string | null;
}

export interface CanaryEvent {
  readonly schema: typeof CANARY_EVENT_SCHEMA_ID;
  readonly route_key: string;
  readonly outcome: CanaryOutcome;
  readonly breaches: readonly CanaryBreach[];
  readonly state_before: CanaryState;
  readonly state_after: CanaryState;
  readonly quarantine_reason: QuarantineReason | null;
  readonly streak: number;
  readonly now: string;
  readonly atlas_route: string | null;
  readonly freshness_days: number | null;
  readonly last_verified: string | null;
  readonly baseline_harness: CanaryHarness | null;
  readonly candidate_harness: CanaryHarness | null;
  readonly baseline_sha256: string;
  readonly candidate_sha256: string;
  readonly atlas_sha256: string;
  readonly policy_sha256: string;
  readonly prev_sha256: string;
}

export interface CanaryRoute {
  readonly key: string;
  readonly source_sha256: string;
  readonly provider_id: string;
  readonly wire_id: string;
  readonly question_id: string;
  readonly harness: CanaryHarness;
  readonly n_labeled: number;
  readonly coverage: string;
  readonly accuracy: string | null;
  readonly brier: string | null;
  readonly ece: string | null;
  readonly latency_p95_decision: number | null;
  readonly latency_p95_total: number | null;
  readonly inputs: readonly string[];
}

export interface CanaryEvidence {
  readonly sha256: string;
  readonly routes: readonly CanaryRoute[];
}

export interface AtlasRoute {
  readonly id: string;
  readonly provider: string;
  readonly provider_model_id: string;
  readonly last_verified: string;
  readonly freshness_days: number;
  readonly status: string | null;
}

export interface CanaryAtlas {
  readonly sha256: string;
  readonly export_version: string;
  readonly routes: readonly AtlasRoute[];
}

export interface CanaryRouteStatus {
  readonly state: CanaryState;
  readonly streak: number;
  readonly quarantine_reason: QuarantineReason | null;
  readonly outcome: CanaryOutcome;
  readonly now: string;
}

export interface CanaryLedger {
  readonly events: readonly CanaryEvent[];
  readonly lastHash: string;
  readonly lastNow: string | null;
  readonly routes: ReadonlyMap<string, CanaryRouteStatus>;
}

export interface CanaryInputs {
  readonly policy: CanaryPolicy;
  readonly policy_sha256: string;
  readonly baseline: CanaryEvidence;
  readonly candidate: CanaryEvidence;
  readonly atlas: CanaryAtlas;
  readonly ledger: CanaryLedger;
  readonly now: string;
}

const TEXT: Kind = { type: "string" };
const DIGEST: Kind = { type: "sha256" };
const DECIMAL: Kind = { type: "decimal" };
const COUNT: Kind = { type: "integer", minimum: 0 };
const ATLAS_ROUTE_REF: Kind = { type: "pattern", pattern: "^model-atlas:[^@\\s]+@[^@\\s]+$", expected: "a model-atlas route ref model-atlas:<route id>@<export_version>" };

const POLICY_FIELDS: readonly Field[] = [
  field("schema", enumOf([CANARY_POLICY_SCHEMA_ID])),
  field("fixture_source_sha256s", { type: "array", items: DIGEST, minItems: 1 }),
  field("thresholds", {
    type: "object",
    fields: [
      field("max_accuracy_drop", DECIMAL),
      field("max_coverage_drop", DECIMAL),
      field("max_brier_rise", DECIMAL),
      field("max_ece_rise", DECIMAL),
      field("max_latency_p95_ratio", DECIMAL),
      field("min_n", { type: "integer", minimum: 1 }),
    ],
  }),
  field("requalify_after", { type: "integer", minimum: 1 }),
];

const HARNESS: Kind = { type: "object", fields: [field("id", TEXT), field("version", TEXT)] };

const EVENT_FIELDS: readonly Field[] = [
  field("schema", enumOf([CANARY_EVENT_SCHEMA_ID])),
  field("route_key", TEXT),
  field("outcome", enumOf(CANARY_OUTCOMES)),
  field("breaches", {
    type: "array",
    minItems: 0,
    items: {
      type: "object",
      fields: [field("code", enumOf(BREACH_CODES)), field("baseline", TEXT, true), field("candidate", TEXT, true), field("limit", TEXT, true)],
    },
  }),
  field("state_before", enumOf(CANARY_STATES)),
  field("state_after", enumOf(CANARY_STATES)),
  field("quarantine_reason", enumOf(QUARANTINE_REASONS), true),
  field("streak", COUNT),
  field("now", TEXT),
  field("atlas_route", ATLAS_ROUTE_REF, true),
  field("freshness_days", COUNT, true),
  field("last_verified", TEXT, true),
  field("baseline_harness", HARNESS, true),
  field("candidate_harness", HARNESS, true),
  field("baseline_sha256", DIGEST),
  field("candidate_sha256", DIGEST),
  field("atlas_sha256", DIGEST),
  field("policy_sha256", DIGEST),
  field("prev_sha256", DIGEST),
];

export function declaredCanaryFields(record: "policy" | "event"): readonly Field[] {
  return record === "policy" ? POLICY_FIELDS : EVENT_FIELDS;
}

const NOT_BUILT = "the drift canary is declared, not built";

export function parseCanaryPolicy(_text: string): CanaryResult<CanaryPolicy> {
  throw new Error(NOT_BUILT);
}

export function describeRouteKey(_key: string): string {
  throw new Error(NOT_BUILT);
}

export function readCanaryEvidence(_jsonl: Uint8Array, _sidecar: string | null): CanaryResult<CanaryEvidence> {
  throw new Error(NOT_BUILT);
}

export function readCanaryAtlas(_bytes: Uint8Array): CanaryResult<CanaryAtlas> {
  throw new Error(NOT_BUILT);
}

export function readCanaryLedger(_text: string): CanaryResult<CanaryLedger> {
  throw new Error(NOT_BUILT);
}

export function canaryEventLines(_events: readonly CanaryEvent[]): string {
  throw new Error(NOT_BUILT);
}

export function decideCanary(_inputs: CanaryInputs): CanaryResult<readonly CanaryEvent[]> {
  throw new Error(NOT_BUILT);
}
