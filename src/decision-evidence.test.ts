import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { canonicalJson } from "./canonical-json.js";
import { validateDecisionEvidenceFile, type DecisionEvidenceReport } from "./decision-evidence.js";
import { validateEvalRowFile } from "./eval-row.js";

type Line = Record<string, unknown>;
type Edit = (line: Line) => void;

const FIXTURE = "valid-1.jsonl";

const G1 = 21;
const G2 = 22;
const G3 = 23;
const G4 = 24;
const G5 = 25;
const G6 = 26;

const L = {
  first: 0,
  timeout: 4,
  exitOne: 5,
  unlabeled: 6,
  invalid: 7,
  renormalized: 10,
  certain: 11,
  partial: 12,
  clipped: 13,
  abstained: 14,
  generated: 15,
  simulated: 18,
  logprobs: 19,
} as const;

function fixturePath(name: string): string {
  return fileURLToPath(new URL(`./decision-evidence.fixtures/${name}`, import.meta.url));
}

function fixtureText(): string {
  return readFileSync(fixturePath(FIXTURE), "utf8");
}

function fixtureBytes(): Uint8Array {
  return new Uint8Array(readFileSync(fixturePath(FIXTURE)));
}

function fixtureSidecar(): string {
  return readFileSync(fixturePath("valid-1.sha256"), "utf8");
}

function fixtureLines(): Line[] {
  return fixtureText()
    .split("\n")
    .filter((text) => text.length > 0)
    .map((text) => JSON.parse(text) as Line);
}

function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function checkText(text: string): DecisionEvidenceReport {
  const bytes = new TextEncoder().encode(text);
  return validateDecisionEvidenceFile(bytes, sha256(bytes));
}

function checkLines(lines: readonly Line[]): DecisionEvidenceReport {
  return checkText(lines.map((line) => `${canonicalJson(line)}\n`).join(""));
}

function brief(report: DecisionEvidenceReport): string[] {
  return report.problems.map((problem) => `${problem.line === null ? "-" : problem.line} ${problem.path} ${problem.code}`);
}

function problemsOf(index: number, edit: Edit): string[] {
  const lines = fixtureLines();
  edit(lines[index] as Line);
  return brief(checkLines(lines));
}

function at(index: number, path: string, code: string): string {
  return `${index + 1} ${path} ${code}`;
}

function child(parent: Line, key: string): Line {
  return parent[key] as Line;
}

function dropKey(parent: Line, key: string): void {
  Reflect.deleteProperty(parent, key);
}

function probabilities(line: Line): Line {
  return child(line, "probabilities");
}

function fixtureReport(): DecisionEvidenceReport {
  return validateDecisionEvidenceFile(fixtureBytes(), fixtureSidecar());
}

function aggregateFields(index: number): Line {
  const line = fixtureLines()[index] as Line;
  const fields: Line = { ...line };
  dropKey(fields, "schema");
  dropKey(fields, "record");
  dropKey(fields, "group");
  return fields;
}

function bins(rows: ReadonlyArray<readonly [number, string | null, string | null]>): Line[] {
  return rows.map(([n, mean, accuracy], i) => ({
    lo: i === 0 ? "0" : `0.${i}`,
    hi: i === 9 ? "1" : `0.${i + 1}`,
    n,
    mean_confidence: mean,
    accuracy,
  }));
}

const NONE = [0, null, null] as const;

const EXPECTED_G1: Line = {
  n: 8,
  n_answered: 5,
  n_labeled: 4,
  coverage: "0.625",
  abstention_rate: "0.375",
  accuracy: "0.75",
  wilson_95: ["0.30064184", "0.95441274"],
  brier: "0.37125",
  log_loss: "0.53257847",
  ece: {
    bins: 10,
    value: "0.3625",
    per_bin: bins([NONE, NONE, NONE, NONE, NONE, [1, "0.55", "1"], NONE, [1, "0.7", "0"], [1, "0.8", "1"], [1, "0.9", "1"]]),
  },
  population: { native: 8, logprobs: 0, generated: 0, simulated: 0 },
  latency_ms: { prefill: { p50: null, p95: null }, decision: { p50: 42, p95: 50 }, total: { p50: 110, p95: 5000 } },
};

const EXPECTED_G2: Line = {
  n: 2,
  n_answered: 2,
  n_labeled: 2,
  coverage: "1",
  abstention_rate: "0",
  accuracy: "0.5",
  wilson_95: ["0.0945312", "0.9054688"],
  brier: "0.65",
  log_loss: "0.85739921",
  ece: {
    bins: 10,
    value: "0.55",
    per_bin: bins([NONE, NONE, NONE, NONE, NONE, NONE, [1, "0.6", "1"], [1, "0.7", "0"], NONE, NONE]),
  },
  population: { native: 2, logprobs: 0, generated: 0, simulated: 0 },
  latency_ms: { prefill: { p50: null, p95: null }, decision: { p50: 66, p95: 66 }, total: { p50: 80, p95: 80 } },
};

const EXPECTED_G3: Line = {
  n: 5,
  n_answered: 4,
  n_labeled: 4,
  coverage: "0.8",
  abstention_rate: "0.2",
  accuracy: "0.5",
  wilson_95: ["0.15003899", "0.84996101"],
  brier: "0.85126525",
  log_loss: "9.16478498",
  ece: {
    bins: 10,
    value: "0.55001",
    per_bin: bins([NONE, NONE, NONE, [1, "0.39996", "1"], NONE, NONE, [1, "0.6", "0"], NONE, NONE, [2, "1", "0.5"]]),
  },
  population: { native: 5, logprobs: 0, generated: 0, simulated: 0 },
  latency_ms: { prefill: { p50: null, p95: null }, decision: { p50: null, p95: null }, total: { p50: 190, p95: 210 } },
};

const EXPECTED_G4: Line = {
  n: 4,
  n_answered: 4,
  n_labeled: 4,
  coverage: "1",
  abstention_rate: "0",
  accuracy: "0.75",
  wilson_95: ["0.30064184", "0.95441274"],
  brier: "0.49333333",
  log_loss: "0.69049112",
  ece: {
    bins: 10,
    value: "0.4",
    per_bin: bins([NONE, NONE, NONE, NONE, NONE, NONE, NONE, [1, "0.7", "1"], [1, "0.8", "0"], [1, "0.9", "1"]]),
  },
  population: { native: 0, logprobs: 0, generated: 3, simulated: 1 },
  latency_ms: { prefill: { p50: 55, p95: 60 }, decision: { p50: 450, p95: 500 }, total: { p50: 800, p95: 900 } },
};

const EXPECTED_G5: Line = {
  n: 1,
  n_answered: 1,
  n_labeled: 1,
  coverage: "1",
  abstention_rate: "0",
  accuracy: "1",
  wilson_95: ["0.20654931", "1"],
  brier: "0.02",
  log_loss: "0.10536052",
  ece: { bins: 10, value: "0.1", per_bin: bins([NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE, [1, "0.9", "1"]]) },
  population: { native: 0, logprobs: 1, generated: 0, simulated: 0 },
  latency_ms: { prefill: { p50: 70, p95: 70 }, decision: { p50: 520, p95: 520 }, total: { p50: 650, p95: 650 } },
};

const EXPECTED_G6: Line = {
  n: 1,
  n_answered: 1,
  n_labeled: 0,
  coverage: "1",
  abstention_rate: "0",
  accuracy: null,
  wilson_95: [null, null],
  brier: null,
  log_loss: null,
  ece: null,
  population: { native: 0, logprobs: 0, generated: 1, simulated: 0 },
  latency_ms: { prefill: { p50: null, p95: null }, decision: { p50: null, p95: null }, total: { p50: 500, p95: 500 } },
};

describe("valid fixture", () => {
  it("accepts the closed fixture with no problem and counts decisions, aggregates and groups", () => {
    const report = fixtureReport();
    expect(report.problems).toEqual([]);
    expect(report).toMatchObject({ valid: true, closed: "sidecar_match", lines: 27, summary: { decisions: 21, aggregates: 6, groups: 6 } });
  });

  it("covers the decision cases the contract names", () => {
    const lines = fixtureLines();
    const decisions = lines.filter((line) => line.record === "decision");
    const answer = (line: Line): Line => child(line, "answer");
    const question = (line: Line): Line => child(line, "question");
    const execution = (line: Line): Line => child(line, "execution");
    const truth = (line: Line): Line => child(line, "ground_truth");
    const tokens = (line: Line): Line => child(line, "tokens");
    const source = (line: Line): Line => child(line, "latency_source");

    expect(
      decisions.some(
        (line) =>
          question(line).question_type === "binary" &&
          probabilities(line).provenance === "native" &&
          probabilities(line).scoring === "trained_head" &&
          probabilities(line).vector_derivation === "binary_complement",
      ),
    ).toBe(true);
    const optionScored = decisions.filter((line) => question(line).question_type === "binary" && probabilities(line).scoring === "option_scoring");
    expect(optionScored.length).toBeGreaterThan(0);
    for (const line of optionScored) {
      const partner = decisions.find(
        (other) =>
          probabilities(other).scoring === "trained_head" &&
          question(other).question_id === question(line).question_id &&
          question(other).input_sha256 === question(line).input_sha256 &&
          truth(other).split === truth(line).split,
      );
      expect(partner).toBeDefined();
    }
    expect(
      decisions.some((line) => probabilities(line).vector_derivation === "renormalized" && question(line).question_type === "multiclass" && Array.isArray(probabilities(line).raw_vector)),
    ).toBe(true);
    expect(decisions.some((line) => probabilities(line).provenance === "generated")).toBe(true);
    expect(decisions.some((line) => probabilities(line).provenance === "simulated")).toBe(true);
    expect(decisions.some((line) => answer(line).abstained === true && answer(line).label === null && question(line).abstain_allowed === true)).toBe(true);
    expect(decisions.some((line) => answer(line).parse === "invalid")).toBe(true);
    expect(decisions.some((line) => execution(line).timed_out === true)).toBe(true);
    expect(decisions.some((line) => execution(line).exit_code === 1 && answer(line).label !== null)).toBe(true);
    expect(decisions.some((line) => truth(line).label === null)).toBe(true);
    expect(decisions.some((line) => tokens(line).output === 0 && tokens(line).output_source === "route_usage")).toBe(true);
    expect(decisions.some((line) => source(line).decision === "server_log" && source(line).prefill === "server_log")).toBe(true);
    const rawSums = decisions
      .map((line) => probabilities(line).raw_vector)
      .filter((value): value is string[] => Array.isArray(value))
      .map((vector) => vector.reduce((sum, entry) => sum + Number(entry), 0));
    expect(rawSums.some((sum) => Math.abs(sum - 1.0001) < 1e-9)).toBe(true);
    expect(lines.filter((line) => line.record === "aggregate")).toHaveLength(6);
  });
});

describe("D1 schema and closed keys", () => {
  it("refuses a schema value or record kind outside the declaration", () => {
    expect(problemsOf(L.first, (line) => (line.schema = "mister-clean.decision-evidence/2"))).toContain(at(L.first, "$.schema", "D1_schema"));
    expect(problemsOf(L.first, (line) => dropKey(line, "schema"))).toContain(at(L.first, "$.schema", "D1_schema"));
    expect(problemsOf(L.first, (line) => (line.record = "verdict"))).toContain(at(L.first, "$.record", "D1_schema"));
    expect(problemsOf(L.first, (line) => dropKey(line, "record"))).toContain(at(L.first, "$.record", "D1_schema"));
  });

  it("refuses a key the declaration does not name, at any depth", () => {
    expect(problemsOf(L.first, (line) => (line.tier = "system_one"))).toEqual([at(L.first, "$.tier", "D1_unknown_key")]);
    expect(problemsOf(L.first, (line) => (child(line, "tokens").total = 3))).toEqual([at(L.first, "$.tokens.total", "D1_unknown_key")]);
    expect(problemsOf(L.first, (line) => (child(child(line, "identity"), "route").region = "x"))).toEqual([at(L.first, "$.identity.route.region", "D1_unknown_key")]);
  });

  it("refuses a declared key that is absent, nullable or not", () => {
    expect(problemsOf(L.first, (line) => dropKey(child(line, "tokens"), "output_source"))).toEqual([at(L.first, "$.tokens.output_source", "D1_missing_key")]);
    expect(problemsOf(L.first, (line) => dropKey(probabilities(line), "logprob_coverage"))).toEqual([at(L.first, "$.probabilities.logprob_coverage", "D1_missing_key")]);
    expect(problemsOf(L.first, (line) => dropKey(line, "eval_row_id"))).toEqual([at(L.first, "$.eval_row_id", "D1_missing_key")]);
  });

  it("refuses a value of the wrong type, set, pattern or bound", () => {
    const coverage = at(L.first, "$.probabilities.logprob_coverage", "D1_type");
    expect(problemsOf(L.first, (line) => (probabilities(line).logprob_coverage = "1e-3"))).toEqual([coverage]);
    expect(problemsOf(L.first, (line) => (probabilities(line).logprob_coverage = "0.123456789"))).toEqual([coverage]);
    expect(problemsOf(L.first, (line) => (probabilities(line).logprob_coverage = "-0.5"))).toEqual([coverage]);
    expect(problemsOf(L.first, (line) => (line.eval_row_id = "ABC"))).toEqual([at(L.first, "$.eval_row_id", "D1_type")]);
    expect(problemsOf(L.first, (line) => (child(child(line, "identity"), "route").wire_id = 7))).toEqual([at(L.first, "$.identity.route.wire_id", "D1_type")]);
    expect(problemsOf(L.first, (line) => (child(line, "identity").model = "clef-flash"))).toEqual([at(L.first, "$.identity.model", "D1_type")]);
    expect(problemsOf(L.first, (line) => (child(line, "protocol").cache_state = "tepid"))).toEqual([at(L.first, "$.protocol.cache_state", "D1_type")]);
    expect(problemsOf(L.first, (line) => (child(line, "protocol").repeat_index = 0))).toEqual([at(L.first, "$.protocol.repeat_index", "D1_type")]);
    expect(problemsOf(L.first, (line) => (child(line, "question").abstain_allowed = "no"))).toEqual([at(L.first, "$.question.abstain_allowed", "D1_type")]);
    expect(problemsOf(L.first, (line) => (child(line, "question").question_type = "multilabel"))).toEqual([at(L.first, "$.question.question_type", "D1_type")]);
    expect(problemsOf(L.first, (line) => (child(line, "latency_ms").total = 1.5))).toEqual([at(L.first, "$.latency_ms.total", "D1_type")]);
    expect(problemsOf(L.first, (line) => (child(line, "latency_ms").total = null))).toEqual([at(L.first, "$.latency_ms.total", "D1_type")]);
    expect(problemsOf(L.first, (line) => (child(line, "execution").exit_code = "0"))).toEqual([at(L.first, "$.execution.exit_code", "D1_type")]);
  });

  it("accepts a null model and a raw_label_logprobs entry with a leading minus or null", () => {
    expect(problemsOf(L.logprobs, (line) => (probabilities(line).raw_label_logprobs = ["-0.5", "-1.25"]))).toEqual([]);
    expect(problemsOf(L.logprobs, (line) => (probabilities(line).raw_label_logprobs = ["--0.5", null]))).toEqual([at(L.logprobs, "$.probabilities.raw_label_logprobs[0]", "D1_type")]);
    expect(problemsOf(L.logprobs, (line) => (probabilities(line).raw_label_logprobs = ["0.5", null]))).toEqual([]);
  });

  it("refuses a label_set that is not unique, non-empty and sized for the question type", () => {
    const labels = (set: unknown[]) => (line: Line) => (child(line, "question").label_set = set);
    const path = at(L.invalid, "$.question.label_set", "D1_type");
    expect(problemsOf(L.invalid, labels(["false", "true", "maybe"]))).toEqual([path]);
    expect(problemsOf(L.invalid, labels(["true"]))).toEqual([path]);
    expect(problemsOf(L.invalid, labels(["true", "true"]))).toEqual([path]);
    expect(problemsOf(L.invalid, labels(["true", ""]))).toEqual([path]);
    expect(problemsOf(L.invalid, labels(["false", 1]))).toEqual([at(L.invalid, "$.question.label_set[1]", "D1_type")]);
  });

  it("accepts a two-label multiclass question and refuses a one-label one", () => {
    expect(problemsOf(L.abstained, (line) => (child(line, "question").label_set = ["fail", "pass"]))).toEqual([]);
    expect(problemsOf(L.abstained, (line) => (child(line, "question").label_set = ["fail"]))).toEqual([at(L.abstained, "$.question.label_set", "D1_type")]);
  });

  it("refuses a line that is not a JSON object", () => {
    const lines = fixtureLines();
    const text = `${lines.map((line) => canonicalJson(line)).join("\n")}\n[]\n`;
    expect(brief(checkText(text))).toContain("28 $ D1_type");
  });
});

describe("D2 alignment", () => {
  it("refuses a vector, raw_vector or raw_label_logprobs whose length is not the label count", () => {
    expect(problemsOf(L.invalid, (line) => (probabilities(line).vector = ["0.5", "0.3", "0.2"]))).toEqual([at(L.invalid, "$.probabilities.vector", "D2_misaligned")]);
    expect(problemsOf(L.renormalized, (line) => (probabilities(line).raw_vector = ["0.4", "0.35", "0.2501", "0"]))).toEqual([at(L.renormalized, "$.probabilities.raw_vector", "D2_misaligned")]);
    expect(problemsOf(L.logprobs, (line) => (probabilities(line).raw_label_logprobs = ["-0.1", "-2.3", "-4"]))).toEqual([at(L.logprobs, "$.probabilities.raw_label_logprobs", "D2_misaligned")]);
  });

  it("refuses an answer label or ground-truth label that is not in the label_set", () => {
    expect(problemsOf(L.timeout, (line) => (child(line, "answer").label = "yes"))).toEqual([at(L.timeout, "$.answer.label", "D2_label_not_in_set")]);
    expect(problemsOf(L.invalid, (line) => (child(line, "ground_truth").label = "maybe"))).toEqual([at(L.invalid, "$.ground_truth.label", "D2_label_not_in_set")]);
  });
});

describe("D3 vector", () => {
  it("refuses a vector entry above 1, with the sum that follows from it", () => {
    expect(problemsOf(L.invalid, (line) => (probabilities(line).vector = ["1.5", "0"]))).toEqual([
      at(L.invalid, "$.probabilities.vector[0]", "D3_out_of_range"),
      at(L.invalid, "$.probabilities.vector", "D3_vector_sum"),
    ]);
  });

  it("refuses a raw_vector entry above 1 and a logprob_coverage outside [0, 1]", () => {
    expect(problemsOf(L.renormalized, (line) => (probabilities(line).raw_vector = ["1.2", "0.35", "0.2501"]))).toContain(at(L.renormalized, "$.probabilities.raw_vector[0]", "D3_out_of_range"));
    expect(problemsOf(L.logprobs, (line) => (probabilities(line).logprob_coverage = "1.5"))).toEqual([at(L.logprobs, "$.probabilities.logprob_coverage", "D3_out_of_range")]);
  });

  it("refuses a vector that does not sum to 1 within 1e-6, and accepts one on the boundary", () => {
    const sum = at(L.invalid, "$.probabilities.vector", "D3_vector_sum");
    expect(problemsOf(L.invalid, (line) => (probabilities(line).vector = ["0.5", "0.4"]))).toEqual([sum]);
    expect(problemsOf(L.invalid, (line) => (probabilities(line).vector = ["0.5", "0.5000011"]))).toEqual([sum]);
    expect(problemsOf(L.invalid, (line) => (probabilities(line).vector = ["0.5", "0.500001"]))).toEqual([]);
    expect(problemsOf(L.invalid, (line) => (probabilities(line).vector = ["0.5", "0.499999"]))).toEqual([]);
  });
});

describe("D5 tokens", () => {
  it("requires tokens.output null exactly when output_source is none, and accepts a literal 0", () => {
    expect(problemsOf(L.first, (line) => (child(line, "tokens").output = null))).toEqual([at(L.first, "$.tokens.output", "D5_output_tokens")]);
    expect(problemsOf(L.timeout, (line) => (child(line, "tokens").output = 5))).toEqual([at(L.timeout, "$.tokens.output", "D5_output_tokens")]);
    expect(problemsOf(L.first, (line) => (child(line, "tokens").output = 0))).toEqual([]);
  });
});

describe("D7 answer", () => {
  it("makes abstained true exactly when the label is null and the parse is ok", () => {
    expect(problemsOf(L.abstained, (line) => (child(line, "answer").label = "fail"))).toEqual([at(L.abstained, "$.answer.abstained", "D7_answer")]);
    expect(problemsOf(L.invalid, (line) => (child(line, "answer").parse = "ok"))).toEqual([at(L.invalid, "$.answer.abstained", "D7_answer")]);
    expect(problemsOf(L.abstained, (line) => (child(line, "answer").parse = "invalid"))).toEqual([at(L.abstained, "$.answer.abstained", "D7_answer")]);
  });

  it("refuses a label on a line whose parse is invalid or empty", () => {
    expect(problemsOf(L.timeout, (line) => (child(line, "answer").parse = "invalid"))).toEqual([at(L.timeout, "$.answer.label", "D7_answer")]);
    expect(problemsOf(L.timeout, (line) => (child(line, "answer").parse = "empty"))).toEqual([at(L.timeout, "$.answer.label", "D7_answer")]);
  });

  it("accepts a null label with parse empty and abstained false", () => {
    expect(problemsOf(L.invalid, (line) => (child(line, "answer").parse = "empty"))).toEqual([]);
  });
});

describe("D10 latency source and binary complement", () => {
  it("requires latency_source to agree with which latency fields are null, with total from the client", () => {
    const source = (key: string, value: string) => (line: Line) => (child(line, "latency_source")[key] = value);
    expect(problemsOf(L.first, source("decision", "none"))).toEqual([at(L.first, "$.latency_source.decision", "D10_latency_source")]);
    expect(problemsOf(L.invalid, source("decision", "client"))).toEqual([at(L.invalid, "$.latency_source.decision", "D10_latency_source")]);
    expect(problemsOf(L.first, source("prefill", "server_log"))).toEqual([at(L.first, "$.latency_source.prefill", "D10_latency_source")]);
    expect(problemsOf(L.generated, source("prefill", "none"))).toEqual([at(L.generated, "$.latency_source.prefill", "D10_latency_source")]);
    expect(problemsOf(L.first, source("total", "none"))).toEqual([at(L.first, "$.latency_source.total", "D10_latency_source")]);
    expect(problemsOf(L.first, source("total", "server_log"))).toEqual([at(L.first, "$.latency_source.total", "D10_latency_source")]);
  });

  it("allows binary_complement only on a native binary vector", () => {
    const derivation = (value: string | null) => (line: Line) => (probabilities(line).vector_derivation = value);
    expect(problemsOf(L.partial, derivation("binary_complement"))).toEqual([at(L.partial, "$.probabilities.vector_derivation", "D10_binary_complement")]);
    expect(problemsOf(L.generated, derivation("binary_complement"))).toEqual([at(L.generated, "$.probabilities.vector_derivation", "D10_binary_complement")]);
    expect(problemsOf(L.invalid, derivation("binary_complement"))).toEqual([at(L.invalid, "$.probabilities.vector_derivation", "D10_binary_complement")]);
  });

  it("decides the complement sum in exact decimal arithmetic", () => {
    const path = at(L.unlabeled, "$.probabilities.vector_derivation", "D10_binary_complement");
    expect(problemsOf(L.unlabeled, (line) => (probabilities(line).vector = ["0.35", "0.65000001"]))).toEqual([path]);
    expect(problemsOf(L.unlabeled, (line) => (probabilities(line).vector = ["0.34999999", "0.65"]))).toEqual([path]);
    expect(problemsOf(L.unlabeled, (line) => (probabilities(line).vector = ["0.35000000", "0.65000000"]))).toEqual([]);
  });
});

describe("D11 derivation", () => {
  const raw = (values: string[] | null) => (line: Line) => {
    probabilities(line).raw_vector = values;
  };

  it("requires a raw_vector, a nonzero sum, and vector entries equal to raw over sum", () => {
    const rawPath = at(L.renormalized, "$.probabilities.raw_vector", "D11_derivation");
    expect(problemsOf(L.renormalized, raw(null))).toEqual([rawPath]);
    expect(problemsOf(L.renormalized, raw(["0", "0", "0"]))).toEqual([rawPath]);
    expect(problemsOf(L.renormalized, (line) => (probabilities(line).vector = ["0.39996", "0.349965", "0.2500755"]))).toContain(at(L.renormalized, "$.probabilities.vector[2]", "D11_derivation"));
    expect(problemsOf(L.renormalized, (line) => (probabilities(line).vector = null))).toContain(at(L.renormalized, "$.probabilities.vector", "D11_derivation"));
  });

  it("accepts a raw_vector sum within label count times 0.5e-4 of 1 and refuses one past it", () => {
    const rawPath = at(L.renormalized, "$.probabilities.raw_vector", "D11_derivation");
    expect(problemsOf(L.renormalized, raw(["0.4", "0.35", "0.2501"]))).toEqual([]);
    expect(problemsOf(L.renormalized, raw(["0.4", "0.35", "0.25"]))).not.toContain(rawPath);
    expect(problemsOf(L.renormalized, raw(["0.4", "0.35", "0.25"]))).toContain(at(L.renormalized, "$.probabilities.vector[0]", "D11_derivation"));
    expect(problemsOf(L.renormalized, raw(["0.4", "0.35", "0.25015"]))).not.toContain(rawPath);
    expect(problemsOf(L.renormalized, raw(["0.4", "0.35", "0.250151"]))).toContain(rawPath);
    expect(problemsOf(L.renormalized, raw(["0.4", "0.35", "0.24985"]))).not.toContain(rawPath);
    expect(problemsOf(L.renormalized, raw(["0.4", "0.35", "0.249849"]))).toContain(rawPath);
  });

  it("allows a raw_vector only with renormalized", () => {
    expect(problemsOf(L.certain, raw(["0", "0", "1"]))).toEqual([at(L.certain, "$.probabilities.raw_vector", "D11_derivation")]);
  });
});

describe("D12 scoring", () => {
  it("requires scoring exactly when provenance is native", () => {
    expect(problemsOf(L.generated, (line) => (probabilities(line).scoring = "trained_head"))).toContain(at(L.generated, "$.probabilities.scoring", "D12_scoring"));
    expect(problemsOf(L.first, (line) => (probabilities(line).scoring = null))).toContain(at(L.first, "$.probabilities.scoring", "D12_scoring"));
    expect(problemsOf(L.simulated, (line) => (probabilities(line).scoring = "option_scoring"))).toContain(at(L.simulated, "$.probabilities.scoring", "D12_scoring"));
    expect(problemsOf(L.logprobs, (line) => (probabilities(line).scoring = "option_scoring"))).toContain(at(L.logprobs, "$.probabilities.scoring", "D12_scoring"));
  });
});

describe("aggregate recomputation", () => {
  it("matches the Wilson bounds worked by hand at z = 1.959964", () => {
    expect(fixtureReport().problems).toEqual([]);
    expect(aggregateFields(G1).wilson_95).toEqual(["0.30064184", "0.95441274"]);
    expect(aggregateFields(G2).wilson_95).toEqual(["0.0945312", "0.9054688"]);
    expect(aggregateFields(G3).wilson_95).toEqual(["0.15003899", "0.84996101"]);
    expect(aggregateFields(G5).wilson_95).toEqual(["0.20654931", "1"]);
    expect(aggregateFields(G6).wilson_95).toEqual([null, null]);
  });

  it("matches the Brier score and log loss worked by hand, with a 3-label question in the sum", () => {
    expect(fixtureReport().problems).toEqual([]);
    expect(aggregateFields(G1)).toMatchObject({ brier: "0.37125", log_loss: "0.53257847" });
    expect(aggregateFields(G2)).toMatchObject({ brier: "0.65", log_loss: "0.85739921" });
    expect(aggregateFields(G3)).toMatchObject({ brier: "0.85126525", log_loss: "9.16478498" });
    expect(aggregateFields(G4)).toMatchObject({ brier: "0.49333333", log_loss: "0.69049112" });
    expect(aggregateFields(G5)).toMatchObject({ brier: "0.02", log_loss: "0.10536052" });
  });

  it("matches the ECE value and every per-bin row worked by hand, including a confidence of exactly 1", () => {
    expect(fixtureReport().problems).toEqual([]);
    expect(aggregateFields(G1).ece).toEqual(EXPECTED_G1.ece);
    expect(aggregateFields(G2).ece).toEqual(EXPECTED_G2.ece);
    expect(aggregateFields(G3).ece).toEqual(EXPECTED_G3.ece);
    expect(aggregateFields(G4).ece).toEqual(EXPECTED_G4.ece);
    expect(aggregateFields(G5).ece).toEqual(EXPECTED_G5.ece);
  });

  it("holds every aggregate field at the literal numbers worked by hand", () => {
    expect(fixtureReport().problems).toEqual([]);
    expect(aggregateFields(G1)).toEqual(EXPECTED_G1);
    expect(aggregateFields(G2)).toEqual(EXPECTED_G2);
    expect(aggregateFields(G3)).toEqual(EXPECTED_G3);
    expect(aggregateFields(G4)).toEqual(EXPECTED_G4);
    expect(aggregateFields(G5)).toEqual(EXPECTED_G5);
    expect(aggregateFields(G6)).toEqual(EXPECTED_G6);
  });

  it("keeps trained_head and option_scoring in separate aggregates, each with only its own lines", () => {
    const lines = fixtureLines();
    const first = lines[G1] as Line;
    const second = lines[G2] as Line;
    const withoutScoring = (line: Line): string => {
      const group = { ...child(line, "group") };
      dropKey(group, "scoring");
      return canonicalJson(group);
    };
    expect(withoutScoring(first)).toBe(withoutScoring(second));
    expect(child(first, "group").scoring).toBe("trained_head");
    expect(child(second, "group").scoring).toBe("option_scoring");
    expect(first.n).toBe(8);
    expect(second.n).toBe(2);
    expect(fixtureReport().problems).toEqual([]);
  });

  it("counts n_answered without a timed-out line, a nonzero exit, an abstention or an empty label", () => {
    expect(aggregateFields(G1)).toMatchObject({ n: 8, n_answered: 5, n_labeled: 4 });
    expect(problemsOf(G1, (line) => (line.n_answered = 7))).toEqual([at(G1, "$.n_answered", "D6_aggregate_mismatch")]);
    expect(problemsOf(G1, (line) => (line.n_answered = 6))).toEqual([at(G1, "$.n_answered", "D6_aggregate_mismatch")]);
  });

  it("leaves a simulated line out of the calibration population but keeps it in accuracy and population", () => {
    expect(aggregateFields(G4)).toMatchObject({ n_answered: 4, n_labeled: 4, accuracy: "0.75", brier: "0.49333333", population: { generated: 3, simulated: 1 } });
    expect(fixtureReport().problems).toEqual([]);
  });

  it("writes accuracy, Wilson bounds and calibration as null when nothing is labeled", () => {
    expect(aggregateFields(G6)).toMatchObject({ n_labeled: 0, accuracy: null, wilson_95: [null, null], brier: null, log_loss: null, ece: null });
    expect(problemsOf(G6, (line) => (line.accuracy = "0"))).toEqual([at(G6, "$.accuracy", "D6_aggregate_mismatch")]);
    expect(problemsOf(G6, (line) => (line.brier = "0"))).toEqual([at(G6, "$.brier", "D6_aggregate_mismatch")]);
    expect(problemsOf(G6, (line) => (line.ece = { bins: 10, value: "0", per_bin: bins([NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE, NONE]) }))).toEqual([at(G6, "$.ece", "D6_aggregate_mismatch")]);
  });

  it("refuses an aggregate changed at each recomputed key with D6_aggregate_mismatch at that path", () => {
    const cases: ReadonlyArray<readonly [Edit, string]> = [
      [(line) => (line.n = 9), "$.n"],
      [(line) => (line.n_answered = 4), "$.n_answered"],
      [(line) => (line.n_labeled = 5), "$.n_labeled"],
      [(line) => (line.coverage = "0.5"), "$.coverage"],
      [(line) => (line.abstention_rate = "0.5"), "$.abstention_rate"],
      [(line) => (line.accuracy = "0.7"), "$.accuracy"],
      [(line) => (line.wilson_95 = ["0.30064284", "0.95441274"]), "$.wilson_95[0]"],
      [(line) => (line.wilson_95 = ["0.30064184", "0.95441374"]), "$.wilson_95[1]"],
      [(line) => (line.brier = "0.37126"), "$.brier"],
      [(line) => (line.log_loss = "0.53258"), "$.log_loss"],
      [(line) => (child(line, "ece").value = "0.3626"), "$.ece.value"],
      [(line) => ((child(line, "ece").per_bin as Line[])[5] = { lo: "0.5", hi: "0.6", n: 2, mean_confidence: "0.55", accuracy: "1" }), "$.ece.per_bin[5].n"],
      [(line) => ((child(line, "ece").per_bin as Line[])[7] = { lo: "0.7", hi: "0.8", n: 1, mean_confidence: "0.71", accuracy: "0" }), "$.ece.per_bin[7].mean_confidence"],
      [(line) => ((child(line, "ece").per_bin as Line[])[7] = { lo: "0.7", hi: "0.8", n: 1, mean_confidence: "0.7", accuracy: "1" }), "$.ece.per_bin[7].accuracy"],
      [(line) => ((child(line, "ece").per_bin as Line[])[7] = { lo: "0.71", hi: "0.8", n: 1, mean_confidence: "0.7", accuracy: "0" }), "$.ece.per_bin[7].lo"],
      [(line) => ((child(line, "ece").per_bin as Line[])[0] = { lo: "0", hi: "0.1", n: 1, mean_confidence: null, accuracy: null }), "$.ece.per_bin[0].n"],
      [(line) => (child(line, "population").native = 7), "$.population.native"],
      [(line) => (child(line, "population").simulated = 1), "$.population.simulated"],
      [(line) => (child(child(line, "latency_ms"), "total").p50 = 111), "$.latency_ms.total.p50"],
      [(line) => (child(child(line, "latency_ms"), "total").p95 = 130), "$.latency_ms.total.p95"],
      [(line) => (child(child(line, "latency_ms"), "decision").p50 = 40), "$.latency_ms.decision.p50"],
      [(line) => (child(child(line, "latency_ms"), "prefill").p50 = 5), "$.latency_ms.prefill.p50"],
    ];
    for (const [edit, path] of cases) expect(problemsOf(G1, edit)).toEqual([at(G1, path, "D6_aggregate_mismatch")]);
  });

  it("refuses an ece whose per_bin does not list every bin it declares", () => {
    expect(problemsOf(G1, (line) => (child(line, "ece").bins = 5))).toContain(at(G1, "$.ece.per_bin", "D6_aggregate_mismatch"));
    expect(problemsOf(G1, (line) => ((child(line, "ece").per_bin as Line[]).length = 9))).toContain(at(G1, "$.ece.per_bin", "D6_aggregate_mismatch"));
  });

  it("accepts a written decimal within 1e-7 of the recomputed one and refuses one beyond it", () => {
    expect(problemsOf(G1, (line) => (line.brier = "0.37125005"))).toEqual([]);
    expect(problemsOf(G1, (line) => (line.brier = "0.37124995"))).toEqual([]);
    expect(problemsOf(G1, (line) => (line.brier = "0.3712502"))).toEqual([at(G1, "$.brier", "D6_aggregate_mismatch")]);
    expect(problemsOf(G1, (line) => (line.brier = "0.3712498"))).toEqual([at(G1, "$.brier", "D6_aggregate_mismatch")]);
  });

  it("takes the percentile at index ceil((m - 1) * p) of the sorted non-null values", () => {
    expect(aggregateFields(G1).latency_ms).toEqual({ prefill: { p50: null, p95: null }, decision: { p50: 42, p95: 50 }, total: { p50: 110, p95: 5000 } });
    expect(aggregateFields(G4).latency_ms).toEqual({ prefill: { p50: 55, p95: 60 }, decision: { p50: 450, p95: 500 }, total: { p50: 800, p95: 900 } });
    expect(fixtureReport().problems).toEqual([]);
  });

  it("refuses a group present among the decision lines that has no aggregate", () => {
    const lines = fixtureLines();
    lines.splice(G2, 1);
    expect(brief(checkLines(lines))).toEqual(["9 $ D6_aggregate_missing"]);
  });

  it("refuses a group that has two aggregates", () => {
    const lines = fixtureLines();
    lines.push(structuredClone(lines[G2] as Line));
    expect(brief(checkLines(lines))).toEqual(["28 $.group D6_aggregate_duplicate"]);
  });

  it("refuses an aggregate whose group has no decision line", () => {
    const lines = fixtureLines();
    const orphan = structuredClone(lines[G2] as Line);
    child(orphan, "group").question_id = "no_such_question";
    lines.push(orphan);
    expect(brief(checkLines(lines))).toEqual(["28 $.group D6_aggregate_orphan"]);
  });

  it("refuses an aggregate with the extra key output_tokens_total", () => {
    expect(problemsOf(G1, (line) => (line.output_tokens_total = 0))).toEqual([at(G1, "$.output_tokens_total", "D1_unknown_key")]);
  });

  it("types each aggregate key", () => {
    expect(problemsOf(G1, (line) => (line.wilson_95 = ["0.3", "0.9", "1"]))).toContain(at(G1, "$.wilson_95", "D1_type"));
    expect(problemsOf(G1, (line) => (line.n = "8"))).toContain(at(G1, "$.n", "D1_type"));
    expect(problemsOf(G1, (line) => (line.brier = "1e-3"))).toContain(at(G1, "$.brier", "D1_type"));
    expect(problemsOf(G1, (line) => (child(line, "ece").bins = 0))).toContain(at(G1, "$.ece.bins", "D1_type"));
    expect(problemsOf(G1, (line) => dropKey(child(line, "population"), "simulated"))).toContain(at(G1, "$.population.simulated", "D1_missing_key"));
    expect(problemsOf(G1, (line) => ((child(line, "group") as Line).scoring = "head"))).toContain(at(G1, "$.group.scoring", "D1_type"));
  });
});

describe("file form and sidecar", () => {
  const lineTexts = (): string[] => fixtureText().split("\n");

  it("refuses a CRLF line ending", () => {
    const parts = lineTexts();
    parts[2] = `${parts[2] as string}\r`;
    expect(brief(checkText(parts.join("\n")))).toEqual(["3 $ D9_crlf"]);
  });

  it("refuses a line that is not canonical JSON", () => {
    const parts = lineTexts();
    parts[1] = (parts[1] as string).replace('"record":"decision"', '"record": "decision"');
    expect(brief(checkText(parts.join("\n")))).toEqual(["2 $ D9_not_canonical"]);
  });

  it("refuses a missing final LF, a blank line, a line that is not JSON and bytes that are not UTF-8", () => {
    expect(brief(checkText(fixtureText().slice(0, -1)))).toEqual(["27 $ D9_missing_final_lf"]);
    const blank = lineTexts();
    blank.splice(3, 0, "");
    expect(brief(checkText(blank.join("\n")))).toEqual(["4 $ D9_blank_line"]);
    const broken = lineTexts();
    broken[1] = "{";
    expect(brief(checkText(broken.join("\n")))).toContain("2 $ D9_not_json");
    const bytes = new Uint8Array([0xff, 0x0a]);
    const report = validateDecisionEvidenceFile(bytes, sha256(bytes));
    expect(report.problems).toEqual([{ line: null, path: "$", code: "D9_invalid_utf8", detail: "the file is not valid UTF-8" }]);
    expect(report.valid).toBe(false);
  });

  it("refuses a file with no sidecar and says how to validate an unclosed file", () => {
    const report = validateDecisionEvidenceFile(fixtureBytes(), null);
    expect(report.valid).toBe(false);
    expect(report.closed).toBe("sidecar_missing");
    expect(report.problems).toEqual([
      { line: null, path: "sidecar", code: "D9_sidecar_missing", detail: "the file has no sha256 sidecar; pass --no-sidecar to validate an unclosed file" },
    ]);
  });

  it("refuses a sidecar that names another digest or is not a digest", () => {
    const wrong = validateDecisionEvidenceFile(fixtureBytes(), `${"0".repeat(64)}  valid-1.jsonl\n`);
    expect(wrong.closed).toBe("sidecar_mismatch");
    expect(wrong.valid).toBe(false);
    expect(brief(wrong)).toEqual(["- sidecar D9_sidecar_mismatch"]);
    expect(wrong.problems[0]?.detail).toBe(`the sidecar names ${"0".repeat(64)} but the file's sha256 is ${sha256(fixtureBytes())}`);
    const malformed = validateDecisionEvidenceFile(fixtureBytes(), "not a digest\n");
    expect(malformed.closed).toBe("sidecar_mismatch");
    expect(brief(malformed)).toEqual(["- sidecar D9_sidecar_malformed"]);
  });

  it("validates an unclosed file when the sidecar is waived", () => {
    const report = validateDecisionEvidenceFile(fixtureBytes(), null, { allowUnclosed: true });
    expect(report.problems).toEqual([]);
    expect(report).toMatchObject({ valid: true, closed: "unclosed", lines: 27 });
  });

  it("accepts an empty file with a matching sidecar", () => {
    const bytes = new Uint8Array();
    expect(validateDecisionEvidenceFile(bytes, sha256(bytes))).toMatchObject({ valid: true, closed: "sidecar_match", lines: 0, summary: { decisions: 0, aggregates: 0, groups: 0 } });
  });
});

describe("file form messages", () => {
  const detailFor = (problems: ReadonlyArray<{ readonly code: string; readonly detail: string }>, code: string): string | undefined =>
    problems.find((problem) => problem.code === code)?.detail;

  it("words every file-form and sidecar problem exactly as eval-row words it", () => {
    const cases: ReadonlyArray<readonly [string, string, string]> = [
      ["{}\r\n", "R9_crlf", "D9_crlf"],
      ["{}", "R9_missing_final_lf", "D9_missing_final_lf"],
      ["\n", "R9_blank_line", "D9_blank_line"],
      ["{\n", "R9_not_json", "D9_not_json"],
      ["[]\n", "R4_wrong_type", "D1_type"],
      ["{ }\n", "R9_not_canonical", "D9_not_canonical"],
    ];
    for (const [text, evalRowCode, code] of cases) {
      const bytes = new TextEncoder().encode(text);
      const evalRow = validateEvalRowFile(bytes, sha256(bytes));
      const decisionEvidence = validateDecisionEvidenceFile(bytes, sha256(bytes));
      expect(detailFor(evalRow.problems, evalRowCode)).toBeDefined();
      expect(detailFor(decisionEvidence.problems, code)).toBe(detailFor(evalRow.problems, evalRowCode));
    }
    const bytes = new TextEncoder().encode("{}\n");
    const sidecars: ReadonlyArray<readonly [string | null, string, string]> = [
      [null, "R10_sidecar_missing", "D9_sidecar_missing"],
      ["short", "R10_sidecar_malformed", "D9_sidecar_malformed"],
      ["0".repeat(64), "R10_sidecar_mismatch", "D9_sidecar_mismatch"],
    ];
    for (const [sidecar, evalRowCode, code] of sidecars) {
      expect(detailFor(validateDecisionEvidenceFile(bytes, sidecar).problems, code)).toBe(detailFor(validateEvalRowFile(bytes, sidecar).problems, evalRowCode));
    }
  });
});
