import { canonicalSha256, sha256Bytes } from "./canonical-digest.js";
import { canonicalJson } from "./canonical-json.js";
import { groupOf, scaled, validateDecisionEvidenceFile, type AggregateRow, type DecisionRow } from "./decision-evidence.js";
import {
  CRLF_DETAIL,
  MISSING_FINAL_LF_DETAIL,
  NOT_CANONICAL_DETAIL,
  enumOf,
  field,
  inspectRecordLine,
  isRecord,
  splitLines,
  validateKind,
  type Field,
  type Kind,
  type ValueProblemRole,
} from "./eval-row.js";
import { formatTimestamp, timestampMillis } from "./timestamp.js";

export const CANARY_POLICY_SCHEMA_ID = "mister-clean.canary-policy/1";
export const CANARY_EVENT_SCHEMA_ID = "mister-clean.canary-event/1";
export const ATLAS_EXPORT_SCHEMA_IDS = ["model-atlas.export/1", "model-atlas.export/2"] as const;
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

const VALUE_CODES: Readonly<Record<ValueProblemRole, CanaryProblemCode>> = {
  wrong_type: "C1_type",
  bad_format: "C1_type",
  out_of_range: "C1_type",
  not_in_set: "C1_type",
  too_few_items: "C1_type",
  path_not_relative: "C1_type",
  unknown_key: "C1_unknown_key",
  missing_key: "C1_missing_key",
};

const MILLIS_PER_DAY = 86_400_000;

function failure<T>(...problems: CanaryProblem[]): CanaryResult<T> {
  return { ok: false, problems };
}

function success<T>(value: T): CanaryResult<T> {
  return { ok: true, value };
}

function typedProblems(value: unknown, fields: readonly Field[], line: number | null): CanaryProblem[] {
  const problems: CanaryProblem[] = [];
  validateKind(value, { type: "object", fields }, false, "$", (path, role, detail) => {
    problems.push({ line, path, code: VALUE_CODES[role], detail });
  });
  return problems;
}

export function parseCanaryPolicy(text: string): CanaryResult<CanaryPolicy> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return failure({ line: null, path: "$", code: "C1_not_json", detail: "the policy file is not valid JSON" });
  }
  if (!isRecord(parsed)) return failure({ line: null, path: "$", code: "C1_type", detail: "expected an object" });
  if (parsed.schema !== CANARY_POLICY_SCHEMA_ID) {
    return failure({ line: null, path: "$.schema", code: "C1_schema", detail: `expected ${CANARY_POLICY_SCHEMA_ID}` });
  }
  const problems = typedProblems(parsed, POLICY_FIELDS, null);
  return problems.length > 0 ? { ok: false, problems } : success(parsed as unknown as CanaryPolicy);
}

function routeKeyOf(group: Readonly<Record<string, unknown>>): string {
  const identity = group.identity as Readonly<Record<string, unknown>>;
  const kept = Object.fromEntries(Object.entries(identity).filter(([name]) => name !== "harness"));
  return canonicalJson({ ...group, identity: kept });
}

export function describeRouteKey(key: string): string {
  const group = JSON.parse(key) as { readonly identity: { readonly route: { readonly provider_id: string; readonly wire_id: string } }; readonly question_id: string; readonly cache_state: string };
  return `${group.identity.route.provider_id}/${group.identity.route.wire_id}#${group.question_id} cache=${group.cache_state}`;
}

export function readCanaryEvidence(jsonl: Uint8Array, sidecar: string | null): CanaryResult<CanaryEvidence> {
  const report = validateDecisionEvidenceFile(jsonl, sidecar);
  if (!report.valid || report.closed !== "sidecar_match") {
    const problems: CanaryProblem[] = report.problems.map((problem) => ({
      line: problem.line,
      path: problem.path,
      code: "C2_evidence_invalid",
      detail: `${problem.code}: ${problem.detail}`,
    }));
    if (problems.length === 0) problems.push({ line: null, path: "sidecar", code: "C2_evidence_invalid", detail: `expected a file closed by its sidecar, got ${report.closed}` });
    return { ok: false, problems };
  }
  const rows = new TextDecoder().decode(jsonl).split("\n").filter((line) => line.length > 0).map((line) => JSON.parse(line) as Record<string, unknown>);
  const inputs = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.record !== "decision") continue;
    const key = routeKeyOf(groupOf(row as unknown as DecisionRow));
    const members = inputs.get(key) ?? new Set<string>();
    members.add((row.question as { readonly input_sha256: string }).input_sha256);
    inputs.set(key, members);
  }
  const routes: CanaryRoute[] = [];
  for (const row of rows) {
    if (row.record !== "aggregate") continue;
    const aggregate = row as unknown as AggregateRow;
    const group = aggregate.group as Readonly<Record<string, unknown>>;
    const identity = group.identity as { readonly route: { readonly provider_id: string; readonly wire_id: string }; readonly harness: CanaryHarness };
    const key = routeKeyOf(group);
    routes.push({
      key,
      source_sha256: group.source_sha256 as string,
      provider_id: identity.route.provider_id,
      wire_id: identity.route.wire_id,
      question_id: group.question_id as string,
      harness: { id: identity.harness.id, version: identity.harness.version },
      n_labeled: aggregate.n_labeled,
      coverage: aggregate.coverage,
      accuracy: aggregate.accuracy,
      brier: aggregate.brier,
      ece: aggregate.ece === null ? null : aggregate.ece.value,
      latency_p95_decision: aggregate.latency_ms.decision.p95,
      latency_p95_total: aggregate.latency_ms.total.p95,
      inputs: [...(inputs.get(key) ?? [])].sort(),
    });
  }
  return success({ sha256: sha256Bytes(jsonl), routes });
}

function dayNumber(date: string): number | undefined {
  if (date.length !== 10) return undefined;
  const millis = timestampMillis(`${date}T00:00:00Z`, "utc_ns");
  return millis === undefined ? undefined : Math.floor(millis / MILLIS_PER_DAY);
}

interface Instant {
  readonly millis: number;
  readonly day: number;
  readonly date: string;
}

function instantOf(now: string): Instant | undefined {
  if (!now.endsWith("Z")) return undefined;
  const millis = timestampMillis(now, "utc_ns");
  if (millis === undefined) return undefined;
  return { millis, day: Math.floor(millis / MILLIS_PER_DAY), date: formatTimestamp(new Date(millis)).slice(0, 10) };
}

const RECORD_KINDS_WITH_WINDOW: ReadonlySet<string> = new Set(["card", "provider", "route"]);

export function readCanaryAtlas(bytes: Uint8Array): CanaryResult<CanaryAtlas> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return failure({ line: null, path: "$", code: "C3_atlas_schema", detail: "the atlas export is not valid JSON" });
  }
  if (!isRecord(parsed) || !(ATLAS_EXPORT_SCHEMA_IDS as readonly unknown[]).includes(parsed.schema)) {
    return failure({
      line: null,
      path: "$.schema",
      code: "C3_atlas_schema",
      detail: `expected one of ${ATLAS_EXPORT_SCHEMA_IDS.join(" or ")}, got ${JSON.stringify(isRecord(parsed) ? parsed.schema : parsed)}`,
    });
  }
  const exportVersion = parsed.export_version;
  if (typeof exportVersion !== "string" || exportVersion.length === 0) {
    return failure({ line: null, path: "$.export_version", code: "C3_atlas_schema", detail: "expected a non-empty export_version" });
  }
  if (!Array.isArray(parsed.records)) return failure({ line: null, path: "$.records", code: "C3_atlas_schema", detail: "expected an array of records" });
  const problems: CanaryProblem[] = [];
  const routes: AtlasRoute[] = [];
  parsed.records.forEach((record: unknown, index) => {
    if (!isRecord(record) || typeof record.kind !== "string" || !RECORD_KINDS_WITH_WINDOW.has(record.kind)) return;
    const id = typeof record.id === "string" && record.id.length > 0 ? record.id : `records[${index}]`;
    const flag = (detail: string): void => {
      problems.push({ line: null, path: `$.records[${index}]`, code: "C3_atlas_record", detail: `${record.kind} ${id}: ${detail}` });
    };
    const window = record.freshness_days;
    const verified = record.last_verified;
    const windowed = typeof window === "number" && Number.isSafeInteger(window) && window >= 0;
    const dated = typeof verified === "string" && dayNumber(verified) !== undefined;
    if (!windowed) flag("expected an integer freshness_days of at least 0");
    if (!dated) flag("expected a last_verified date YYYY-MM-DD");
    if (record.kind !== "route") return;
    const model = record.provider_model_id;
    const modelId = isRecord(model) ? model.value : undefined;
    if (typeof record.provider !== "string") flag("expected a provider string");
    if (typeof modelId !== "string") flag("expected provider_model_id.value to be a string");
    if (record.status !== undefined && typeof record.status !== "string") flag("expected status to be a string when present");
    if (windowed && dated && typeof record.provider === "string" && typeof modelId === "string" && (record.status === undefined || typeof record.status === "string")) {
      routes.push({
        id,
        provider: record.provider,
        provider_model_id: modelId,
        last_verified: verified,
        freshness_days: window,
        status: typeof record.status === "string" ? record.status : null,
      });
    }
  });
  if (problems.length > 0) return { ok: false, problems };
  return success({ sha256: sha256Bytes(bytes), export_version: exportVersion, routes });
}

function eventShapeProblems(record: Readonly<Record<string, unknown>>, line: number): CanaryProblem[] {
  if (record.schema !== CANARY_EVENT_SCHEMA_ID) {
    return [{ line, path: "$.schema", code: "C4_ledger_line", detail: `expected ${CANARY_EVENT_SCHEMA_ID}` }];
  }
  return typedProblems(record, EVENT_FIELDS, line).map((problem) => ({ ...problem, code: "C4_ledger_line" }));
}

export function readCanaryLedger(text: string): CanaryResult<CanaryLedger> {
  const split = splitLines(text);
  const problems: CanaryProblem[] = [];
  const events: CanaryEvent[] = [];
  const routes = new Map<string, CanaryRouteStatus>();
  let expectedPrev = GENESIS_PREV_SHA256;
  split.rows.forEach((row, index) => {
    const line = index + 1;
    const flag = (path: string, code: CanaryProblemCode, detail: string): void => {
      problems.push({ line, path, code, detail });
    };
    if (!split.finalLf && line === split.rows.length) flag("$", "C4_ledger_line", MISSING_FINAL_LF_DETAIL);
    if (row.endsWith("\r")) flag("$", "C4_ledger_line", CRLF_DETAIL);
    const hash = sha256Bytes(row);
    const previous = expectedPrev;
    expectedPrev = hash;
    const inspected = inspectRecordLine(row);
    if (inspected.fault !== undefined) {
      flag("$", "C4_ledger_line", inspected.fault.detail);
      return;
    }
    if (inspected.canonical !== row) flag("$", "C4_ledger_line", NOT_CANONICAL_DETAIL);
    const shape = eventShapeProblems(inspected.record, line);
    if (shape.length > 0) {
      problems.push(...shape);
      return;
    }
    const event = inspected.record as unknown as CanaryEvent;
    if (instantOf(event.now) === undefined) flag("$.now", "C4_ledger_line", "expected an RFC 3339 UTC timestamp ending in Z");
    if (event.prev_sha256 !== previous) flag("$.prev_sha256", "C4_ledger_chain", `expected ${previous}, got ${event.prev_sha256}`);
    events.push(event);
    routes.set(event.route_key, {
      state: event.state_after,
      streak: event.streak,
      quarantine_reason: event.quarantine_reason,
      outcome: event.outcome,
      now: event.now,
    });
  });
  if (problems.length > 0) return { ok: false, problems };
  return success({ events, lastHash: expectedPrev, lastNow: events.at(-1)?.now ?? null, routes });
}

export function canaryEventLines(events: readonly CanaryEvent[]): string {
  return events.map((event) => `${canonicalJson(event)}\n`).join("");
}

function breach(code: BreachCode, baseline: string | null, candidate: string | null, limit: string | null): CanaryBreach {
  return { code, baseline, candidate, limit };
}

function fingerprint(inputs: readonly string[]): string {
  return `${inputs.length}:${canonicalSha256(inputs)}`;
}

function atlasBreaches(route: CanaryRoute, atlas: CanaryAtlas, now: Instant): { readonly breaches: CanaryBreach[]; readonly matched: AtlasRoute | undefined } {
  const provider = `provider.${route.provider_id}`;
  const matches = atlas.routes.filter((entry) => entry.provider === provider && entry.provider_model_id === route.wire_id);
  const matched = matches.length === 1 ? matches[0] : undefined;
  if (matched === undefined) return { breaches: [breach("route_unresolved", null, String(matches.length), "1")], matched: undefined };
  const breaches: CanaryBreach[] = [];
  if (matched.status === "superseded") breaches.push(breach("route_superseded", null, matched.status, null));
  const age = now.day - (dayNumber(matched.last_verified) as number);
  if (age > matched.freshness_days) breaches.push(breach("route_expired", matched.last_verified, now.date, String(matched.freshness_days)));
  return { breaches, matched };
}

function driftBreaches(base: CanaryRoute, candidate: CanaryRoute | undefined, policy: CanaryPolicy): CanaryBreach[] {
  if (candidate === undefined) return [breach("missing_from_candidate", base.harness.version, null, null)];
  const limits = policy.thresholds;
  const breaches: CanaryBreach[] = [];
  const baseInputs = fingerprint(base.inputs);
  const candidateInputs = fingerprint(candidate.inputs);
  if (baseInputs !== candidateInputs) breaches.push(breach("fixture_mismatch", baseInputs, candidateInputs, null));
  const fell = (code: BreachCode, before: string | null, after: string | null, limit: string): void => {
    if (before !== null && after !== null && scaled(before) - scaled(after) > scaled(limit)) breaches.push(breach(code, before, after, limit));
  };
  const rose = (code: BreachCode, before: string | null, after: string | null, limit: string): void => {
    if (before !== null && after !== null && scaled(after) - scaled(before) > scaled(limit)) breaches.push(breach(code, before, after, limit));
  };
  const slower = (code: BreachCode, before: number | null, after: number | null): void => {
    if (before !== null && after !== null && BigInt(after) * scaled("1") > BigInt(before) * scaled(limits.max_latency_p95_ratio)) {
      breaches.push(breach(code, String(before), String(after), limits.max_latency_p95_ratio));
    }
  };
  fell("accuracy_drop", base.accuracy, candidate.accuracy, limits.max_accuracy_drop);
  fell("coverage_drop", base.coverage, candidate.coverage, limits.max_coverage_drop);
  rose("brier_rise", base.brier, candidate.brier, limits.max_brier_rise);
  rose("ece_rise", base.ece, candidate.ece, limits.max_ece_rise);
  slower("latency_p95_decision", base.latency_p95_decision, candidate.latency_p95_decision);
  slower("latency_p95_total", base.latency_p95_total, candidate.latency_p95_total);
  return breaches;
}

interface Standing {
  readonly state: CanaryState;
  readonly streak: number;
  readonly reason: QuarantineReason | null;
}

function nextStanding(before: Standing, outcome: CanaryOutcome, requalifyAfter: number): Standing {
  if (outcome === "stale" || outcome === "drift") return { state: "quarantined", streak: 0, reason: outcome };
  if (outcome === "inconclusive") return { state: before.state, streak: 0, reason: before.reason };
  const streak = before.state === "quarantined" ? before.streak + 1 : before.streak;
  const state: CanaryState = before.state === "qualified" || streak >= requalifyAfter ? "qualified" : "quarantined";
  return { state, streak, reason: state === "qualified" ? null : before.reason };
}

function indexRoutes(evidence: CanaryEvidence, pinned: ReadonlySet<string>, label: string): CanaryResult<ReadonlyMap<string, CanaryRoute>> {
  const keyed = new Map<string, CanaryRoute>();
  const problems: CanaryProblem[] = [];
  for (const route of evidence.routes) {
    if (!pinned.has(route.source_sha256)) continue;
    const seen = keyed.get(route.key);
    if (seen !== undefined) {
      problems.push({
        line: null,
        path: `$.${label}`,
        code: "C2_duplicate_route",
        detail: `${describeRouteKey(route.key)} appears under harness versions ${seen.harness.version} and ${route.harness.version}; a route key must be unique in one file`,
      });
    } else {
      keyed.set(route.key, route);
    }
  }
  return problems.length > 0 ? { ok: false, problems } : success(keyed);
}

export function decideCanary(inputs: CanaryInputs): CanaryResult<readonly CanaryEvent[]> {
  const now = instantOf(inputs.now);
  if (now === undefined) {
    return failure({ line: null, path: "--now", code: "C5_now_invalid", detail: `expected an RFC 3339 UTC timestamp ending in Z, got ${inputs.now}` });
  }
  const last = inputs.ledger.lastNow === null ? undefined : instantOf(inputs.ledger.lastNow);
  if (last !== undefined && now.millis < last.millis) {
    return failure({ line: null, path: "--now", code: "C5_now_regressed", detail: `${inputs.now} is earlier than the last ledger event at ${inputs.ledger.lastNow}` });
  }
  const pinned = new Set(inputs.policy.fixture_source_sha256s);
  const baseline = indexRoutes(inputs.baseline, pinned, "baseline");
  const candidate = indexRoutes(inputs.candidate, pinned, "candidate");
  if (!baseline.ok || !candidate.ok) {
    return { ok: false, problems: [...(baseline.ok ? [] : baseline.problems), ...(candidate.ok ? [] : candidate.problems)] };
  }
  const keys = [...baseline.value.keys()].sort();
  if (keys.length === 0) {
    return failure({ line: null, path: "$.baseline", code: "C5_no_routes", detail: "no baseline route belongs to a fixture in fixture_source_sha256s" });
  }
  const events: CanaryEvent[] = [];
  let prev = inputs.ledger.lastHash;
  for (const key of keys) {
    const base = baseline.value.get(key) as CanaryRoute;
    const cand = candidate.value.get(key);
    const resolved = atlasBreaches(base, inputs.atlas, now);
    const drift = driftBreaches(base, cand, inputs.policy);
    const thin = cand === undefined ? [] : base.n_labeled < inputs.policy.thresholds.min_n || cand.n_labeled < inputs.policy.thresholds.min_n
      ? [breach("n_labeled_below_min_n", String(base.n_labeled), String(cand.n_labeled), String(inputs.policy.thresholds.min_n))]
      : [];
    const outcome: CanaryOutcome = resolved.breaches.length > 0 ? "stale" : drift.length > 0 ? "drift" : thin.length > 0 ? "inconclusive" : "pass";
    const history = inputs.ledger.routes.get(key);
    const before: Standing = history === undefined
      ? { state: "quarantined", streak: 0, reason: "never_qualified" }
      : { state: history.state, streak: history.streak, reason: history.quarantine_reason };
    const after = nextStanding(before, outcome, inputs.policy.requalify_after);
    const event: CanaryEvent = {
      schema: CANARY_EVENT_SCHEMA_ID,
      route_key: key,
      outcome,
      breaches: [...resolved.breaches, ...drift, ...thin],
      state_before: before.state,
      state_after: after.state,
      quarantine_reason: after.reason,
      streak: after.streak,
      now: inputs.now,
      atlas_route: resolved.matched === undefined ? null : `model-atlas:${resolved.matched.id}@${inputs.atlas.export_version}`,
      freshness_days: resolved.matched === undefined ? null : resolved.matched.freshness_days,
      last_verified: resolved.matched === undefined ? null : resolved.matched.last_verified,
      baseline_harness: base.harness,
      candidate_harness: cand === undefined ? null : cand.harness,
      baseline_sha256: inputs.baseline.sha256,
      candidate_sha256: inputs.candidate.sha256,
      atlas_sha256: inputs.atlas.sha256,
      policy_sha256: inputs.policy_sha256,
      prev_sha256: prev,
    };
    prev = sha256Bytes(canonicalJson(event));
    events.push(event);
  }
  return success(events);
}
