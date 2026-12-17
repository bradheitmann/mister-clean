import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { canonicalJson } from "../canonical-json.js";
import { CONFIDENCE_CEILING, CONFIDENCE_FLOOR, DECISION_EVIDENCE_SCHEMA_ID, WILSON_Z } from "../decision-evidence.js";

export const SOURCE = "a".repeat(64);
export const OTHER_SOURCE = "b".repeat(64);

export function sha(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export type ItemKind = "correct" | "wrong" | "abstain";

export interface Item {
  readonly input: string;
  readonly kind?: ItemKind;
  readonly p?: string;
  readonly total?: number;
  readonly decision?: number | null;
}

export interface GroupSpec {
  readonly provider?: string;
  readonly wire?: string;
  readonly question?: string;
  readonly source?: string;
  readonly harness?: string;
  readonly items: readonly Item[];
}

export function inputDigest(index: number): string {
  return sha(`input-${index}`);
}

export function makeItems(count: number, shape: (index: number) => Omit<Item, "input"> = () => ({})): Item[] {
  return Array.from({ length: count }, (_, index) => ({ input: inputDigest(index), ...shape(index) }));
}

function dec(value: number): string {
  return value.toFixed(8).replace(/0+$/u, "").replace(/\.$/u, "");
}

function percentile(values: readonly number[], numerator: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(((sorted.length - 1) * numerator + 99) / 100)] as number;
}

function wilson(correct: number, total: number): [string | null, string | null] {
  if (total === 0) return [null, null];
  const z2 = WILSON_Z * WILSON_Z;
  const share = correct / total;
  const denominator = 1 + z2 / total;
  const center = (share + z2 / (2 * total)) / denominator;
  const half = (WILSON_Z * Math.sqrt((share * (1 - share)) / total + z2 / (4 * total * total))) / denominator;
  return [dec(center - half), dec(center + half)];
}

interface Built {
  readonly decisions: Record<string, unknown>[];
  readonly aggregate: Record<string, unknown>;
}

function buildGroup(spec: GroupSpec, groupIndex: number): Built {
  const provider = spec.provider ?? "provider-a";
  const wire = spec.wire ?? "wire-a";
  const question = spec.question ?? "question-a";
  const source = spec.source ?? SOURCE;
  const harness = { id: "canary-suite", version: spec.harness ?? "v1" };
  const identity = {
    model: null,
    build: "fixture build",
    route: { wire_id: wire, provider_id: provider },
    harness,
    reasoning: { level: "provider_default", param: null },
  };
  const group = {
    identity,
    endpoint: "POST /v1/systemone",
    structured_output: "json_schema",
    temperature: null,
    cache_state: "cold",
    scoring: "trained_head",
    question_id: question,
    split: "test",
    source_sha256: source,
  };
  const decisions: Record<string, unknown>[] = [];
  const answered: { readonly correct: boolean; readonly vector: number[]; readonly labelIndex: number }[] = [];
  const decisionLatencies: number[] = [];
  const totalLatencies: number[] = [];
  spec.items.forEach((item, index) => {
    const kind = item.kind ?? "correct";
    const confidence = item.p ?? "0.8";
    const other = dec(1 - Number(confidence));
    const total = item.total ?? 100;
    const decision = item.decision === undefined ? 40 : item.decision;
    totalLatencies.push(total);
    if (decision !== null) decisionLatencies.push(decision);
    let label: string | null = null;
    let vector: string[] | null = null;
    if (kind === "correct") {
      label = "true";
      vector = [other, confidence];
      answered.push({ correct: true, vector: vector.map(Number), labelIndex: 1 });
    } else if (kind === "wrong") {
      label = "false";
      vector = [confidence, other];
      answered.push({ correct: false, vector: vector.map(Number), labelIndex: 0 });
    }
    decisions.push({
      schema: DECISION_EVIDENCE_SCHEMA_ID,
      record: "decision",
      eval_row_id: sha(`row-${groupIndex}-${index}`),
      identity,
      protocol: { endpoint: "POST /v1/systemone", structured_output: "json_schema", prompt_sha256: sha(`prompt-${index}`), temperature: null, repeat_index: 1, cache_state: "cold" },
      question: { question_id: question, question_type: "binary", abstain_allowed: true, label_set: ["false", "true"], input_sha256: item.input, prefill_tokens: 10 },
      answer: { label, abstained: kind === "abstain", parse: "ok" },
      probabilities: { vector, provenance: "native", scoring: "trained_head", raw_label_logprobs: null, logprob_coverage: null, raw_vector: null, vector_derivation: null },
      tokens: { output: 0, output_source: "route_usage" },
      latency_ms: { prefill: null, decision, total },
      latency_source: { total: "client", decision: decision === null ? "none" : "server_log", prefill: "none" },
      ground_truth: { label: "true", split: "test", source_sha256: source },
      execution: { exit_code: 0, timed_out: false },
    });
  });
  const n = spec.items.length;
  const correct = answered.filter((entry) => entry.correct).length;
  const briers = answered.map((entry) => entry.vector.reduce((sum, value, index) => sum + (value - (index === 1 ? 1 : 0)) ** 2, 0));
  const logLosses = answered.map((entry) => -Math.log(Math.min(Math.max(entry.vector[1] as number, CONFIDENCE_FLOOR), CONFIDENCE_CEILING)));
  const mean = (values: readonly number[]): number | null => (values.length === 0 ? null : values.reduce((sum, value) => sum + value, 0) / values.length);
  const bins = 10;
  const tallies = Array.from({ length: bins }, () => ({ n: 0, confidence: 0, correct: 0 }));
  for (const entry of answered) {
    const confidence = entry.vector[entry.labelIndex] as number;
    const slot = Math.min(bins - 1, Math.floor(Math.round(confidence * 100) / 10));
    const tally = tallies[slot] as { n: number; confidence: number; correct: number };
    tally.n += 1;
    tally.confidence += confidence;
    if (entry.correct) tally.correct += 1;
  }
  const eceValue = tallies.reduce((sum, tally) => (tally.n === 0 ? sum : sum + (tally.n / answered.length) * Math.abs(tally.confidence / tally.n - tally.correct / tally.n)), 0);
  const [low, high] = wilson(correct, answered.length);
  const coverage = n === 0 ? 0 : answered.length / n;
  const brier = mean(briers);
  const logLoss = mean(logLosses);
  const aggregate = {
    schema: DECISION_EVIDENCE_SCHEMA_ID,
    record: "aggregate",
    group,
    n,
    n_answered: answered.length,
    n_labeled: answered.length,
    coverage: dec(coverage),
    abstention_rate: dec(1 - coverage),
    accuracy: answered.length === 0 ? null : dec(correct / answered.length),
    wilson_95: [low, high],
    brier: brier === null ? null : dec(brier),
    log_loss: logLoss === null ? null : dec(logLoss),
    ece:
      answered.length === 0
        ? null
        : {
            bins,
            value: dec(eceValue),
            per_bin: tallies.map((tally, index) => ({
              lo: dec(index / bins),
              hi: dec((index + 1) / bins),
              n: tally.n,
              mean_confidence: tally.n === 0 ? null : dec(tally.confidence / tally.n),
              accuracy: tally.n === 0 ? null : dec(tally.correct / tally.n),
            })),
          },
    population: { native: n, logprobs: 0, generated: 0, simulated: 0 },
    latency_ms: {
      prefill: { p50: null, p95: null },
      decision: { p50: percentile(decisionLatencies, 50), p95: percentile(decisionLatencies, 95) },
      total: { p50: percentile(totalLatencies, 50), p95: percentile(totalLatencies, 95) },
    },
  };
  return { decisions, aggregate };
}

export function evidenceText(groups: readonly GroupSpec[]): string {
  const built = groups.map((spec, index) => buildGroup(spec, index));
  const lines = [...built.flatMap((entry) => entry.decisions), ...built.map((entry) => entry.aggregate)];
  return lines.map((line) => `${canonicalJson(line)}\n`).join("");
}

export function evidenceBytes(groups: readonly GroupSpec[]): { readonly bytes: Uint8Array; readonly sidecar: string } {
  const text = evidenceText(groups);
  return { bytes: new TextEncoder().encode(text), sidecar: `${sha(text)}  evidence.jsonl\n` };
}

export function writeEvidence(directory: string, name: string, groups: readonly GroupSpec[]): string {
  const text = evidenceText(groups);
  writeFileSync(join(directory, `${name}.jsonl`), text);
  writeFileSync(join(directory, `${name}.sha256`), `${sha(text)}  ${name}.jsonl\n`);
  return join(directory, `${name}.jsonl`);
}

export interface AtlasRouteSpec {
  readonly id: string;
  readonly provider: string;
  readonly wire: string;
  readonly last_verified: string;
  readonly freshness_days?: number | undefined;
  readonly status?: string;
  readonly stale?: boolean | null;
  readonly freshness?: string;
}

export interface AtlasSpec {
  readonly version?: string;
  readonly routes: readonly AtlasRouteSpec[];
  readonly cards?: readonly Record<string, unknown>[];
  readonly providers?: readonly Record<string, unknown>[];
}

export function atlasObject(spec: AtlasSpec): Record<string, unknown> {
  const routes = spec.routes.map((route) => {
    const record: Record<string, unknown> = {
      kind: "route",
      id: route.id,
      provider: route.provider,
      provider_model_id: { kind: "documented", value: route.wire },
      last_verified: route.last_verified,
      stale: route.stale ?? null,
      freshness: route.freshness ?? "current",
    };
    if (route.freshness_days !== undefined) record.freshness_days = route.freshness_days;
    if (route.status !== undefined) record.status = route.status;
    return record;
  });
  const cards = spec.cards ?? [{ kind: "card", id: "card-a", freshness_days: 30, last_verified: "2026-12-01" }];
  const providers = spec.providers ?? [{ kind: "provider", id: "provider.provider-a", freshness_days: 30, last_verified: "2026-12-01" }];
  return {
    schema: "model-atlas.export/1",
    export_version: spec.version ?? "2026.12.16-1",
    generated_at: "2026-12-16T00:00:00Z",
    as_of: "2026-12-16T00:00:00Z",
    records: [...cards, ...providers, ...routes],
  };
}

export function atlasBytes(spec: AtlasSpec): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(atlasObject(spec)));
}

export function policyObject(overrides: { readonly thresholds?: Record<string, unknown>; readonly requalify_after?: number; readonly fixture_source_sha256s?: readonly string[] } = {}): Record<string, unknown> {
  return {
    schema: "mister-clean.canary-policy/1",
    fixture_source_sha256s: overrides.fixture_source_sha256s ?? [SOURCE],
    thresholds: {
      max_accuracy_drop: "0.2",
      max_coverage_drop: "0.2",
      max_brier_rise: "0.2",
      max_ece_rise: "0.2",
      max_latency_p95_ratio: "1.5",
      min_n: 4,
      ...overrides.thresholds,
    },
    requalify_after: overrides.requalify_after ?? 2,
  };
}
