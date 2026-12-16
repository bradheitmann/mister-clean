import { canonicalSha256, sha256Bytes } from "./canonical-digest.js";
import { canonicalJson } from "./canonical-json.js";
import { isTimestamp, timestampMillis } from "./timestamp.js";

export const EVAL_ROW_VERSIONS = ["1", "2", "3", "4"] as const;
export type EvalRowVersion = (typeof EVAL_ROW_VERSIONS)[number];

export const EVAL_ROW_SCHEMA_IDS: Readonly<Record<EvalRowVersion, string>> = {
  "1": "mister-clean.eval-row/1",
  "2": "mister-clean.eval-row/2",
  "3": "mister-clean.eval-row/3",
  "4": "mister-clean.eval-row/4",
};

const NOT_STARTED_VERSIONS: ReadonlySet<EvalRowVersion> = new Set<EvalRowVersion>(["2", "3", "4"]);
const EXECUTION_VERSIONS: ReadonlySet<EvalRowVersion> = new Set<EvalRowVersion>(["3", "4"]);

export const TASK_KINDS = ["writer", "judge", "other"] as const;
export const IDENTITY_SOURCES = ["route_response", "harness_log", "config", "pane_title"] as const;
export const DATA_RETENTIONS = ["may_retain_or_train", "no_train", "unknown"] as const;
export const SELECTIONS = ["cheapest_accepted", "best_unaccepted"] as const;
export const EXHAUSTION_KINDS = ["none", "context", "output_tokens", "time", "rate_limit", "credit", "other"] as const;
export const TOKENS_SOURCES = ["route_usage", "harness_log", "none"] as const;
export const TOKENS_SOURCES_V4 = ["route_usage", "harness_log", "server_log", "none"] as const;

const MEASURED_TOKENS_SOURCES: Readonly<Record<EvalRowVersion, ReadonlySet<string>>> = {
  "1": new Set<string>(),
  "2": new Set<string>(),
  "3": new Set<string>(["route_usage", "harness_log"]),
  "4": new Set<string>(["route_usage", "harness_log", "server_log"]),
};
export const COST_SOURCES = ["route_reported", "computed_from_price", "free", "unpriced"] as const;
export const TIERS = ["system_one", "specialised", "cheap_generalist", "frontier", "tailored"] as const;
export const TIER_REGISTRY_VERSIONS = ["tier-drop.registry/1", "tier-drop.registry/2"] as const;
export const EVIDENCE_KINDS = ["harness_log", "answer", "gate_receipt", "judge_input"] as const;
export const NOT_STARTED_KINDS = ["host_probe", "host_caps", "host_family_rule", "seat_start", "other"] as const;

const GATE_OUTCOMES_V2 = ["accepted", "rejected", "not_judged", "error", "not_started"] as const;

export const GATE_OUTCOMES: Readonly<Record<EvalRowVersion, readonly string[]>> = {
  "1": ["accepted", "rejected", "not_judged", "error"],
  "2": GATE_OUTCOMES_V2,
  "3": GATE_OUTCOMES_V2,
  "4": GATE_OUTCOMES_V2,
};

export const PHASE_SCOUT_LABEL_PREFIX = "isolated phase, stand-in inputs";

export const SHA256_PATTERN = "^[0-9a-f]{64}$";
export const GIT_COMMIT_PATTERN = "^[0-9a-f]{40}$";
export const DECIMAL_PATTERN = "^(0|[1-9][0-9]*)(\\.[0-9]{1,8})?$";
export const SIGNED_DECIMAL_PATTERN = "^-?(0|[1-9][0-9]*)(\\.[0-9]{1,8})?$";
export const TIMESTAMP_SHAPE_PATTERN = "^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z$";
export const RELATIVE_PATH_FORBIDDEN_PATTERNS = [
  "^[/\\\\~]",
  "^[A-Za-z][A-Za-z0-9+.-]*:",
  "(^|[/\\\\])\\.\\.([/\\\\]|$)",
] as const;

const SHA256 = new RegExp(SHA256_PATTERN, "u");
const GIT_COMMIT = new RegExp(GIT_COMMIT_PATTERN, "u");
const DECIMAL = new RegExp(DECIMAL_PATTERN, "u");
const SIGNED_DECIMAL = new RegExp(SIGNED_DECIMAL_PATTERN, "u");
const FORBIDDEN_PATHS = RELATIVE_PATH_FORBIDDEN_PATTERNS.map((pattern) => new RegExp(pattern, "u"));

export type Kind =
  | { readonly type: "string" }
  | { readonly type: "sha256" }
  | { readonly type: "git_commit" }
  | { readonly type: "timestamp" }
  | { readonly type: "decimal" }
  | { readonly type: "signed_decimal" }
  | { readonly type: "pattern"; readonly pattern: string; readonly expected: string }
  | { readonly type: "relative_path" }
  | { readonly type: "boolean" }
  | { readonly type: "true" }
  | { readonly type: "integer"; readonly minimum?: number }
  | { readonly type: "enum"; readonly values: readonly string[] }
  | { readonly type: "object"; readonly fields: readonly Field[] }
  | { readonly type: "array"; readonly items: Kind; readonly minItems: number; readonly nullableItems?: boolean };

export interface Field {
  readonly name: string;
  readonly kind: Kind;
  readonly nullable: boolean;
}

export function field(name: string, kind: Kind, nullable = false): Field {
  return { name, kind, nullable };
}

export function enumOf(values: readonly string[]): Kind {
  return { type: "enum", values };
}

const TEXT: Kind = { type: "string" };
const DIGEST: Kind = { type: "sha256" };
const PATH: Kind = { type: "relative_path" };
const COUNT: Kind = { type: "integer", minimum: 0 };

const EVIDENCE_REFERENCE: Kind = {
  type: "object",
  fields: [field("path", PATH), field("sha256", DIGEST)],
};

const FIELDS_V1: readonly Field[] = [
  field("schema", enumOf([EVAL_ROW_SCHEMA_IDS["1"]])),
  field("row_id", DIGEST),
  field("emitted_at", { type: "timestamp" }),
  field("emitter", { type: "object", fields: [field("repo", TEXT), field("commit", { type: "git_commit" })] }),
  field("run_id", TEXT),
  field("lineage_id", TEXT),
  field("task_id", TEXT),
  field("task_kind", enumOf(TASK_KINDS)),
  field("input_sha256", DIGEST),
  field("attempt", { type: "integer", minimum: 1 }),
  field("harness", TEXT),
  field("harness_version", TEXT, true),
  field("model_requested", TEXT),
  field("model_served", TEXT, true),
  field("route", TEXT),
  field("serving_provider", TEXT, true),
  field("identity_source", enumOf(IDENTITY_SOURCES)),
  field("reasoning", TEXT),
  field("reasoning_param", TEXT, true),
  field("free_route", { type: "boolean" }),
  field("data_retention", enumOf(DATA_RETENTIONS)),
  field("gate_outcome", enumOf(GATE_OUTCOMES["1"])),
  field("gate_receipt", EVIDENCE_REFERENCE, true),
  field("selection", enumOf(SELECTIONS), true),
  field("finding_classes", {
    type: "array",
    minItems: 0,
    items: {
      type: "object",
      fields: [field("class", TEXT), field("count", { type: "integer", minimum: 1 }), field("blocking", { type: "boolean" })],
    },
  }),
  field("exhaustion", {
    type: "object",
    fields: [field("exhausted", { type: "boolean" }), field("kind", enumOf(EXHAUSTION_KINDS)), field("detail", TEXT, true)],
  }),
  field("started_at", { type: "timestamp" }),
  field("finished_at", { type: "timestamp" }),
  field("wall_time_ms", COUNT),
  field("tokens", {
    type: "object",
    fields: [field("input", COUNT, true), field("output", COUNT, true), field("reasoning", COUNT, true), field("cached_input", COUNT, true)],
  }),
  field("tokens_source", enumOf(TOKENS_SOURCES)),
  field("cost_usd", { type: "decimal" }, true),
  field("cost_source", enumOf(COST_SOURCES)),
  field(
    "price_ref",
    {
      type: "object",
      fields: [field("export_version", TEXT), field("export_sha256", DIGEST), field("record", TEXT), field("stale", { type: "true" }, true)],
    },
    true,
  ),
  field("model_ref", TEXT, true),
  field("route_ref", TEXT, true),
  field("tier", enumOf(TIERS), true),
  field(
    "tier_registry",
    {
      type: "object",
      fields: [field("schema_version", enumOf(TIER_REGISTRY_VERSIONS)), field("sha256", DIGEST), field("model_id", TEXT)],
    },
    true,
  ),
  field("evidence", {
    type: "array",
    minItems: 1,
    items: { type: "object", fields: [field("kind", enumOf(EVIDENCE_KINDS)), field("path", PATH), field("sha256", DIGEST)] },
  }),
];

const VERSION_2_REPLACEMENTS: readonly Field[] = [
  field("schema", enumOf([EVAL_ROW_SCHEMA_IDS["2"]])),
  field("gate_outcome", enumOf(GATE_OUTCOMES["2"])),
];

const VERSION_2_ADDITIONS: readonly Field[] = [
  field(
    "not_started",
    {
      type: "object",
      fields: [
        field("kind", enumOf(NOT_STARTED_KINDS)),
        field("detail", TEXT),
        field("operation_record", EVIDENCE_REFERENCE, true),
      ],
    },
    true,
  ),
  field("label", TEXT, true),
];

const FIELDS_V2: readonly Field[] = [
  ...FIELDS_V1.map((base) => VERSION_2_REPLACEMENTS.find((replacement) => replacement.name === base.name) ?? base),
  ...VERSION_2_ADDITIONS,
];

const VERSION_3_REPLACEMENTS: readonly Field[] = [field("schema", enumOf([EVAL_ROW_SCHEMA_IDS["3"]]))];

const VERSION_3_ADDITIONS: readonly Field[] = [
  field("execution", { type: "object", fields: [field("exit_code", { type: "integer" }, true)] }),
  field("artifact", { type: "object", fields: [field("checks_passed", COUNT), field("checks_total", COUNT)] }, true),
];

const FIELDS_V3: readonly Field[] = [
  ...FIELDS_V2.map((base) => VERSION_3_REPLACEMENTS.find((replacement) => replacement.name === base.name) ?? base),
  ...VERSION_3_ADDITIONS,
];

const VERSION_4_REPLACEMENTS: readonly Field[] = [
  field("schema", enumOf([EVAL_ROW_SCHEMA_IDS["4"]])),
  field("tokens_source", enumOf(TOKENS_SOURCES_V4)),
];

const DECLARATIONS: Readonly<Record<EvalRowVersion, readonly Field[]>> = {
  "1": FIELDS_V1,
  "2": FIELDS_V2,
  "3": FIELDS_V3,
  "4": FIELDS_V3.map((base) => VERSION_4_REPLACEMENTS.find((replacement) => replacement.name === base.name) ?? base),
};

export function declaredFields(version: EvalRowVersion): readonly Field[] {
  return DECLARATIONS[version];
}

export const EVAL_ROW_CLOSED_STATES = ["sidecar_match", "sidecar_mismatch", "sidecar_missing", "unclosed"] as const;
export type EvalRowClosedState = (typeof EVAL_ROW_CLOSED_STATES)[number];

export type EvalRowProblemCode =
  | "R1_schema_value"
  | "R2_unknown_key"
  | "R3_missing_key"
  | "R4_wrong_type"
  | "R4_bad_format"
  | "R4_out_of_range"
  | "R5_not_in_set"
  | "R6_row_id_mismatch"
  | "R7_gate_receipt_dependency"
  | "R7_price_ref_required"
  | "R7_cost_free_not_zero"
  | "R7_cost_unpriced_not_null"
  | "R7_tier_registry_dependency"
  | "R7_finding_classes_unsorted"
  | "R7_finding_classes_repeated"
  | "R7_not_run_shape"
  | "R7_finished_before_started"
  | "R7_wall_time_mismatch"
  | "R7_too_few_items"
  | "R7_path_not_relative"
  | "R8_not_started_dependency"
  | "R8_not_started_selection"
  | "R8_not_started_findings"
  | "R8_label_accepted"
  | "R9_invalid_utf8"
  | "R9_not_json"
  | "R9_blank_line"
  | "R9_crlf"
  | "R9_missing_final_lf"
  | "R9_not_canonical"
  | "R9_duplicate_row_id"
  | "R10_sidecar_missing"
  | "R10_sidecar_malformed"
  | "R10_sidecar_mismatch"
  | "R11_exhausted_accepted"
  | "R11_nonzero_exit_accepted"
  | "R11_accepted_without_clean_exit"
  | "R12_artifact_counts"
  | "R12_not_started_execution"
  | "R13_measured_output_tokens_null";

export interface EvalRowProblem {
  readonly line: number | null;
  readonly path: string;
  readonly code: EvalRowProblemCode;
  readonly detail: string;
}

export interface EvalRowReport {
  readonly valid: boolean;
  readonly closed: EvalRowClosedState;
  readonly lines: number;
  readonly versions: Readonly<Record<EvalRowVersion, number>>;
  readonly problems: readonly EvalRowProblem[];
  readonly summary: {
    readonly results: number;
    readonly not_started: number;
    readonly by_gate_outcome: Readonly<Record<string, number>>;
  };
}

export interface EvalRowValidateOptions {
  readonly allowUnclosed?: boolean;
}

export type Row = Readonly<Record<string, unknown>>;
type Report = (path: string, code: EvalRowProblemCode, detail: string) => void;

export function isRecord(value: unknown): value is Row {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function typeName(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "array" : typeof value;
}

export function shown(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 48 ? `${text.slice(0, 45)}...` : text;
}

function stringField(row: Row, key: string): string | undefined {
  const value = row[key];
  return typeof value === "string" ? value : undefined;
}

function versionOf(schema: unknown): EvalRowVersion | undefined {
  return EVAL_ROW_VERSIONS.find((version) => EVAL_ROW_SCHEMA_IDS[version] === schema);
}

function expectation(kind: Kind): string {
  switch (kind.type) {
    case "string": return "a string";
    case "sha256": return "a string of 64 lowercase hex digits";
    case "git_commit": return "a string of 40 lowercase hex digits";
    case "timestamp": return "a UTC timestamp YYYY-MM-DDTHH:MM:SS.sssZ";
    case "decimal": return "a decimal string with at most 8 places";
    case "signed_decimal": return "a decimal string with at most 8 places and an optional leading minus";
    case "pattern": return kind.expected;
    case "relative_path": return "a relative path string";
    case "boolean": return "a boolean";
    case "true": return "true or null";
    case "integer": return kind.minimum === undefined ? "an integer" : `an integer of at least ${kind.minimum}`;
    case "enum": return `one of ${kind.values.join(", ")}`;
    case "object": return "an object";
    case "array": return "an array";
  }
}

export type ValueProblemRole =
  | "wrong_type"
  | "bad_format"
  | "out_of_range"
  | "not_in_set"
  | "too_few_items"
  | "path_not_relative"
  | "unknown_key"
  | "missing_key";

export type ValueEmit = (path: string, role: ValueProblemRole, detail: string) => void;

const EVAL_ROW_VALUE_CODES: Readonly<Record<ValueProblemRole, EvalRowProblemCode>> = {
  wrong_type: "R4_wrong_type",
  bad_format: "R4_bad_format",
  out_of_range: "R4_out_of_range",
  not_in_set: "R5_not_in_set",
  too_few_items: "R7_too_few_items",
  path_not_relative: "R7_path_not_relative",
  unknown_key: "R2_unknown_key",
  missing_key: "R3_missing_key",
};

function validateString(value: unknown, kind: Kind, path: string, emit: ValueEmit, accept: (text: string) => boolean): void {
  if (typeof value !== "string") {
    emit(path, "wrong_type", `expected ${expectation(kind)}, got ${typeName(value)}`);
  } else if (!accept(value)) {
    emit(path, "bad_format", `expected ${expectation(kind)}, got ${shown(value)}`);
  }
}

export function validateKind(value: unknown, kind: Kind, nullable: boolean, path: string, emit: ValueEmit): void {
  if (value === null) {
    if (!nullable) emit(path, "wrong_type", `expected ${expectation(kind)}, got null`);
    return;
  }
  switch (kind.type) {
    case "string":
      if (typeof value !== "string") emit(path, "wrong_type", `expected a string, got ${typeName(value)}`);
      return;
    case "sha256":
      validateString(value, kind, path, emit, (text) => SHA256.test(text));
      return;
    case "git_commit":
      validateString(value, kind, path, emit, (text) => GIT_COMMIT.test(text));
      return;
    case "timestamp":
      validateString(value, kind, path, emit, (text) => isTimestamp(text, "canonical_utc"));
      return;
    case "decimal":
      validateString(value, kind, path, emit, (text) => DECIMAL.test(text));
      return;
    case "signed_decimal":
      validateString(value, kind, path, emit, (text) => SIGNED_DECIMAL.test(text));
      return;
    case "pattern": {
      const accepted = new RegExp(kind.pattern, "u");
      validateString(value, kind, path, emit, (text) => accepted.test(text));
      return;
    }
    case "relative_path":
      if (typeof value !== "string") emit(path, "wrong_type", `expected a string, got ${typeName(value)}`);
      else if (value.length === 0 || FORBIDDEN_PATHS.some((forbidden) => forbidden.test(value))) {
        emit(path, "path_not_relative", "a path must be non-empty, relative to the run folder, and have no .. segment");
      }
      return;
    case "boolean":
      if (typeof value !== "boolean") emit(path, "wrong_type", `expected a boolean, got ${typeName(value)}`);
      return;
    case "true":
      if (typeof value !== "boolean") emit(path, "wrong_type", `expected true or null, got ${typeName(value)}`);
      else if (!value) emit(path, "bad_format", "expected true or null, got false");
      return;
    case "integer":
      if (typeof value !== "number" || !Number.isSafeInteger(value)) {
        emit(path, "wrong_type", `expected an integer, got ${typeof value === "number" ? shown(value) : typeName(value)}`);
      } else if (kind.minimum !== undefined && value < kind.minimum) {
        emit(path, "out_of_range", `expected ${expectation(kind)}, got ${value}`);
      }
      return;
    case "enum":
      if (typeof value !== "string") emit(path, "wrong_type", `expected a string, got ${typeName(value)}`);
      else if (!kind.values.includes(value)) emit(path, "not_in_set", `expected ${expectation(kind)}, got ${shown(value)}`);
      return;
    case "object": {
      if (!isRecord(value)) {
        emit(path, "wrong_type", `expected an object, got ${typeName(value)}`);
        return;
      }
      const declared = new Set(kind.fields.map((entry) => entry.name));
      for (const key of Object.keys(value)) {
        if (!declared.has(key)) emit(`${path}.${key}`, "unknown_key", "key is not declared for this version");
      }
      for (const entry of kind.fields) {
        const entryPath = `${path}.${entry.name}`;
        if (!Object.hasOwn(value, entry.name)) {
          emit(entryPath, "missing_key", entry.nullable ? "required key is absent; a nullable key carries null" : "required key is absent");
        } else {
          validateKind(value[entry.name], entry.kind, entry.nullable, entryPath, emit);
        }
      }
      return;
    }
    case "array":
      if (!Array.isArray(value)) {
        emit(path, "wrong_type", `expected an array, got ${typeName(value)}`);
        return;
      }
      if (value.length < kind.minItems) emit(path, "too_few_items", `expected at least ${kind.minItems} entries, got ${value.length}`);
      value.forEach((item: unknown, index) => validateKind(item, kind.items, kind.nullableItems === true, `${path}[${index}]`, emit));
      return;
  }
}

function validateValue(value: unknown, kind: Kind, nullable: boolean, path: string, report: Report): void {
  validateKind(value, kind, nullable, path, (entryPath, role, detail) => report(entryPath, EVAL_ROW_VALUE_CODES[role], detail));
}

const ID_STRING_KEYS = ["run_id", "lineage_id", "task_id", "harness", "model_requested", "route", "reasoning"] as const;

export function computeEvalRowId(row: Row): string | undefined {
  const parts: Record<string, string | number> = {};
  for (const key of ID_STRING_KEYS) {
    const value = row[key];
    if (typeof value !== "string") return undefined;
    parts[key] = value;
  }
  const attempt = row.attempt;
  if (typeof attempt !== "number" || !Number.isSafeInteger(attempt)) return undefined;
  parts.attempt = attempt;
  try {
    return canonicalSha256(parts);
  } catch {
    return undefined;
  }
}

function wholeCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function checkExecution(row: Row, version: EvalRowVersion, outcome: string | undefined, report: Report): void {
  const accepted = outcome === "accepted";
  const notStarted = outcome === "not_started";
  const execution = row.execution;
  const exitCode = isRecord(execution) && Object.hasOwn(execution, "exit_code") ? execution.exit_code : undefined;
  const exitCodeIsInteger = typeof exitCode === "number" && Number.isSafeInteger(exitCode);

  if (accepted && exitCodeIsInteger && exitCode !== 0) {
    report("$.execution.exit_code", "R11_nonzero_exit_accepted", `a run that exited ${exitCode} is never accepted`);
  }
  if (accepted && exitCode === null) {
    report("$.execution.exit_code", "R11_accepted_without_clean_exit", "an accepted row needs exit_code 0, got null");
  }

  const artifact = row.artifact;
  if (isRecord(artifact) && wholeCount(artifact.checks_passed) && wholeCount(artifact.checks_total) && artifact.checks_passed > artifact.checks_total) {
    report("$.artifact.checks_passed", "R12_artifact_counts", `checks_passed ${artifact.checks_passed} exceeds checks_total ${artifact.checks_total}`);
  }

  if (notStarted) {
    if (exitCode !== undefined && exitCode !== null) {
      report("$.execution", "R12_not_started_execution", "a not_started row carries exit_code null");
    }
    if (Object.hasOwn(row, "artifact") && artifact !== null) {
      report("$.artifact", "R12_not_started_execution", "a not_started row carries artifact null");
    }
  }

  const tokens = row.tokens;
  const measured = typeof row.tokens_source === "string" && MEASURED_TOKENS_SOURCES[version].has(row.tokens_source);
  if (measured && !notStarted && isRecord(tokens) && tokens.output === null) {
    report("$.tokens.output", "R13_measured_output_tokens_null", `tokens_source ${String(row.tokens_source)} measures output tokens; write 0 for a measured zero, never null`);
  }
}

function checkDependencies(row: Row, version: EvalRowVersion, report: Report): void {
  const outcome = stringField(row, "gate_outcome");
  const outcomeKnown = outcome !== undefined && GATE_OUTCOMES[version].includes(outcome);

  if (outcomeKnown && Object.hasOwn(row, "gate_receipt")) {
    const needsReceipt = outcome === "accepted" || outcome === "rejected";
    if (needsReceipt !== (row.gate_receipt !== null)) {
      report(
        "$.gate_receipt",
        "R7_gate_receipt_dependency",
        needsReceipt ? `gate_outcome ${outcome} requires a gate_receipt` : `gate_outcome ${outcome} requires gate_receipt null`,
      );
    }
  }

  if (outcome === "accepted" && isRecord(row.exhaustion) && row.exhaustion.exhausted === true) {
    report("$.gate_outcome", "R11_exhausted_accepted", "a run that hit a limit is never accepted; exhaustion.exhausted is true");
  }

  const costSource = stringField(row, "cost_source");
  const cost = row.cost_usd;
  if (Object.hasOwn(row, "cost_usd") && (cost === null || (typeof cost === "string" && DECIMAL.test(cost)))) {
    if (costSource === "free" && cost !== "0") report("$.cost_usd", "R7_cost_free_not_zero", `a free row carries cost_usd "0", got ${shown(cost)}`);
    if (costSource === "unpriced" && cost !== null) report("$.cost_usd", "R7_cost_unpriced_not_null", `an unpriced row carries cost_usd null, got ${shown(cost)}`);
  }
  if (costSource === "computed_from_price" && Object.hasOwn(row, "price_ref") && row.price_ref === null) {
    report("$.price_ref", "R7_price_ref_required", "cost_source computed_from_price requires a price_ref");
  }

  if (Object.hasOwn(row, "tier") && Object.hasOwn(row, "tier_registry")) {
    const hasTier = row.tier !== null;
    if (hasTier !== (row.tier_registry !== null)) {
      report("$.tier_registry", "R7_tier_registry_dependency", hasTier ? "a tier requires its tier_registry" : "tier_registry requires a tier; both are null together");
    }
  }

  const findings = row.finding_classes;
  if (Array.isArray(findings)) {
    let previous: string | undefined;
    findings.forEach((entry: unknown, index) => {
      const name = isRecord(entry) ? entry.class : undefined;
      if (typeof name !== "string") {
        previous = undefined;
        return;
      }
      if (previous !== undefined && name === previous) {
        report(`$.finding_classes[${index}].class`, "R7_finding_classes_repeated", `class ${shown(name)} appears more than once`);
      } else if (previous !== undefined && name < previous) {
        report(`$.finding_classes[${index}].class`, "R7_finding_classes_unsorted", `class ${shown(name)} sorts before ${shown(previous)}`);
      }
      previous = name;
      if (name.startsWith("not_run:") && isRecord(entry) && typeof entry.count === "number" && typeof entry.blocking === "boolean" && (entry.count !== 1 || entry.blocking)) {
        report(`$.finding_classes[${index}]`, "R7_not_run_shape", `a not_run entry carries count 1 and blocking false, got count ${entry.count} and blocking ${entry.blocking}`);
      }
    });
  }

  const started = timestampMillis(row.started_at, "canonical_utc");
  const finished = timestampMillis(row.finished_at, "canonical_utc");
  if (started !== undefined && finished !== undefined) {
    if (finished < started) {
      report("$.finished_at", "R7_finished_before_started", "finished_at is before started_at");
    } else if (typeof row.wall_time_ms === "number" && Number.isSafeInteger(row.wall_time_ms) && row.wall_time_ms >= 0 && row.wall_time_ms !== finished - started) {
      report("$.wall_time_ms", "R7_wall_time_mismatch", `wall_time_ms is finished_at minus started_at, ${finished - started}, got ${row.wall_time_ms}`);
    }
  }

  if (EXECUTION_VERSIONS.has(version)) checkExecution(row, version, outcome, report);

  if (NOT_STARTED_VERSIONS.has(version)) {
    if (outcomeKnown && Object.hasOwn(row, "not_started")) {
      const notStarted = outcome === "not_started";
      if (notStarted !== (row.not_started !== null)) {
        report(
          "$.not_started",
          "R8_not_started_dependency",
          notStarted ? "gate_outcome not_started requires a not_started object" : `gate_outcome ${outcome} requires not_started null`,
        );
      }
      if (notStarted && Object.hasOwn(row, "selection") && row.selection !== null) {
        report("$.selection", "R8_not_started_selection", "a not_started row carries selection null");
      }
      if (notStarted && Array.isArray(findings) && findings.length > 0) {
        report("$.finding_classes", "R8_not_started_findings", "a not_started row carries no finding classes");
      }
    }
    const label = stringField(row, "label");
    if (label?.startsWith(PHASE_SCOUT_LABEL_PREFIX) === true && outcome === "accepted") {
      report("$.label", "R8_label_accepted", "a phase scout row is never accepted");
    }
  }
}

interface Tally {
  readonly versions: Record<EvalRowVersion, number>;
  results: number;
  notStarted: number;
  readonly byOutcome: Map<string, number>;
}

function countRow(row: Row, version: EvalRowVersion, tally: Tally): void {
  tally.versions[version] += 1;
  const outcome = stringField(row, "gate_outcome");
  if (outcome === undefined || !GATE_OUTCOMES[version].includes(outcome)) return;
  if (outcome === "not_started") {
    tally.notStarted += 1;
    return;
  }
  tally.results += 1;
  tally.byOutcome.set(outcome, (tally.byOutcome.get(outcome) ?? 0) + 1);
}

export const CRLF_DETAIL = "lines end with LF only, not CRLF";
export const MISSING_FINAL_LF_DETAIL = "the last line does not end with LF";
export const NOT_CANONICAL_DETAIL = "the line is not byte-equal to the canonical JSON (RFC 8785) of what it parses to";

export function splitLines(text: string): { readonly rows: readonly string[]; readonly finalLf: boolean } {
  if (text.length === 0) return { rows: [], finalLf: true };
  const rows = text.split("\n");
  const finalLf = text.endsWith("\n");
  if (finalLf) rows.pop();
  return { rows, finalLf };
}

export function countLines(bytes: Uint8Array): number {
  let lines = 0;
  for (const byte of bytes) if (byte === 0x0a) lines += 1;
  return bytes.length > 0 && bytes[bytes.length - 1] !== 0x0a ? lines + 1 : lines;
}

export type RecordLineFaultKind = "blank" | "not_json" | "not_object";

export interface RecordLineInspection {
  readonly fault?: { readonly kind: RecordLineFaultKind; readonly detail: string };
  readonly record: Row;
  readonly canonical: string | undefined;
}

export function inspectRecordLine(content: string): RecordLineInspection {
  if (content.trim().length === 0) {
    return { fault: { kind: "blank", detail: "a blank or whitespace-only line is not a row" }, record: {}, canonical: undefined };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return { fault: { kind: "not_json", detail: "the line is not valid JSON" }, record: {}, canonical: undefined };
  }
  if (!isRecord(parsed)) {
    return { fault: { kind: "not_object", detail: `expected an object, got ${typeName(parsed)}` }, record: {}, canonical: undefined };
  }
  let canonical: string | undefined;
  try {
    canonical = canonicalJson(parsed);
  } catch {
    canonical = undefined;
  }
  return { record: parsed, canonical };
}

const EVAL_ROW_LINE_FAULT_CODES: Readonly<Record<RecordLineFaultKind, EvalRowProblemCode>> = {
  blank: "R9_blank_line",
  not_json: "R9_not_json",
  not_object: "R4_wrong_type",
};

export type SidecarFailureKind = "missing" | "malformed" | "mismatch";

export interface SidecarVerdict {
  readonly closed: EvalRowClosedState;
  readonly failure?: { readonly kind: SidecarFailureKind; readonly detail: string };
}

export function sidecarVerdict(bytes: Uint8Array, sidecar: string | null, allowUnclosed: boolean): SidecarVerdict {
  if (sidecar === null) {
    if (allowUnclosed) return { closed: "unclosed" };
    return {
      closed: "sidecar_missing",
      failure: { kind: "missing", detail: "the file has no sha256 sidecar; pass --no-sidecar to validate an unclosed file" },
    };
  }
  const token = sidecar.trim().split(/\s+/u)[0] ?? "";
  if (!SHA256.test(token)) {
    return { closed: "sidecar_mismatch", failure: { kind: "malformed", detail: "the sidecar's first token must be 64 lowercase hex digits" } };
  }
  const digest = sha256Bytes(bytes);
  if (token !== digest) {
    return { closed: "sidecar_mismatch", failure: { kind: "mismatch", detail: `the sidecar names ${token} but the file's sha256 is ${digest}` } };
  }
  return { closed: "sidecar_match" };
}

const EVAL_ROW_SIDECAR_CODES: Readonly<Record<SidecarFailureKind, EvalRowProblemCode>> = {
  missing: "R10_sidecar_missing",
  malformed: "R10_sidecar_malformed",
  mismatch: "R10_sidecar_mismatch",
};

function sidecarState(
  bytes: Uint8Array,
  sidecar: string | null,
  allowUnclosed: boolean,
): { readonly closed: EvalRowClosedState; readonly problem?: EvalRowProblem } {
  const verdict = sidecarVerdict(bytes, sidecar, allowUnclosed);
  if (verdict.failure === undefined) return { closed: verdict.closed };
  return {
    closed: verdict.closed,
    problem: { line: null, path: "sidecar", code: EVAL_ROW_SIDECAR_CODES[verdict.failure.kind], detail: verdict.failure.detail },
  };
}

export function validateEvalRowFile(jsonl: Uint8Array, sidecar: string | null, options: EvalRowValidateOptions = {}): EvalRowReport {
  const problems: EvalRowProblem[] = [];
  const tally: Tally = { versions: { "1": 0, "2": 0, "3": 0, "4": 0 }, results: 0, notStarted: 0, byOutcome: new Map() };
  const closeState = sidecarState(jsonl, sidecar, options.allowUnclosed === true);
  let lines = countLines(jsonl);

  let text: string | undefined;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(jsonl);
  } catch {
    problems.push({ line: null, path: "$", code: "R9_invalid_utf8", detail: "the file is not valid UTF-8" });
  }

  if (text !== undefined) {
    const split = splitLines(text);
    lines = split.rows.length;
    const seenRowIds = new Map<string, number>();
    split.rows.forEach((raw, index) => {
      const line = index + 1;
      const report: Report = (path, code, detail) => problems.push({ line, path, code, detail });
      let content = raw;
      if (content.endsWith("\r")) {
        report("$", "R9_crlf", "lines end with LF only, not CRLF");
        content = content.slice(0, -1);
      }
      if (!split.finalLf && line === split.rows.length) report("$", "R9_missing_final_lf", MISSING_FINAL_LF_DETAIL);
      const inspected = inspectRecordLine(content);
      const { record: parsed, canonical } = inspected;
      if (inspected.fault !== undefined) {
        report("$", EVAL_ROW_LINE_FAULT_CODES[inspected.fault.kind], inspected.fault.detail);
        return;
      }
      if (canonical !== content) report("$", "R9_not_canonical", "the line is not byte-equal to the canonical JSON (RFC 8785) of what it parses to");

      const version = versionOf(parsed.schema);
      if (version === undefined) {
        report("$.schema", "R1_schema_value", Object.hasOwn(parsed, "schema") ? `expected one of ${Object.values(EVAL_ROW_SCHEMA_IDS).join(", ")}, got ${shown(parsed.schema)}` : "required key is absent");
        return;
      }
      validateValue(parsed, { type: "object", fields: DECLARATIONS[version] }, false, "$", report);
      const rowId = parsed.row_id;
      if (typeof rowId === "string" && SHA256.test(rowId)) {
        const expected = computeEvalRowId(parsed);
        if (expected !== undefined && expected !== rowId) {
          report("$.row_id", "R6_row_id_mismatch", `the sha256 of the canonical identity object is ${expected}, the row says ${rowId}`);
        }
        const first = seenRowIds.get(rowId);
        if (first === undefined) seenRowIds.set(rowId, line);
        else report("$.row_id", "R9_duplicate_row_id", `row_id repeats the one on line ${first}`);
      }
      checkDependencies(parsed, version, report);
      countRow(parsed, version, tally);
    });
  }

  if (closeState.problem !== undefined) problems.push(closeState.problem);
  const byGateOutcome: Record<string, number> = {};
  for (const key of [...tally.byOutcome.keys()].sort()) byGateOutcome[key] = tally.byOutcome.get(key) ?? 0;
  return {
    valid: problems.length === 0,
    closed: closeState.closed,
    lines,
    versions: { "1": tally.versions["1"], "2": tally.versions["2"], "3": tally.versions["3"], "4": tally.versions["4"] },
    problems,
    summary: { results: tally.results, not_started: tally.notStarted, by_gate_outcome: byGateOutcome },
  };
}

type JsonObject = Record<string, unknown>;

function jsonType(base: string, nullable: boolean): string | string[] {
  return nullable ? [base, "null"] : base;
}

function schemaFor(kind: Kind, nullable: boolean): JsonObject {
  switch (kind.type) {
    case "string": return { type: jsonType("string", nullable) };
    case "sha256": return { type: jsonType("string", nullable), pattern: SHA256_PATTERN };
    case "git_commit": return { type: jsonType("string", nullable), pattern: GIT_COMMIT_PATTERN };
    case "timestamp": return { type: jsonType("string", nullable), pattern: TIMESTAMP_SHAPE_PATTERN };
    case "decimal": return { type: jsonType("string", nullable), pattern: DECIMAL_PATTERN };
    case "signed_decimal": return { type: jsonType("string", nullable), pattern: SIGNED_DECIMAL_PATTERN };
    case "pattern": return { type: jsonType("string", nullable), pattern: kind.pattern };
    case "relative_path":
      return {
        type: jsonType("string", nullable),
        minLength: 1,
        allOf: RELATIVE_PATH_FORBIDDEN_PATTERNS.map((pattern) => ({ not: { type: "string", pattern } })),
      };
    case "boolean": return { type: jsonType("boolean", nullable) };
    case "true": return { type: jsonType("boolean", nullable), enum: nullable ? [true, null] : [true] };
    case "integer": return kind.minimum === undefined ? { type: jsonType("integer", nullable) } : { type: jsonType("integer", nullable), minimum: kind.minimum };
    case "enum": return { type: jsonType("string", nullable), enum: nullable ? [...kind.values, null] : [...kind.values] };
    case "object":
      return {
        type: jsonType("object", nullable),
        properties: Object.fromEntries(kind.fields.map((entry) => [entry.name, schemaFor(entry.kind, entry.nullable)])),
        required: kind.fields.map((entry) => entry.name).sort(),
        additionalProperties: false,
      };
    case "array": return { type: "array", items: schemaFor(kind.items, kind.nullableItems === true), minItems: kind.minItems };
  }
}

export function evalRowJsonSchema(): JsonObject {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    title: "mister-clean.eval-row",
    oneOf: EVAL_ROW_VERSIONS.map((version) => ({ $ref: `#/$defs/eval_row_${version}` })),
    $defs: Object.fromEntries(
      EVAL_ROW_VERSIONS.map((version) => [`eval_row_${version}`, schemaFor({ type: "object", fields: DECLARATIONS[version] }, false)]),
    ),
  };
}

export function evalRowSchemaText(): string {
  return `${JSON.stringify(JSON.parse(canonicalJson(evalRowJsonSchema())), null, 2)}\n`;
}
