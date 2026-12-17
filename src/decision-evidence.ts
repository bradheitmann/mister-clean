import { canonicalJson } from "./canonical-json.js";
import {
  CRLF_DETAIL,
  MISSING_FINAL_LF_DETAIL,
  NOT_CANONICAL_DETAIL,
  countLines,
  enumOf,
  field,
  inspectRecordLine,
  isRecord,
  shown,
  sidecarVerdict,
  splitLines,
  validateKind,
  type EvalRowClosedState,
  type Field,
  type Kind,
  type RecordLineFaultKind,
  type SidecarFailureKind,
  type ValueProblemRole,
} from "./eval-row.js";

export const DECISION_EVIDENCE_SCHEMA_ID = "mister-clean.decision-evidence/1";

export const DECISION_EVIDENCE_RECORDS = ["decision", "aggregate"] as const;
export const QUESTION_TYPES = ["binary", "multiclass"] as const;
export const STRUCTURED_OUTPUTS = ["json_schema", "json_object", "text"] as const;
export const CACHE_STATES = ["cold", "warm"] as const;
export const PARSE_STATES = ["ok", "invalid", "empty"] as const;
export const PROVENANCES = ["native", "logprobs", "generated", "simulated"] as const;
export const SCORINGS = ["trained_head", "option_scoring"] as const;
export const VECTOR_DERIVATIONS = ["binary_complement", "renormalized"] as const;
export const OUTPUT_SOURCES = ["route_usage", "server_log", "harness_log", "none"] as const;
export const SPLITS = ["dev", "test", "sealed_holdout"] as const;
export const TOTAL_SOURCES = ["client", "server_log", "none"] as const;
export const DECISION_SOURCES = ["server_log", "client", "none"] as const;
export const PREFILL_SOURCES = ["server_log", "none"] as const;
export const ATLAS_REF_PATTERN = "^model-atlas:[^@\\s]+@[^@\\s]+$";

export type DecisionEvidenceRecord = (typeof DECISION_EVIDENCE_RECORDS)[number];
export type QuestionType = (typeof QUESTION_TYPES)[number];
export type Provenance = (typeof PROVENANCES)[number];
export type Scoring = (typeof SCORINGS)[number];
export type VectorDerivation = (typeof VECTOR_DERIVATIONS)[number];

export const WILSON_Z = 1.959964;
export const AGGREGATE_TOLERANCE = 1e-7;
export const VECTOR_SUM_TOLERANCE_SCALED = 100n;
export const RAW_SUM_TOLERANCE_PER_LABEL_SCALED = 5000n;
export const CONFIDENCE_FLOOR = 1e-15;
export const CONFIDENCE_CEILING = 1 - 1e-15;

const SCALE = 100_000_000n;
const SCALE_PLACES = 8;

const TEXT: Kind = { type: "string" };
const DIGEST: Kind = { type: "sha256" };
const DECIMAL: Kind = { type: "decimal" };
const COUNT: Kind = { type: "integer", minimum: 0 };
const FLAG: Kind = { type: "boolean" };

const ATLAS_REF: Kind = { type: "pattern", pattern: ATLAS_REF_PATTERN, expected: "a model-atlas ref model-atlas:<card>@<export_version>" };

const IDENTITY: Kind = {
  type: "object",
  fields: [
    field("model", ATLAS_REF, true),
    field("build", TEXT),
    field("route", { type: "object", fields: [field("wire_id", TEXT), field("provider_id", TEXT)] }),
    field("harness", { type: "object", fields: [field("id", TEXT), field("version", TEXT)] }),
    field("reasoning", { type: "object", fields: [field("level", TEXT), field("param", TEXT, true)] }),
  ],
};

const DECIMAL_LIST: Kind = { type: "array", items: DECIMAL, minItems: 0 };

const DECISION_FIELDS: readonly Field[] = [
  field("schema", enumOf([DECISION_EVIDENCE_SCHEMA_ID])),
  field("record", enumOf(["decision"])),
  field("eval_row_id", DIGEST),
  field("identity", IDENTITY),
  field("protocol", {
    type: "object",
    fields: [
      field("endpoint", TEXT),
      field("structured_output", enumOf(STRUCTURED_OUTPUTS)),
      field("prompt_sha256", DIGEST),
      field("temperature", DECIMAL, true),
      field("repeat_index", { type: "integer", minimum: 1 }),
      field("cache_state", enumOf(CACHE_STATES)),
    ],
  }),
  field("question", {
    type: "object",
    fields: [
      field("question_id", TEXT),
      field("question_type", enumOf(QUESTION_TYPES)),
      field("abstain_allowed", FLAG),
      field("label_set", { type: "array", items: TEXT, minItems: 0 }),
      field("input_sha256", DIGEST),
      field("prefill_tokens", COUNT),
    ],
  }),
  field("answer", {
    type: "object",
    fields: [field("label", TEXT, true), field("abstained", FLAG), field("parse", enumOf(PARSE_STATES))],
  }),
  field("probabilities", {
    type: "object",
    fields: [
      field("vector", DECIMAL_LIST, true),
      field("provenance", enumOf(PROVENANCES)),
      field("scoring", enumOf(SCORINGS), true),
      field("raw_label_logprobs", { type: "array", items: { type: "signed_decimal" }, minItems: 0, nullableItems: true }, true),
      field("logprob_coverage", DECIMAL, true),
      field("raw_vector", DECIMAL_LIST, true),
      field("vector_derivation", enumOf(VECTOR_DERIVATIONS), true),
    ],
  }),
  field("tokens", { type: "object", fields: [field("output", COUNT, true), field("output_source", enumOf(OUTPUT_SOURCES))] }),
  field("latency_ms", { type: "object", fields: [field("prefill", COUNT, true), field("decision", COUNT, true), field("total", COUNT)] }),
  field("latency_source", {
    type: "object",
    fields: [field("total", enumOf(TOTAL_SOURCES)), field("decision", enumOf(DECISION_SOURCES)), field("prefill", enumOf(PREFILL_SOURCES))],
  }),
  field("ground_truth", { type: "object", fields: [field("label", TEXT, true), field("split", enumOf(SPLITS)), field("source_sha256", DIGEST)] }),
  field("execution", { type: "object", fields: [field("exit_code", { type: "integer" }, true), field("timed_out", FLAG)] }),
];

const PERCENTILES: Kind = { type: "object", fields: [field("p50", COUNT, true), field("p95", COUNT, true)] };

const AGGREGATE_FIELDS: readonly Field[] = [
  field("schema", enumOf([DECISION_EVIDENCE_SCHEMA_ID])),
  field("record", enumOf(["aggregate"])),
  field("group", {
    type: "object",
    fields: [
      field("identity", IDENTITY),
      field("endpoint", TEXT),
      field("structured_output", enumOf(STRUCTURED_OUTPUTS)),
      field("temperature", DECIMAL, true),
      field("cache_state", enumOf(CACHE_STATES)),
      field("scoring", enumOf(SCORINGS), true),
      field("question_id", TEXT),
      field("split", enumOf(SPLITS)),
      field("source_sha256", DIGEST),
    ],
  }),
  field("n", COUNT),
  field("n_answered", COUNT),
  field("n_labeled", COUNT),
  field("coverage", DECIMAL),
  field("abstention_rate", DECIMAL),
  field("accuracy", DECIMAL, true),
  field("wilson_95", { type: "array", items: DECIMAL, minItems: 0, nullableItems: true }),
  field("brier", DECIMAL, true),
  field("log_loss", DECIMAL, true),
  field(
    "ece",
    {
      type: "object",
      fields: [
        field("bins", { type: "integer", minimum: 1 }),
        field("value", DECIMAL),
        field("per_bin", {
          type: "array",
          minItems: 1,
          items: {
            type: "object",
            fields: [field("lo", DECIMAL), field("hi", DECIMAL), field("n", COUNT), field("mean_confidence", DECIMAL, true), field("accuracy", DECIMAL, true)],
          },
        }),
      ],
    },
    true,
  ),
  field("population", { type: "object", fields: PROVENANCES.map((provenance) => field(provenance, COUNT)) }),
  field("latency_ms", { type: "object", fields: [field("prefill", PERCENTILES), field("decision", PERCENTILES), field("total", PERCENTILES)] }),
];

const DECLARATIONS: Readonly<Record<DecisionEvidenceRecord, readonly Field[]>> = {
  decision: DECISION_FIELDS,
  aggregate: AGGREGATE_FIELDS,
};

export function declaredDecisionEvidenceFields(record: DecisionEvidenceRecord): readonly Field[] {
  return DECLARATIONS[record];
}

export const DECISION_EVIDENCE_CLOSED_STATES: readonly EvalRowClosedState[] = ["sidecar_match", "sidecar_mismatch", "sidecar_missing", "unclosed"];

export type DecisionEvidenceProblemCode =
  | "D1_schema"
  | "D1_unknown_key"
  | "D1_missing_key"
  | "D1_type"
  | "D2_misaligned"
  | "D2_label_not_in_set"
  | "D3_out_of_range"
  | "D3_vector_sum"
  | "D5_output_tokens"
  | "D6_aggregate_mismatch"
  | "D6_aggregate_missing"
  | "D6_aggregate_duplicate"
  | "D6_aggregate_orphan"
  | "D7_answer"
  | "D9_invalid_utf8"
  | "D9_not_json"
  | "D9_blank_line"
  | "D9_crlf"
  | "D9_missing_final_lf"
  | "D9_not_canonical"
  | "D9_sidecar_missing"
  | "D9_sidecar_malformed"
  | "D9_sidecar_mismatch"
  | "D10_latency_source"
  | "D10_binary_complement"
  | "D11_derivation"
  | "D12_scoring";

export interface DecisionEvidenceProblem {
  readonly line: number | null;
  readonly path: string;
  readonly code: DecisionEvidenceProblemCode;
  readonly detail: string;
}

export interface DecisionEvidenceReport {
  readonly valid: boolean;
  readonly closed: EvalRowClosedState;
  readonly lines: number;
  readonly problems: readonly DecisionEvidenceProblem[];
  readonly summary: {
    readonly decisions: number;
    readonly aggregates: number;
    readonly groups: number;
  };
}

export interface DecisionEvidenceValidateOptions {
  readonly allowUnclosed?: boolean;
}

type Report = (path: string, code: DecisionEvidenceProblemCode, detail: string) => void;

const VALUE_CODES: Readonly<Record<ValueProblemRole, DecisionEvidenceProblemCode>> = {
  wrong_type: "D1_type",
  bad_format: "D1_type",
  out_of_range: "D1_type",
  not_in_set: "D1_type",
  too_few_items: "D1_type",
  path_not_relative: "D1_type",
  unknown_key: "D1_unknown_key",
  missing_key: "D1_missing_key",
};

const LINE_FAULT_CODES: Readonly<Record<RecordLineFaultKind, DecisionEvidenceProblemCode>> = {
  blank: "D9_blank_line",
  not_json: "D9_not_json",
  not_object: "D1_type",
};

const SIDECAR_CODES: Readonly<Record<SidecarFailureKind, DecisionEvidenceProblemCode>> = {
  missing: "D9_sidecar_missing",
  malformed: "D9_sidecar_malformed",
  mismatch: "D9_sidecar_mismatch",
};

interface Identity {
  readonly model: string | null;
  readonly build: string;
  readonly route: { readonly wire_id: string; readonly provider_id: string };
  readonly harness: { readonly id: string; readonly version: string };
  readonly reasoning: { readonly level: string; readonly param: string | null };
}

export interface DecisionRow {
  readonly identity: Identity;
  readonly protocol: {
    readonly endpoint: string;
    readonly structured_output: string;
    readonly temperature: string | null;
    readonly cache_state: string;
  };
  readonly question: {
    readonly question_id: string;
    readonly question_type: QuestionType;
    readonly label_set: readonly string[];
  };
  readonly answer: { readonly label: string | null; readonly abstained: boolean; readonly parse: string };
  readonly probabilities: {
    readonly vector: readonly string[] | null;
    readonly provenance: Provenance;
    readonly scoring: Scoring | null;
    readonly raw_label_logprobs: readonly (string | null)[] | null;
    readonly logprob_coverage: string | null;
    readonly raw_vector: readonly string[] | null;
    readonly vector_derivation: VectorDerivation | null;
  };
  readonly tokens: { readonly output: number | null; readonly output_source: string };
  readonly latency_ms: { readonly prefill: number | null; readonly decision: number | null; readonly total: number };
  readonly latency_source: { readonly total: string; readonly decision: string; readonly prefill: string };
  readonly ground_truth: { readonly label: string | null; readonly split: string; readonly source_sha256: string };
  readonly execution: { readonly exit_code: number | null; readonly timed_out: boolean };
}

interface Percentile {
  readonly p50: number | null;
  readonly p95: number | null;
}

export interface AggregateRow {
  readonly group: Readonly<Record<string, unknown>>;
  readonly n: number;
  readonly n_answered: number;
  readonly n_labeled: number;
  readonly coverage: string;
  readonly abstention_rate: string;
  readonly accuracy: string | null;
  readonly wilson_95: readonly (string | null)[];
  readonly brier: string | null;
  readonly log_loss: string | null;
  readonly ece: {
    readonly bins: number;
    readonly value: string;
    readonly per_bin: ReadonlyArray<{
      readonly lo: string;
      readonly hi: string;
      readonly n: number;
      readonly mean_confidence: string | null;
      readonly accuracy: string | null;
    }>;
  } | null;
  readonly population: Readonly<Record<Provenance, number>>;
  readonly latency_ms: { readonly prefill: Percentile; readonly decision: Percentile; readonly total: Percentile };
}

export function scaled(text: string): bigint {
  const negative = text.startsWith("-");
  const [whole = "0", fraction = ""] = (negative ? text.slice(1) : text).split(".");
  const value = BigInt(whole) * SCALE + BigInt(fraction.padEnd(SCALE_PLACES, "0"));
  return negative ? -value : value;
}

function sumScaled(entries: readonly string[]): bigint {
  return entries.reduce((sum, entry) => sum + scaled(entry), 0n);
}

function absolute(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function sortedCopy(values: readonly number[]): number[] {
  return [...values].sort((left, right) => left - right);
}

function checkLabelSet(row: Readonly<Record<string, unknown>>, report: Report): boolean {
  const question = row.question;
  if (!isRecord(question)) return true;
  const labels = question.label_set;
  if (!Array.isArray(labels) || !labels.every((label: unknown) => typeof label === "string")) return true;
  const unique = new Set<string>(labels as string[]);
  const type = question.question_type;
  const sized = type === "binary" ? labels.length === 2 : type === "multiclass" ? labels.length >= 2 : true;
  const clean = unique.size === labels.length && !unique.has("");
  if (clean && sized) return true;
  report(
    "$.question.label_set",
    "D1_type",
    `expected unique non-empty strings, exactly 2 on a binary question and at least 2 on a multiclass one, got ${shown(labels)} on a ${shown(type)} question`,
  );
  return false;
}

function checkWilsonShape(row: Readonly<Record<string, unknown>>, report: Report): boolean {
  const interval = row.wilson_95;
  if (!Array.isArray(interval) || interval.length === 2) return true;
  report("$.wilson_95", "D1_type", `expected an array of exactly 2 entries, got ${interval.length}`);
  return false;
}

function checkDecision(row: DecisionRow, report: Report): void {
  const labels = row.question.label_set;
  const probabilities = row.probabilities;
  const vector = probabilities.vector;

  for (const [key, entries] of [
    ["vector", vector],
    ["raw_vector", probabilities.raw_vector],
    ["raw_label_logprobs", probabilities.raw_label_logprobs],
  ] as const) {
    if (entries !== null && entries.length !== labels.length) {
      report(`$.probabilities.${key}`, "D2_misaligned", `expected ${labels.length} entries, one per label, got ${entries.length}`);
    }
  }
  if (row.answer.label !== null && !labels.includes(row.answer.label)) {
    report("$.answer.label", "D2_label_not_in_set", `expected one of ${labels.join(", ")}, got ${shown(row.answer.label)}`);
  }
  if (row.ground_truth.label !== null && !labels.includes(row.ground_truth.label)) {
    report("$.ground_truth.label", "D2_label_not_in_set", `expected one of ${labels.join(", ")}, got ${shown(row.ground_truth.label)}`);
  }

  for (const [key, entries] of [
    ["vector", vector],
    ["raw_vector", probabilities.raw_vector],
  ] as const) {
    entries?.forEach((entry, index) => {
      if (scaled(entry) > SCALE) report(`$.probabilities.${key}[${index}]`, "D3_out_of_range", `expected a decimal in [0, 1], got ${shown(entry)}`);
    });
  }
  if (probabilities.logprob_coverage !== null && scaled(probabilities.logprob_coverage) > SCALE) {
    report("$.probabilities.logprob_coverage", "D3_out_of_range", `expected a decimal in [0, 1], got ${shown(probabilities.logprob_coverage)}`);
  }
  if (vector !== null && absolute(sumScaled(vector) - SCALE) > VECTOR_SUM_TOLERANCE_SCALED) {
    report("$.probabilities.vector", "D3_vector_sum", "the vector entries must sum to 1 within 1e-6");
  }

  const measured = row.tokens.output !== null;
  if (measured === (row.tokens.output_source === "none")) {
    report(
      "$.tokens.output",
      "D5_output_tokens",
      measured ? "tokens.output is null when output_source is none; a measured count needs a source" : "tokens.output is null exactly when output_source is none",
    );
  }

  const answer = row.answer;
  if (answer.abstained && answer.label !== null) report("$.answer.abstained", "D7_answer", "an abstained line has a null label");
  if (answer.abstained && answer.parse !== "ok") report("$.answer.abstained", "D7_answer", `an abstention has parse ok, got ${shown(answer.parse)}`);
  if (!answer.abstained && answer.label === null && answer.parse === "ok") {
    report("$.answer.abstained", "D7_answer", "a null label with parse ok is an abstention; abstained is true");
  }
  if (answer.parse !== "ok" && answer.label !== null) report("$.answer.label", "D7_answer", `parse ${answer.parse} carries a null label`);

  for (const key of ["prefill", "decision"] as const) {
    if ((row.latency_ms[key] === null) !== (row.latency_source[key] === "none")) {
      report(`$.latency_source.${key}`, "D10_latency_source", `${key} is ${row.latency_ms[key] === null ? "null" : "measured"} but its source is ${row.latency_source[key]}`);
    }
  }
  if (row.latency_source.total !== "client") report("$.latency_source.total", "D10_latency_source", `total is client wall time, got source ${shown(row.latency_source.total)}`);

  if (probabilities.vector_derivation === "binary_complement") {
    const complete = row.question.question_type === "binary" && probabilities.provenance === "native" && vector !== null && vector.length === 2 && sumScaled(vector) === SCALE;
    if (!complete) {
      report("$.probabilities.vector_derivation", "D10_binary_complement", "binary_complement needs a binary question, provenance native and two vector entries that sum to exactly 1");
    }
  }

  checkDerivation(row, report);

  if ((probabilities.provenance === "native") !== (probabilities.scoring !== null)) {
    report("$.probabilities.scoring", "D12_scoring", `scoring is non-null exactly when provenance is native, got provenance ${probabilities.provenance} and scoring ${shown(probabilities.scoring)}`);
  }
}

function checkDerivation(row: DecisionRow, report: Report): void {
  const probabilities = row.probabilities;
  const raw = probabilities.raw_vector;
  if (probabilities.vector_derivation !== "renormalized") {
    if (raw !== null) report("$.probabilities.raw_vector", "D11_derivation", "raw_vector is non-null only with vector_derivation renormalized");
    return;
  }
  if (raw === null) {
    report("$.probabilities.raw_vector", "D11_derivation", "renormalized needs the raw_vector the server returned");
    return;
  }
  const labelCount = row.question.label_set.length;
  if (raw.length !== labelCount) return;
  const total = sumScaled(raw);
  if (total === 0n) {
    report("$.probabilities.raw_vector", "D11_derivation", "the raw_vector sums to 0 and cannot be renormalized");
    return;
  }
  if (absolute(total - SCALE) > BigInt(labelCount) * RAW_SUM_TOLERANCE_PER_LABEL_SCALED) {
    report("$.probabilities.raw_vector", "D11_derivation", `the raw_vector must sum to 1 within ${labelCount} x 0.5e-4`);
    return;
  }
  const vector = probabilities.vector;
  if (vector === null) {
    report("$.probabilities.vector", "D11_derivation", "renormalized needs the vector built from the raw_vector");
    return;
  }
  if (vector.length !== raw.length) return;
  vector.forEach((entry, index) => {
    if (absolute(scaled(entry) * total - scaled(raw[index] as string) * SCALE) > total) {
      report(`$.probabilities.vector[${index}]`, "D11_derivation", `expected the raw entry ${raw[index]} divided by the raw sum within 1e-8, got ${entry}`);
    }
  });
}

interface Calibrated {
  readonly brier: number;
  readonly logLoss: number;
  readonly confidence: number;
  readonly confidenceScaled: bigint;
  readonly correct: boolean;
}

interface DecisionFact {
  readonly line: number;
  readonly group: Readonly<Record<string, unknown>>;
  readonly answered: boolean;
  readonly labeled: boolean;
  readonly correct: boolean;
  readonly calibrated: Calibrated | undefined;
  readonly provenance: Provenance;
  readonly prefill: number | null;
  readonly decision: number | null;
  readonly total: number;
}

function pickGroup(group: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const identity = group.identity as Identity;
  return {
    identity: {
      model: identity.model,
      build: identity.build,
      route: { wire_id: identity.route.wire_id, provider_id: identity.route.provider_id },
      harness: { id: identity.harness.id, version: identity.harness.version },
      reasoning: { level: identity.reasoning.level, param: identity.reasoning.param },
    },
    endpoint: group.endpoint,
    structured_output: group.structured_output,
    temperature: group.temperature,
    cache_state: group.cache_state,
    scoring: group.scoring,
    question_id: group.question_id,
    split: group.split,
    source_sha256: group.source_sha256,
  };
}

export function groupOf(row: DecisionRow): Readonly<Record<string, unknown>> {
  return pickGroup({
    identity: row.identity,
    endpoint: row.protocol.endpoint,
    structured_output: row.protocol.structured_output,
    temperature: row.protocol.temperature,
    cache_state: row.protocol.cache_state,
    scoring: row.probabilities.scoring,
    question_id: row.question.question_id,
    split: row.ground_truth.split,
    source_sha256: row.ground_truth.source_sha256,
  });
}

function factOf(line: number, row: DecisionRow): DecisionFact {
  const execution = row.execution;
  const answered = row.answer.label !== null && !row.answer.abstained && !execution.timed_out && (execution.exit_code === null || execution.exit_code === 0);
  const truth = row.ground_truth.label;
  const labeled = answered && truth !== null;
  const correct = labeled && row.answer.label === truth;
  const vector = row.probabilities.vector;
  const labels = row.question.label_set;
  const truthIndex = truth === null ? -1 : labels.indexOf(truth);
  const labelIndex = row.answer.label === null ? -1 : labels.indexOf(row.answer.label);
  let calibrated: Calibrated | undefined;
  if (labeled && vector !== null && row.probabilities.provenance !== "simulated" && vector.length === labels.length && truthIndex >= 0 && labelIndex >= 0) {
    const numbers = vector.map(Number);
    const truthProbability = numbers[truthIndex] as number;
    calibrated = {
      brier: numbers.reduce((sum, value, index) => sum + (value - (index === truthIndex ? 1 : 0)) ** 2, 0),
      logLoss: -Math.log(Math.min(Math.max(truthProbability, CONFIDENCE_FLOOR), CONFIDENCE_CEILING)),
      confidence: numbers[labelIndex] as number,
      confidenceScaled: scaled(vector[labelIndex] as string),
      correct,
    };
  }
  return {
    line,
    group: groupOf(row),
    answered,
    labeled,
    correct,
    calibrated,
    provenance: row.probabilities.provenance,
    prefill: row.latency_ms.prefill,
    decision: row.latency_ms.decision,
    total: row.latency_ms.total,
  };
}

function wilson(correct: number, total: number): readonly [number | null, number | null] {
  if (total === 0) return [null, null];
  const z2 = WILSON_Z * WILSON_Z;
  const share = correct / total;
  const denominator = 1 + z2 / total;
  const center = (share + z2 / (2 * total)) / denominator;
  const half = (WILSON_Z * Math.sqrt((share * (1 - share)) / total + z2 / (4 * total * total))) / denominator;
  return [center - half, center + half];
}

function percentile(values: readonly (number | null)[], numerator: number): number | null {
  const present = sortedCopy(values.filter((value): value is number => value !== null));
  if (present.length === 0) return null;
  const index = Math.floor(((present.length - 1) * numerator + 99) / 100);
  return present[index] as number;
}

function mean(values: readonly number[]): number | null {
  return values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length;
}

interface BinTally {
  n: number;
  confidenceSum: number;
  correct: number;
}

function binTallies(population: readonly Calibrated[], bins: number): ReadonlyMap<number, BinTally> {
  const tallies = new Map<number, BinTally>();
  const width = BigInt(bins);
  for (const entry of population) {
    const slot = Number((entry.confidenceScaled * width) / SCALE);
    const index = slot >= bins ? bins - 1 : slot;
    const tally = tallies.get(index) ?? { n: 0, confidenceSum: 0, correct: 0 };
    tally.n += 1;
    tally.confidenceSum += entry.confidence;
    if (entry.correct) tally.correct += 1;
    tallies.set(index, tally);
  }
  return tallies;
}

function compareAggregate(line: number, written: AggregateRow, facts: readonly DecisionFact[], problems: DecisionEvidenceProblem[]): void {
  const mismatch = (path: string, detail: string): void => {
    problems.push({ line, path, code: "D6_aggregate_mismatch", detail });
  };
  const count = (path: string, expected: number, actual: number): void => {
    if (actual !== expected) mismatch(path, `recomputed ${expected} from the decision lines, the aggregate says ${actual}`);
  };
  const wholeNumber = (path: string, expected: number | null, actual: number | null): void => {
    if (actual !== expected) mismatch(path, `recomputed ${expected === null ? "null" : expected} from the decision lines, the aggregate says ${actual === null ? "null" : actual}`);
  };
  const decimal = (path: string, expected: number | null, actual: string | null): void => {
    const agrees = expected === null ? actual === null : actual !== null && Math.abs(Number(actual) - expected) <= AGGREGATE_TOLERANCE;
    if (!agrees) mismatch(path, `recomputed ${expected === null ? "null" : expected} from the decision lines, the aggregate says ${shown(actual)}`);
  };

  const n = facts.length;
  const answered = facts.filter((fact) => fact.answered);
  const labeled = facts.filter((fact) => fact.labeled);
  const correct = labeled.filter((fact) => fact.correct).length;
  const population = facts.flatMap((fact) => (fact.calibrated === undefined ? [] : [fact.calibrated]));
  const coverage = answered.length / n;

  count("$.n", n, written.n);
  count("$.n_answered", answered.length, written.n_answered);
  count("$.n_labeled", labeled.length, written.n_labeled);
  decimal("$.coverage", coverage, written.coverage);
  decimal("$.abstention_rate", 1 - coverage, written.abstention_rate);
  decimal("$.accuracy", labeled.length === 0 ? null : correct / labeled.length, written.accuracy);
  const interval = wilson(correct, labeled.length);
  decimal("$.wilson_95[0]", interval[0], written.wilson_95[0] ?? null);
  decimal("$.wilson_95[1]", interval[1], written.wilson_95[1] ?? null);
  decimal("$.brier", mean(population.map((entry) => entry.brier)), written.brier);
  decimal("$.log_loss", mean(population.map((entry) => entry.logLoss)), written.log_loss);

  if (population.length === 0) {
    if (written.ece !== null) mismatch("$.ece", "recomputed null from the decision lines, the aggregate carries an ece");
  } else if (written.ece === null) {
    mismatch("$.ece", "recomputed an ece from the decision lines, the aggregate says null");
  } else {
    const bins = written.ece.bins;
    const tallies = binTallies(population, bins);
    let value = 0;
    for (const tally of tallies.values()) value += (tally.n / population.length) * Math.abs(tally.confidenceSum / tally.n - tally.correct / tally.n);
    decimal("$.ece.value", value, written.ece.value);
    if (written.ece.per_bin.length !== bins) {
      mismatch("$.ece.per_bin", `expected ${bins} bins, one per declared bin, got ${written.ece.per_bin.length}`);
    } else {
      written.ece.per_bin.forEach((bin, index) => {
        const tally = tallies.get(index);
        const base = `$.ece.per_bin[${index}]`;
        decimal(`${base}.lo`, index / bins, bin.lo);
        decimal(`${base}.hi`, (index + 1) / bins, bin.hi);
        count(`${base}.n`, tally?.n ?? 0, bin.n);
        decimal(`${base}.mean_confidence`, tally === undefined ? null : tally.confidenceSum / tally.n, bin.mean_confidence);
        decimal(`${base}.accuracy`, tally === undefined ? null : tally.correct / tally.n, bin.accuracy);
      });
    }
  }

  for (const provenance of PROVENANCES) {
    count(`$.population.${provenance}`, facts.filter((fact) => fact.provenance === provenance).length, written.population[provenance]);
  }
  for (const key of ["prefill", "decision", "total"] as const) {
    const values = facts.map((fact) => fact[key]);
    wholeNumber(`$.latency_ms.${key}.p50`, percentile(values, 50), written.latency_ms[key].p50);
    wholeNumber(`$.latency_ms.${key}.p95`, percentile(values, 95), written.latency_ms[key].p95);
  }
}

export function validateDecisionEvidenceFile(
  jsonl: Uint8Array,
  sidecar: string | null,
  options: DecisionEvidenceValidateOptions = {},
): DecisionEvidenceReport {
  const problems: DecisionEvidenceProblem[] = [];
  const closeState = sidecarVerdict(jsonl, sidecar, options.allowUnclosed === true);
  let lines = countLines(jsonl);
  let decisions = 0;
  let aggregates = 0;
  let wellFormed = true;
  const facts: DecisionFact[] = [];
  const written: Array<{ readonly line: number; readonly row: AggregateRow }> = [];

  let text: string | undefined;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(jsonl);
  } catch {
    problems.push({ line: null, path: "$", code: "D9_invalid_utf8", detail: "the file is not valid UTF-8" });
  }

  if (text !== undefined) {
    const split = splitLines(text);
    lines = split.rows.length;
    split.rows.forEach((raw, index) => {
      const line = index + 1;
      const report: Report = (path, code, detail) => problems.push({ line, path, code, detail });
      let content = raw;
      if (content.endsWith("\r")) {
        report("$", "D9_crlf", CRLF_DETAIL);
        content = content.slice(0, -1);
      }
      if (!split.finalLf && line === split.rows.length) report("$", "D9_missing_final_lf", MISSING_FINAL_LF_DETAIL);
      const inspected = inspectRecordLine(content);
      if (inspected.fault !== undefined) {
        report("$", LINE_FAULT_CODES[inspected.fault.kind], inspected.fault.detail);
        wellFormed = false;
        return;
      }
      const parsed = inspected.record;
      if (inspected.canonical !== content) report("$", "D9_not_canonical", NOT_CANONICAL_DETAIL);

      if (parsed.schema !== DECISION_EVIDENCE_SCHEMA_ID) {
        report("$.schema", "D1_schema", Object.hasOwn(parsed, "schema") ? `expected ${DECISION_EVIDENCE_SCHEMA_ID}, got ${shown(parsed.schema)}` : "required key is absent");
        wellFormed = false;
        return;
      }
      const record = DECISION_EVIDENCE_RECORDS.find((kind) => kind === parsed.record);
      if (record === undefined) {
        report("$.record", "D1_schema", Object.hasOwn(parsed, "record") ? `expected one of ${DECISION_EVIDENCE_RECORDS.join(", ")}, got ${shown(parsed.record)}` : "required key is absent");
        wellFormed = false;
        return;
      }

      let typed = true;
      validateKind(parsed, { type: "object", fields: DECLARATIONS[record] }, false, "$", (path, role, detail) => {
        if (role !== "unknown_key") typed = false;
        report(path, VALUE_CODES[role], detail);
      });
      if (record === "decision") typed = checkLabelSet(parsed, report) && typed;
      else typed = checkWilsonShape(parsed, report) && typed;
      if (!typed) wellFormed = false;

      if (record === "decision") {
        decisions += 1;
        if (!typed) return;
        const row = parsed as unknown as DecisionRow;
        checkDecision(row, report);
        facts.push(factOf(line, row));
      } else {
        aggregates += 1;
        if (typed) written.push({ line, row: parsed as unknown as AggregateRow });
      }
    });
  }

  const groups = new Map<string, DecisionFact[]>();
  for (const fact of facts) {
    const key = canonicalJson(fact.group);
    const members = groups.get(key);
    if (members === undefined) groups.set(key, [fact]);
    else members.push(fact);
  }

  if (wellFormed) {
    const seen = new Set<string>();
    for (const { line, row } of written) {
      const key = canonicalJson(pickGroup(row.group));
      const members = groups.get(key);
      if (seen.has(key)) {
        problems.push({ line, path: "$.group", code: "D6_aggregate_duplicate", detail: "the group already has an aggregate line" });
        continue;
      }
      seen.add(key);
      if (members === undefined) {
        problems.push({ line, path: "$.group", code: "D6_aggregate_orphan", detail: "no decision line belongs to this group" });
        continue;
      }
      compareAggregate(line, row, members, problems);
    }
    for (const [key, members] of groups) {
      if (!seen.has(key)) {
        problems.push({ line: (members[0] as DecisionFact).line, path: "$", code: "D6_aggregate_missing", detail: "the group of this decision line has no aggregate line" });
      }
    }
  }

  if (closeState.failure !== undefined) {
    problems.push({ line: null, path: "sidecar", code: SIDECAR_CODES[closeState.failure.kind], detail: closeState.failure.detail });
  }
  return {
    valid: problems.length === 0,
    closed: closeState.closed,
    lines,
    problems,
    summary: { decisions, aggregates, groups: groups.size },
  };
}
