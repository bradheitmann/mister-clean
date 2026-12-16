import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { canonicalJson } from "./canonical-json.js";
import {
  computeEvalRowId,
  declaredFields,
  EVAL_ROW_VERSIONS,
  evalRowSchemaText,
  TIERS,
  validateEvalRowFile,
  type EvalRowReport,
  type Field,
} from "./eval-row.js";

type Row = Record<string, unknown>;
type Edit = (row: Row) => void;

function fixturePath(name: string): string {
  return fileURLToPath(new URL(`./eval-row.fixtures/${name}`, import.meta.url));
}

function fixtureBytes(name: string): Uint8Array {
  return new Uint8Array(readFileSync(fixturePath(name)));
}

function fixtureSidecar(name: string): string {
  return readFileSync(fixturePath(name.replace(/\.jsonl$/u, ".sha256")), "utf8");
}

function fixtureRows(name: string): Row[] {
  return readFileSync(fixturePath(name), "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Row);
}

function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function handWrittenIdentity(row: Row): string {
  return (
    `{"attempt":${String(row.attempt)},"harness":${JSON.stringify(row.harness)},"lineage_id":${JSON.stringify(row.lineage_id)},` +
    `"model_requested":${JSON.stringify(row.model_requested)},"reasoning":${JSON.stringify(row.reasoning)},` +
    `"route":${JSON.stringify(row.route)},"run_id":${JSON.stringify(row.run_id)},"task_id":${JSON.stringify(row.task_id)}}`
  );
}

function handWrittenRowId(row: Row): string {
  return sha256(handWrittenIdentity(row));
}

function child(row: Row, key: string): Row {
  return row[key] as Row;
}

function listed(row: Row, key: string, index: number): Row {
  return (row[key] as Row[])[index] as Row;
}

function checkText(text: string): EvalRowReport {
  const bytes = new TextEncoder().encode(text);
  return validateEvalRowFile(bytes, sha256(bytes));
}

function checkRows(rows: readonly Row[]): EvalRowReport {
  return checkText(rows.map((row) => `${canonicalJson(row)}\n`).join(""));
}

function brief(report: EvalRowReport): string[] {
  return report.problems.map((problem) => `${problem.line === null ? "-" : problem.line} ${problem.path} ${problem.code}`);
}

function problemsOf(name: string, index: number, edit: Edit, refreshId = false): string[] {
  const rows = fixtureRows(name);
  const target = rows[index] as Row;
  edit(target);
  if (refreshId) target.row_id = handWrittenRowId(target);
  return brief(checkRows(rows));
}

function fixtureReport(name: string): EvalRowReport {
  return validateEvalRowFile(fixtureBytes(name), fixtureSidecar(name));
}

const V1 = "valid-1.jsonl";
const V2 = "valid-2.jsonl";
const V3 = "valid-3.jsonl";
const V4 = "valid-4.jsonl";

describe("valid fixtures", () => {
  it("accepts the /3 fixture with its sidecar and tallies it apart from /1 and /2", () => {
    const report = fixtureReport(V3);
    expect(report.problems).toEqual([]);
    expect(report).toMatchObject({
      valid: true,
      closed: "sidecar_match",
      lines: 5,
      versions: { "1": 0, "2": 0, "3": 5 },
      summary: { results: 4, not_started: 1, by_gate_outcome: { accepted: 1, error: 1, rejected: 2 } },
    });
  });

  it("covers the /3 cases the contract names", () => {
    const rows = fixtureRows(V3);
    const execution = (row: Row): Row => child(row, "execution");
    expect(rows.some((row) => row.gate_outcome === "accepted" && execution(row).exit_code === 0)).toBe(true);
    expect(
      rows.some((row) => {
        const artifact = row.artifact as Row | null;
        return row.gate_outcome === "rejected" && execution(row).exit_code === 1 && artifact !== null && artifact.checks_passed === artifact.checks_total;
      }),
    ).toBe(true);
    expect(rows.some((row) => row.gate_outcome === "rejected" && execution(row).exit_code === 124 && child(row, "exhaustion").kind === "time" && child(row, "exhaustion").exhausted === true)).toBe(true);
    expect(rows.some((row) => row.gate_outcome === "not_started" && execution(row).exit_code === null && row.artifact === null)).toBe(true);
    expect(rows.some((row) => row.tokens_source === "route_usage" && child(row, "tokens").output === 0)).toBe(true);
  });

  it("accepts the /4 fixture with its sidecar and tallies it apart from /1, /2 and /3", () => {
    const report = fixtureReport(V4);
    expect(report.problems).toEqual([]);
    expect(report).toMatchObject({
      valid: true,
      closed: "sidecar_match",
      lines: 4,
      versions: { "1": 0, "2": 0, "3": 0, "4": 4 },
      summary: { results: 3, not_started: 1, by_gate_outcome: { error: 1, rejected: 1, accepted: 1 } },
    });
  });

  it("covers the /4 cases the contract names", () => {
    const rows = fixtureRows(V4);
    const execution = (row: Row): Row => child(row, "execution");
    const output = (row: Row): unknown => child(row, "tokens").output;
    expect(rows.some((row) => row.tokens_source === "server_log" && typeof output(row) === "number" && (output(row) as number) > 0)).toBe(true);
    expect(rows.some((row) => row.tokens_source === "server_log" && output(row) === 0)).toBe(true);
    expect(rows.some((row) => row.gate_outcome === "not_started" && execution(row).exit_code === null && row.artifact === null)).toBe(true);
    expect(rows.some((row) => row.gate_outcome === "rejected" && execution(row).exit_code === 124)).toBe(true);
    expect(rows.every((row) => row.schema === "mister-clean.eval-row/4")).toBe(true);
  });

  it("accepts the /1 fixture with its sidecar", () => {
    const report = fixtureReport(V1);
    expect(report.problems).toEqual([]);
    expect(report).toMatchObject({
      valid: true,
      closed: "sidecar_match",
      lines: 3,
      versions: { "1": 3, "2": 0 },
      summary: { results: 3, not_started: 0, by_gate_outcome: { accepted: 1, not_judged: 1, rejected: 1 } },
    });
  });

  it("accepts the /2 fixture with its sidecar and counts the not_started row apart", () => {
    const report = fixtureReport(V2);
    expect(report.problems).toEqual([]);
    expect(report).toMatchObject({
      valid: true,
      closed: "sidecar_match",
      lines: 4,
      versions: { "1": 0, "2": 4 },
      summary: { results: 3, not_started: 1, by_gate_outcome: { accepted: 1, error: 1, rejected: 1 } },
    });
  });

  it("covers the /2 cases the contract names", () => {
    const rows = fixtureRows(V2);
    expect(rows.some((row) => row.gate_outcome === "not_started" && row.not_started !== null)).toBe(true);
    expect(rows.some((row) => row.cost_source === "free" && row.cost_usd === "0")).toBe(true);
    expect(rows.some((row) => row.cost_source === "computed_from_price" && row.price_ref !== null)).toBe(true);
    expect(rows.some((row) => typeof row.tier === "string" && row.tier_registry !== null)).toBe(true);
    expect(rows.some((row) => (row.finding_classes as Row[]).some((entry) => entry.class === "not_run:citation_gate" && entry.count === 1 && entry.blocking === false))).toBe(true);
  });

  it("accepts an empty file with its sidecar", () => {
    const report = validateEvalRowFile(new Uint8Array(0), sha256(""));
    expect(report).toMatchObject({ valid: true, closed: "sidecar_match", lines: 0, problems: [] });
  });
});

describe("R1 schema", () => {
  it.each([
    ["an unknown version", (row: Row) => { row.schema = "mister-clean.eval-row/5"; }],
    ["a missing schema key", (row: Row) => { delete row.schema; }],
    ["a non-string schema", (row: Row) => { row.schema = 1; }],
    ["the /2 id on a differently spelled prefix", (row: Row) => { row.schema = "mister-clean.eval-row/2 "; }],
  ])("refuses %s", (_label, edit) => {
    expect(problemsOf(V1, 1, edit)).toEqual(["2 $.schema R1_schema_value"]);
  });

  it("accepts both exact ids", () => {
    expect(fixtureReport(V1).versions).toEqual({ "1": 3, "2": 0, "3": 0, "4": 0 });
    expect(fixtureReport(V2).versions).toEqual({ "1": 0, "2": 4, "3": 0, "4": 0 });
  });
});

describe("R2 unknown keys", () => {
  it("refuses an unknown key on the row", () => {
    expect(problemsOf(V1, 2, (row) => { row.extra_field = 1; })).toEqual(["3 $.extra_field R2_unknown_key"]);
  });

  it.each([
    ["emitter", 0],
    ["exhaustion", 0],
    ["tokens", 0],
    ["price_ref", 0],
    ["gate_receipt", 0],
    ["tier_registry", 1],
    ["not_started", 2],
  ])("refuses an unknown key inside %s", (key, index) => {
    expect(problemsOf(V2, index, (row) => { child(row, key).extra = 1; })).toEqual([`${index + 1} $.${key}.extra R2_unknown_key`]);
  });

  it("refuses an unknown key inside not_started.operation_record, evidence[] and finding_classes[]", () => {
    expect(problemsOf(V2, 2, (row) => { child(child(row, "not_started"), "operation_record").extra = 1; })).toEqual(["3 $.not_started.operation_record.extra R2_unknown_key"]);
    expect(problemsOf(V2, 0, (row) => { listed(row, "evidence", 1).extra = 1; })).toEqual(["1 $.evidence[1].extra R2_unknown_key"]);
    expect(problemsOf(V2, 1, (row) => { listed(row, "finding_classes", 0).extra = 1; })).toEqual(["2 $.finding_classes[0].extra R2_unknown_key"]);
  });

  it("refuses a /2-only key on a /1 row", () => {
    expect(problemsOf(V1, 0, (row) => { row.not_started = null; })).toEqual(["1 $.not_started R2_unknown_key"]);
    expect(problemsOf(V1, 0, (row) => { row.label = null; })).toEqual(["1 $.label R2_unknown_key"]);
  });

  it("refuses the fixture file with one unknown key", () => {
    expect(brief(fixtureReport("negative-unknown-key.jsonl"))).toEqual(["2 $.extra_field R2_unknown_key"]);
  });
});

describe("R3 required keys", () => {
  it.each(["run_id", "task_kind", "gate_receipt", "harness_version", "tokens", "evidence"])("refuses a row without %s", (key) => {
    expect(problemsOf(V1, 0, (row) => { delete row[key]; })).toEqual([`1 $.${key} R3_missing_key`]);
  });

  it("refuses an absent key inside a nested object", () => {
    expect(problemsOf(V1, 0, (row) => { delete child(row, "tokens").cached_input; })).toEqual(["1 $.tokens.cached_input R3_missing_key"]);
    expect(problemsOf(V1, 0, (row) => { delete child(row, "emitter").commit; })).toEqual(["1 $.emitter.commit R3_missing_key"]);
    expect(problemsOf(V1, 0, (row) => { delete listed(row, "evidence", 0).sha256; })).toEqual(["1 $.evidence[0].sha256 R3_missing_key"]);
  });

  it("refuses a /2 row without not_started or label, and a /1 row is not asked for them", () => {
    expect(problemsOf(V2, 0, (row) => { delete row.not_started; })).toEqual(["1 $.not_started R3_missing_key"]);
    expect(problemsOf(V2, 0, (row) => { delete row.label; })).toEqual(["1 $.label R3_missing_key"]);
    expect(fixtureReport(V1).problems).toEqual([]);
  });

  it("accepts null for every nullable key", () => {
    expect(
      problemsOf(V2, 0, (row) => {
        for (const key of ["harness_version", "model_served", "serving_provider", "reasoning_param", "gate_receipt", "selection", "model_ref", "route_ref", "tier", "tier_registry"]) row[key] = null;
        row.gate_outcome = "not_judged";
      }),
    ).toEqual([]);
  });
});

describe("R4 types and formats", () => {
  it.each([
    ["a timestamp without milliseconds", "started_at", "2026-12-01T10:00:00Z", "R4_bad_format"],
    ["a timestamp with an offset", "finished_at", "2026-12-01T10:00:00.000+00:00", "R4_bad_format"],
    ["an impossible calendar day", "emitted_at", "2026-02-30T10:00:00.000Z", "R4_bad_format"],
    ["a lowercase t separator", "emitted_at", "2026-12-01t10:00:00.000Z", "R4_bad_format"],
    ["an upper-case digest", "input_sha256", "A".repeat(64), "R4_bad_format"],
    ["a short digest", "input_sha256", "a".repeat(63), "R4_bad_format"],
    ["a non-string timestamp", "emitted_at", 1764583500000, "R4_wrong_type"],
    ["a string free_route", "free_route", "false", "R4_wrong_type"],
    ["a null task_id", "task_id", null, "R4_wrong_type"],
    ["a numeric cost", "cost_usd", 0.5, "R4_wrong_type"],
    ["a cost with nine places", "cost_usd", "0.123456789", "R4_bad_format"],
    ["a negative cost", "cost_usd", "-1", "R4_bad_format"],
    ["an exponent cost", "cost_usd", "1e3", "R4_bad_format"],
    ["a leading-zero cost", "cost_usd", "01.5", "R4_bad_format"],
    ["a negative wall time", "wall_time_ms", -1, "R4_out_of_range"],
    ["a fractional wall time", "wall_time_ms", 1.5, "R4_wrong_type"],
  ])("refuses %s", (_label, key, value, code) => {
    expect(problemsOf(V1, 0, (row) => { row[key] = value; })).toEqual([`1 $.${key} ${code}`]);
  });

  it("refuses attempt below 1 and a non-integer attempt", () => {
    expect(problemsOf(V1, 0, (row) => { row.attempt = 0; }, true)).toEqual(["1 $.attempt R4_out_of_range"]);
    expect(problemsOf(V1, 0, (row) => { row.attempt = 1.5; })).toEqual(["1 $.attempt R4_wrong_type"]);
    expect(problemsOf(V1, 0, (row) => { row.attempt = "1"; })).toEqual(["1 $.attempt R4_wrong_type"]);
  });

  it("refuses a commit that is not 40 lowercase hex digits", () => {
    expect(problemsOf(V1, 0, (row) => { child(row, "emitter").commit = "0".repeat(39); })).toEqual(["1 $.emitter.commit R4_bad_format"]);
    expect(problemsOf(V1, 0, (row) => { child(row, "emitter").commit = "A".repeat(40); })).toEqual(["1 $.emitter.commit R4_bad_format"]);
  });

  it("refuses token counts that are negative or not integers, and finding counts below 1", () => {
    expect(problemsOf(V1, 0, (row) => { child(row, "tokens").output = -1; })).toEqual(["1 $.tokens.output R4_out_of_range"]);
    expect(problemsOf(V1, 0, (row) => { child(row, "tokens").input = 1.5; })).toEqual(["1 $.tokens.input R4_wrong_type"]);
    expect(problemsOf(V1, 1, (row) => { listed(row, "finding_classes", 0).count = 0; })).toEqual(["2 $.finding_classes[0].count R4_out_of_range"]);
  });

  it("refuses a price_ref.stale that is false, and accepts true and null", () => {
    expect(problemsOf(V2, 0, (row) => { child(row, "price_ref").stale = false; })).toEqual(["1 $.price_ref.stale R4_bad_format"]);
    expect(problemsOf(V2, 0, (row) => { child(row, "price_ref").stale = true; })).toEqual([]);
    expect(problemsOf(V2, 0, (row) => { child(row, "price_ref").stale = null; })).toEqual([]);
  });

  it("refuses a line that is JSON but not an object", () => {
    expect(brief(checkText("[1]\n"))).toEqual(["1 $ R4_wrong_type"]);
    expect(brief(checkText("null\n"))).toEqual(["1 $ R4_wrong_type"]);
  });

  it("refuses finding_classes and evidence that are not arrays", () => {
    expect(problemsOf(V1, 0, (row) => { row.finding_classes = {}; })).toEqual(["1 $.finding_classes R4_wrong_type"]);
    expect(problemsOf(V1, 0, (row) => { row.evidence = "none"; })).toEqual(["1 $.evidence R4_wrong_type"]);
  });
});

describe("R5 closed sets", () => {
  it.each([
    ["task_kind", "reviewer", 0],
    ["identity_source", "guess", 0],
    ["data_retention", "forever", 0],
    ["gate_outcome", "banana", 0],
    ["selection", "cheapest", 0],
    ["tokens_source", "estimate", 0],
    ["cost_source", "bogus", 0],
    ["tier", "tier_three", 1],
    ["tier", 3, 1],
  ])("refuses %s value %j", (key, value, index) => {
    const code = typeof value === "number" ? "R4_wrong_type" : "R5_not_in_set";
    expect(problemsOf(V2, index, (row) => { row[key] = value; })).toEqual([`${index + 1} $.${key} ${code}`]);
  });

  it("refuses values outside the nested sets", () => {
    expect(problemsOf(V2, 0, (row) => { child(row, "exhaustion").kind = "memory"; })).toEqual(["1 $.exhaustion.kind R5_not_in_set"]);
    expect(problemsOf(V2, 1, (row) => { child(row, "tier_registry").schema_version = "tier-drop.registry/3"; })).toEqual(["2 $.tier_registry.schema_version R5_not_in_set"]);
    expect(problemsOf(V2, 0, (row) => { listed(row, "evidence", 0).kind = "screenshot"; })).toEqual(["1 $.evidence[0].kind R5_not_in_set"]);
    expect(problemsOf(V2, 2, (row) => { child(row, "not_started").kind = "unknown"; })).toEqual(["3 $.not_started.kind R5_not_in_set"]);
  });

  it("refuses not_started as a gate_outcome on a /1 row", () => {
    expect(problemsOf(V1, 2, (row) => { row.gate_outcome = "not_started"; })).toEqual(["3 $.gate_outcome R5_not_in_set"]);
  });

  it("accepts every value of the sets that the fixtures do not use", () => {
    for (const kind of ["writer", "judge", "other"]) expect(problemsOf(V1, 0, (row) => { row.task_kind = kind; })).toEqual([]);
    for (const source of ["route_response", "harness_log", "config", "pane_title"]) expect(problemsOf(V1, 0, (row) => { row.identity_source = source; })).toEqual([]);
    for (const retention of ["may_retain_or_train", "no_train", "unknown"]) expect(problemsOf(V1, 0, (row) => { row.data_retention = retention; })).toEqual([]);
    for (const kind of ["none", "context", "output_tokens", "time", "rate_limit", "credit", "other"]) expect(problemsOf(V1, 0, (row) => { child(row, "exhaustion").kind = kind; })).toEqual([]);
    for (const source of ["route_usage", "harness_log", "none"]) expect(problemsOf(V1, 0, (row) => { row.tokens_source = source; })).toEqual([]);
    for (const kind of ["host_probe", "host_caps", "host_family_rule", "seat_start", "other"]) expect(problemsOf(V2, 2, (row) => { child(row, "not_started").kind = kind; })).toEqual([]);
    for (const kind of ["harness_log", "answer", "gate_receipt", "judge_input"]) expect(problemsOf(V2, 0, (row) => { listed(row, "evidence", 0).kind = kind; })).toEqual([]);
    for (const version of ["tier-drop.registry/1", "tier-drop.registry/2"]) expect(problemsOf(V2, 1, (row) => { child(row, "tier_registry").schema_version = version; })).toEqual([]);
  });
});

describe("R5 server_log tokens_source", () => {
  it.each([
    ["/1", V1, 0],
    ["/2", V2, 0],
    ["/3", V3, 0],
  ])("refuses server_log on a %s row", (_label, name, index) => {
    expect(problemsOf(name, index, (row) => { row.tokens_source = "server_log"; })).toEqual([`${index + 1} $.tokens_source R5_not_in_set`]);
  });

  it("refuses server_log on a /3 row whose output is null, and reports only the closed set", () => {
    expect(problemsOf(V3, 0, (row) => { row.tokens_source = "server_log"; child(row, "tokens").output = null; })).toEqual(["1 $.tokens_source R5_not_in_set"]);
  });

  it.each(["route_usage", "harness_log", "server_log", "none"])("accepts %s on a /4 row", (source) => {
    expect(problemsOf(V4, 0, (row) => { row.tokens_source = source; })).toEqual([]);
  });

  it("refuses a value outside the /4 set", () => {
    expect(problemsOf(V4, 0, (row) => { row.tokens_source = "estimate"; })).toEqual(["1 $.tokens_source R5_not_in_set"]);
    expect(problemsOf(V4, 0, (row) => { row.tokens_source = "server-log"; })).toEqual(["1 $.tokens_source R5_not_in_set"]);
  });
});

describe("R6 row id", () => {
  it("accepts a row whose id is the digest written out by hand", () => {
    expect(problemsOf(V1, 0, (row) => { row.task_id = "P09-writer"; }, true)).toEqual([]);
  });

  it("refuses a row id that is well formed but wrong", () => {
    expect(problemsOf(V1, 1, (row) => { row.row_id = "0".repeat(64); })).toEqual(["2 $.row_id R6_row_id_mismatch"]);
  });

  it.each([
    ["run_id", "run59"],
    ["lineage_id", "lineage-b"],
    ["task_id", "P09-writer"],
    ["harness", "claude-code"],
    ["model_requested", "another-model"],
    ["route", "zai"],
    ["reasoning", "medium"],
    ["attempt", 7],
  ])("refuses a changed %s that the row id does not follow", (key, value) => {
    expect(problemsOf(V1, 0, (row) => { row[key] = value; })).toEqual(["1 $.row_id R6_row_id_mismatch"]);
  });

  it("does not let fields outside the identity object change the id", () => {
    expect(problemsOf(V1, 0, (row) => { row.input_sha256 = "b".repeat(64); row.model_served = "other"; })).toEqual([]);
  });
});

describe("R7 dependencies", () => {
  it("requires a gate_receipt exactly when the outcome is accepted or rejected", () => {
    expect(problemsOf(V1, 0, (row) => { row.gate_receipt = null; })).toEqual(["1 $.gate_receipt R7_gate_receipt_dependency"]);
    expect(problemsOf(V1, 1, (row) => { row.gate_receipt = null; })).toEqual(["2 $.gate_receipt R7_gate_receipt_dependency"]);
    expect(problemsOf(V1, 2, (row) => { row.gate_receipt = { path: "receipts/x.json", sha256: "c".repeat(64) }; })).toEqual(["3 $.gate_receipt R7_gate_receipt_dependency"]);
    expect(problemsOf(V2, 3, (row) => { row.gate_receipt = { path: "receipts/x.json", sha256: "c".repeat(64) }; })).toEqual(["4 $.gate_receipt R7_gate_receipt_dependency"]);
  });

  it("requires a price_ref when the cost is computed from a price", () => {
    expect(problemsOf(V2, 0, (row) => { row.price_ref = null; })).toEqual(["1 $.price_ref R7_price_ref_required"]);
    expect(problemsOf(V2, 3, (row) => { row.price_ref = null; })).toEqual([]);
  });

  it("makes a free row cost \"0\" and an unpriced row cost null, and refuses the swaps", () => {
    expect(problemsOf(V2, 1, (row) => { row.cost_usd = "0"; })).toEqual([]);
    expect(problemsOf(V1, 1, (row) => { row.cost_usd = null; })).toEqual([]);
    expect(problemsOf(V2, 1, (row) => { row.cost_usd = null; })).toEqual(["2 $.cost_usd R7_cost_free_not_zero"]);
    expect(problemsOf(V2, 1, (row) => { row.cost_usd = "0.00000000"; })).toEqual(["2 $.cost_usd R7_cost_free_not_zero"]);
    expect(problemsOf(V2, 1, (row) => { row.cost_usd = "0.5"; })).toEqual(["2 $.cost_usd R7_cost_free_not_zero"]);
    expect(problemsOf(V1, 1, (row) => { row.cost_usd = "0"; })).toEqual(["2 $.cost_usd R7_cost_unpriced_not_null"]);
    expect(problemsOf(V1, 1, (row) => { row.cost_usd = "0.5"; })).toEqual(["2 $.cost_usd R7_cost_unpriced_not_null"]);
  });

  it("makes tier_registry null exactly when tier is null", () => {
    expect(problemsOf(V2, 1, (row) => { row.tier_registry = null; })).toEqual(["2 $.tier_registry R7_tier_registry_dependency"]);
    expect(problemsOf(V2, 1, (row) => { row.tier = null; })).toEqual(["2 $.tier_registry R7_tier_registry_dependency"]);
    expect(problemsOf(V2, 0, (row) => { row.tier_registry = { schema_version: "tier-drop.registry/1", sha256: "d".repeat(64), model_id: "m" }; })).toEqual(["1 $.tier_registry R7_tier_registry_dependency"]);
  });

  it("keeps finding_classes sorted by class with no class repeated", () => {
    const entry = (name: string): Row => ({ class: name, count: 1, blocking: false });
    expect(problemsOf(V1, 0, (row) => { row.finding_classes = [entry("b"), entry("a")]; })).toEqual(["1 $.finding_classes[1].class R7_finding_classes_unsorted"]);
    expect(problemsOf(V1, 0, (row) => { row.finding_classes = [entry("a"), entry("a")]; })).toEqual(["1 $.finding_classes[1].class R7_finding_classes_repeated"]);
    expect(problemsOf(V1, 0, (row) => { row.finding_classes = [entry("a"), entry("b"), entry("not_run:x")]; })).toEqual([]);
  });

  it("gives a not_run entry count 1 and blocking false", () => {
    const entry = (name: string, count: number, blocking: boolean): Row => ({ class: name, count, blocking });
    expect(problemsOf(V1, 0, (row) => { row.finding_classes = [entry("not_run:citation_gate", 3, true)]; })).toEqual(["1 $.finding_classes[0] R7_not_run_shape"]);
    expect(problemsOf(V1, 0, (row) => { row.finding_classes = [entry("not_run:citation_gate", 3, false)]; })).toEqual(["1 $.finding_classes[0] R7_not_run_shape"]);
    expect(problemsOf(V1, 0, (row) => { row.finding_classes = [entry("not_run:citation_gate", 1, true)]; })).toEqual(["1 $.finding_classes[0] R7_not_run_shape"]);
    expect(problemsOf(V1, 0, (row) => { row.finding_classes = [entry("a", 1, false), entry("not_run:x", 2, false)]; })).toEqual(["1 $.finding_classes[1] R7_not_run_shape"]);
    expect(problemsOf(V1, 0, (row) => { row.finding_classes = [entry("not_run:citation_gate", 1, false)]; })).toEqual([]);
    expect(problemsOf(V1, 0, (row) => { row.finding_classes = [entry("notrun:x", 3, true), entry("other", 3, true)]; })).toEqual([]);
  });

  it("makes wall_time_ms the milliseconds from started_at to finished_at", () => {
    expect(problemsOf(V1, 0, (row) => { row.wall_time_ms = 99999; })).toEqual(["1 $.wall_time_ms R7_wall_time_mismatch"]);
    expect(problemsOf(V1, 0, (row) => { row.wall_time_ms = 270251; })).toEqual(["1 $.wall_time_ms R7_wall_time_mismatch"]);
    expect(problemsOf(V1, 0, (row) => { row.wall_time_ms = 0; })).toEqual(["1 $.wall_time_ms R7_wall_time_mismatch"]);
    expect(problemsOf(V1, 0, (row) => { row.finished_at = "2026-12-01T10:04:30.251Z"; row.wall_time_ms = 270251; })).toEqual([]);
    expect(problemsOf(V2, 2, (row) => { row.wall_time_ms = 1; })).toEqual(["3 $.wall_time_ms R7_wall_time_mismatch"]);
  });

  it("refuses a finished_at before started_at and reports only that", () => {
    expect(problemsOf(V1, 0, (row) => { row.finished_at = "2026-12-01T09:59:59.999Z"; })).toEqual(["1 $.finished_at R7_finished_before_started"]);
    expect(problemsOf(V1, 0, (row) => { row.finished_at = "2026-12-01T09:59:59.999Z"; row.wall_time_ms = 0; })).toEqual(["1 $.finished_at R7_finished_before_started"]);
  });

  it("leaves a timestamp that is not well formed to R4 alone", () => {
    expect(problemsOf(V1, 0, (row) => { row.started_at = "2026-12-01T10:00:00Z"; })).toEqual(["1 $.started_at R4_bad_format"]);
    expect(problemsOf(V1, 0, (row) => { row.wall_time_ms = 1.5; })).toEqual(["1 $.wall_time_ms R4_wrong_type"]);
  });

  it("requires at least one evidence entry", () => {
    expect(problemsOf(V1, 0, (row) => { row.evidence = []; })).toEqual(["1 $.evidence R7_too_few_items"]);
  });

  it.each([
    ["an absolute path", "/run/logs/a.log"],
    ["a parent segment", "../logs/a.log"],
    ["a parent segment in the middle", "logs/../a.log"],
    ["a trailing parent segment", "logs/.."],
    ["a backslash parent segment", "logs\\..\\a.log"],
    ["a drive letter", "C:\\logs\\a.log"],
    ["a url scheme", "https".concat("://example.invalid/logs/a.log")],
    ["a file scheme", "file".concat(":", "//", "/logs/a.log")],
    ["a home shortcut", "~/logs/a.log"],
    ["a backslash root", "\\logs\\a.log"],
    ["an empty path", ""],
  ])("refuses evidence with %s", (_label, path) => {
    expect(problemsOf(V1, 0, (row) => { listed(row, "evidence", 0).path = path; })).toEqual(["1 $.evidence[0].path R7_path_not_relative"]);
  });

  it("refuses an unsafe path in gate_receipt and in not_started.operation_record", () => {
    expect(problemsOf(V2, 0, (row) => { child(row, "gate_receipt").path = "/abs/gate.json"; })).toEqual(["1 $.gate_receipt.path R7_path_not_relative"]);
    expect(problemsOf(V2, 2, (row) => { child(child(row, "not_started"), "operation_record").path = "../op.json"; })).toEqual(["3 $.not_started.operation_record.path R7_path_not_relative"]);
  });

  it("accepts relative paths that merely contain dots", () => {
    expect(problemsOf(V1, 0, (row) => { listed(row, "evidence", 0).path = "logs/a..b.log"; })).toEqual([]);
    expect(problemsOf(V1, 0, (row) => { listed(row, "evidence", 0).path = "..hidden/a.log"; })).toEqual([]);
    expect(problemsOf(V1, 0, (row) => { listed(row, "evidence", 0).path = "./logs/a.log"; })).toEqual([]);
  });
});

describe("R8 not_started", () => {
  it("makes not_started non-null exactly when the outcome is not_started", () => {
    expect(problemsOf(V2, 2, (row) => { row.not_started = null; })).toEqual(["3 $.not_started R8_not_started_dependency"]);
    expect(problemsOf(V2, 0, (row) => { row.not_started = { kind: "other", detail: "x", operation_record: null }; })).toEqual(["1 $.not_started R8_not_started_dependency"]);
  });

  it("gives a not_started row selection null and no finding classes", () => {
    expect(problemsOf(V2, 2, (row) => { row.selection = "cheapest_accepted"; })).toEqual(["3 $.selection R8_not_started_selection"]);
    expect(problemsOf(V2, 2, (row) => { row.finding_classes = [{ class: "not_run:citation_gate", count: 1, blocking: false }]; })).toEqual(["3 $.finding_classes R8_not_started_findings"]);
  });

  it("never lets a phase scout label go with accepted", () => {
    expect(problemsOf(V2, 0, (row) => { row.label = "isolated phase, stand-in inputs"; })).toEqual(["1 $.label R8_label_accepted"]);
    expect(problemsOf(V2, 0, (row) => { row.label = "isolated phase, stand-in inputs; moved: x from y; unsealed (network)"; })).toEqual(["1 $.label R8_label_accepted"]);
    expect(problemsOf(V2, 0, (row) => { row.label = "a live run label"; })).toEqual([]);
    expect(problemsOf(V2, 1, (row) => { row.label = "isolated phase, stand-in inputs"; })).toEqual([]);
  });

  it("summarises not_started rows apart from every result count", () => {
    const report = fixtureReport(V2);
    expect(report.summary.not_started).toBe(1);
    expect(report.summary.results).toBe(3);
    expect(Object.values(report.summary.by_gate_outcome).reduce((total, count) => total + count, 0)).toBe(3);
    expect(report.summary.by_gate_outcome).not.toHaveProperty("not_started");
  });

  it("accepts an operation_record of null", () => {
    expect(problemsOf(V2, 2, (row) => { child(row, "not_started").operation_record = null; })).toEqual([]);
  });
});

describe("R9 file form", () => {
  const first = (): string => `${canonicalJson(fixtureRows(V1)[0])}\n`;
  const second = (): string => `${canonicalJson(fixtureRows(V1)[1])}\n`;

  it("refuses a line that is not JSON", () => {
    expect(brief(checkText(`${first()}{not json\n`))).toEqual(["2 $ R9_not_json"]);
  });

  it("refuses a byte-order mark", () => {
    expect(brief(checkText(`\uFEFF${first()}`))).toEqual(["1 $ R9_not_json"]);
  });

  it("refuses a blank line and a whitespace-only line", () => {
    expect(brief(checkText(`${first()}\n${second()}`))).toEqual(["2 $ R9_blank_line"]);
    expect(brief(checkText(`${first()}   \n${second()}`))).toEqual(["2 $ R9_blank_line"]);
    expect(brief(checkText(`${first()}${second()}\n`))).toEqual(["3 $ R9_blank_line"]);
  });

  it("refuses a file whose last line has no LF", () => {
    expect(brief(checkText(`${first()}${second().trimEnd()}`))).toEqual(["2 $ R9_missing_final_lf"]);
  });

  it("refuses CRLF line ends on every line and reports nothing else", () => {
    expect(brief(fixtureReport("negative-crlf.jsonl"))).toEqual(["1 $ R9_crlf", "2 $ R9_crlf", "3 $ R9_crlf"]);
  });

  it("refuses a line that is not byte-equal to its canonical form", () => {
    expect(brief(fixtureReport("negative-not-canonical.jsonl"))).toEqual(["1 $ R9_not_canonical"]);
    const unsorted = JSON.stringify({ b: 1, a: 2 });
    expect(brief(checkText(`${unsorted}\n`))).toContain("1 $ R9_not_canonical");
    const escaped = first().replace('"writer"', '"\\u0077riter"');
    expect(brief(checkText(escaped))).toEqual(["1 $ R9_not_canonical"]);
    const floated = first().replace('"attempt":1,', '"attempt":1.0,');
    expect(brief(checkText(floated))).toEqual(["1 $ R9_not_canonical"]);
  });

  it("refuses a second line with the same row_id and names the first", () => {
    const report = fixtureReport("negative-duplicate-row-id.jsonl");
    expect(brief(report)).toEqual(["3 $.row_id R9_duplicate_row_id"]);
    expect(report.problems[0]?.detail).toContain("line 1");
  });

  it("refuses bytes that are not UTF-8", () => {
    const bytes = new Uint8Array([0x7b, 0xff, 0x7d, 0x0a]);
    const report = validateEvalRowFile(bytes, sha256(bytes));
    expect(brief(report)).toEqual(["- $ R9_invalid_utf8"]);
    expect(report.lines).toBe(1);
  });

  it("collects every problem and does not stop at the first", () => {
    const rows = fixtureRows(V1);
    (rows[0] as Row).task_kind = "reviewer";
    (rows[1] as Row).extra = 1;
    delete (rows[2] as Row).route;
    const report = checkRows(rows);
    expect(brief(report)).toEqual(["1 $.task_kind R5_not_in_set", "2 $.extra R2_unknown_key", "3 $.route R3_missing_key"]);
    expect(report.valid).toBe(false);
  });

  it("skips the other rules for a line that is not JSON and keeps checking the lines after it", () => {
    const rows = fixtureRows(V1);
    (rows[2] as Row).task_kind = "reviewer";
    const text = `${first()}not json\n${canonicalJson(rows[2])}\n`;
    expect(brief(checkText(text))).toEqual(["2 $ R9_not_json", "3 $.task_kind R5_not_in_set"]);
  });
});

describe("R10 sidecar", () => {
  const bytes = fixtureBytes(V1);
  const digest = sha256(bytes);

  it("refuses a file with no sidecar", () => {
    const report = validateEvalRowFile(bytes, null);
    expect(report).toMatchObject({ valid: false, closed: "sidecar_missing" });
    expect(brief(report)).toEqual(["- sidecar R10_sidecar_missing"]);
  });

  it("marks a file unclosed when the caller says there is no sidecar", () => {
    const report = validateEvalRowFile(bytes, null, { allowUnclosed: true });
    expect(report).toMatchObject({ valid: true, closed: "unclosed", problems: [] });
  });

  it("still refuses a wrong sidecar when the caller allows an unclosed file", () => {
    const report = validateEvalRowFile(bytes, "0".repeat(64), { allowUnclosed: true });
    expect(report).toMatchObject({ valid: false, closed: "sidecar_mismatch" });
  });

  it("refuses a sidecar whose digest is not the file's", () => {
    const report = validateEvalRowFile(bytes, `${"0".repeat(64)}  valid-1.jsonl\n`);
    expect(report).toMatchObject({ valid: false, closed: "sidecar_mismatch" });
    expect(brief(report)).toEqual(["- sidecar R10_sidecar_mismatch"]);
    expect(validateEvalRowFile(fixtureBytes(V2), fixtureSidecar(V1)).closed).toBe("sidecar_mismatch");
  });

  it("refuses a sidecar whose first token is not 64 lowercase hex digits", () => {
    for (const sidecar of ["", "\n", "abc\n", `${digest.toUpperCase()}\n`, `sha256:${digest}\n`, `${digest}0\n`]) {
      expect(brief(validateEvalRowFile(bytes, sidecar))).toEqual(["- sidecar R10_sidecar_malformed"]);
    }
  });

  it("reads only the first token and ignores whatever follows", () => {
    for (const sidecar of [digest, `${digest}\n`, `${digest}  valid-1.jsonl\n`, `\n  ${digest} *anything at all\nmore lines\n`]) {
      expect(validateEvalRowFile(bytes, sidecar)).toMatchObject({ valid: true, closed: "sidecar_match" });
    }
  });

  it("reports a rejected file's rows even when the sidecar matches, and both kinds of problem together", () => {
    const report = validateEvalRowFile(fixtureBytes("negative-unknown-key.jsonl"), "1".repeat(64));
    expect(brief(report)).toEqual(["2 $.extra_field R2_unknown_key", "- sidecar R10_sidecar_mismatch"]);
  });
});

describe("eval-row/3 shape", () => {
  it("refuses a /3 row without execution or artifact, and a /2 row that carries them", () => {
    expect(problemsOf(V3, 0, (row) => { delete row.execution; })).toEqual(["1 $.execution R3_missing_key"]);
    expect(problemsOf(V3, 0, (row) => { delete row.artifact; })).toEqual(["1 $.artifact R3_missing_key"]);
    expect(problemsOf(V2, 0, (row) => { row.execution = { exit_code: 0 }; })).toEqual(["1 $.execution R2_unknown_key"]);
    expect(problemsOf(V2, 0, (row) => { row.artifact = null; })).toEqual(["1 $.artifact R2_unknown_key"]);
  });

  it("refuses an execution that is null, lacks exit_code or carries another key", () => {
    expect(problemsOf(V3, 0, (row) => { row.execution = null; })).toEqual(["1 $.execution R4_wrong_type"]);
    expect(problemsOf(V3, 0, (row) => { row.execution = {}; })).toEqual(["1 $.execution.exit_code R3_missing_key"]);
    expect(problemsOf(V3, 0, (row) => { child(row, "execution").signal = 9; })).toEqual(["1 $.execution.signal R2_unknown_key"]);
  });

  it("holds exit_code to an integer that may be negative or null", () => {
    expect(problemsOf(V3, 1, (row) => { child(row, "execution").exit_code = -9; })).toEqual([]);
    expect(problemsOf(V3, 1, (row) => { child(row, "execution").exit_code = 137; })).toEqual([]);
    expect(problemsOf(V3, 1, (row) => { child(row, "execution").exit_code = null; })).toEqual([]);
    expect(problemsOf(V3, 1, (row) => { child(row, "execution").exit_code = 1.5; })).toEqual(["2 $.execution.exit_code R4_wrong_type"]);
    expect(problemsOf(V3, 1, (row) => { child(row, "execution").exit_code = "1"; })).toEqual(["2 $.execution.exit_code R4_wrong_type"]);
  });

  it("holds artifact to null or an object of two counts", () => {
    expect(problemsOf(V3, 1, (row) => { row.artifact = null; })).toEqual([]);
    expect(problemsOf(V3, 1, (row) => { row.artifact = { checks_passed: 0, checks_total: 0 }; })).toEqual([]);
    expect(problemsOf(V3, 1, (row) => { row.artifact = {}; })).toEqual(["2 $.artifact.checks_passed R3_missing_key", "2 $.artifact.checks_total R3_missing_key"]);
    expect(problemsOf(V3, 1, (row) => { child(row, "artifact").extra = 1; })).toEqual(["2 $.artifact.extra R2_unknown_key"]);
    expect(problemsOf(V3, 1, (row) => { child(row, "artifact").checks_passed = -1; })).toEqual(["2 $.artifact.checks_passed R4_out_of_range"]);
    expect(problemsOf(V3, 1, (row) => { child(row, "artifact").checks_total = 12.5; })).toEqual(["2 $.artifact.checks_total R4_wrong_type"]);
    expect(problemsOf(V3, 1, (row) => { row.artifact = []; })).toEqual(["2 $.artifact R4_wrong_type"]);
  });

  it("applies the /2 not_started and label rules to /3", () => {
    expect(problemsOf(V3, 3, (row) => { row.not_started = null; })).toEqual(["4 $.not_started R8_not_started_dependency"]);
    expect(problemsOf(V3, 0, (row) => { row.not_started = { kind: "other", detail: "x", operation_record: null }; })).toEqual(["1 $.not_started R8_not_started_dependency"]);
    expect(problemsOf(V3, 3, (row) => { row.selection = "cheapest_accepted"; })).toEqual(["4 $.selection R8_not_started_selection"]);
    expect(problemsOf(V3, 3, (row) => { row.finding_classes = [{ class: "not_run:citation_gate", count: 1, blocking: false }]; })).toEqual(["4 $.finding_classes R8_not_started_findings"]);
    expect(problemsOf(V3, 0, (row) => { row.label = "isolated phase, stand-in inputs"; })).toEqual(["1 $.label R8_label_accepted"]);
    expect(problemsOf(V3, 1, (row) => { row.label = "isolated phase, stand-in inputs"; })).toEqual([]);
  });

  it("recomputes every /3 fixture row's id from a canonical string written by hand", () => {
    for (const row of fixtureRows(V3)) {
      expect(row.row_id).toBe(sha256(handWrittenIdentity(row)));
      expect(computeEvalRowId(row)).toBe(row.row_id);
    }
  });
});

describe("R11 a run that did not finish cleanly is never accepted", () => {
  it.each([
    ["/1", V1, 0],
    ["/2", V2, 0],
    ["/3", V3, 0],
  ])("R11a refuses an accepted %s row whose run is exhausted", (_label, name, index) => {
    expect(
      problemsOf(name, index, (row) => {
        child(row, "exhaustion").exhausted = true;
        child(row, "exhaustion").kind = "time";
      }),
    ).toEqual([`${index + 1} $.gate_outcome R11_exhausted_accepted`]);
  });

  it("R11a lets an exhausted row stand when it is not accepted, and an accepted row stand when it is not exhausted", () => {
    expect(problemsOf(V1, 1, (row) => { child(row, "exhaustion").exhausted = true; child(row, "exhaustion").kind = "context"; })).toEqual([]);
    expect(problemsOf(V2, 3, (row) => { child(row, "exhaustion").kind = "other"; })).toEqual([]);
    expect(problemsOf(V3, 2, (row) => { child(row, "exhaustion").kind = "output_tokens"; })).toEqual([]);
    expect(problemsOf(V1, 0, (row) => { child(row, "exhaustion").kind = "time"; })).toEqual([]);
  });

  it("R11a points at gate_outcome even when the exhaustion detail is set", () => {
    const report = checkRows(
      fixtureRows(V1).map((row, index) => {
        if (index === 0) {
          row.exhaustion = { detail: "limit", exhausted: true, kind: "rate_limit" };
        }
        return row;
      }),
    );
    expect(report.problems.map((problem) => `${problem.line} ${problem.path} ${problem.code}`)).toEqual(["1 $.gate_outcome R11_exhausted_accepted"]);
    expect(report.problems[0]?.detail).toContain("exhausted");
  });

  it.each([1, 2, 124, 137, -9])("R11b refuses an accepted /3 row whose exit code is %i", (code) => {
    expect(problemsOf(V3, 0, (row) => { child(row, "execution").exit_code = code; })).toEqual(["1 $.execution.exit_code R11_nonzero_exit_accepted"]);
  });

  it("R11b lets a nonzero exit stand on a row that is not accepted", () => {
    expect(problemsOf(V3, 1, (row) => { child(row, "execution").exit_code = 2; })).toEqual([]);
    expect(problemsOf(V3, 4, (row) => { child(row, "execution").exit_code = 1; })).toEqual([]);
  });

  it("R11c refuses an accepted /3 row whose exit code was not captured", () => {
    expect(problemsOf(V3, 0, (row) => { child(row, "execution").exit_code = null; })).toEqual(["1 $.execution.exit_code R11_accepted_without_clean_exit"]);
  });

  it("R11c lets a row that is not accepted carry a null exit code", () => {
    expect(problemsOf(V3, 4, (row) => { child(row, "execution").exit_code = null; })).toEqual([]);
    expect(problemsOf(V3, 1, (row) => { child(row, "execution").exit_code = null; })).toEqual([]);
  });

  it("R11b and R11c do not apply to /1 and /2, which carry no exit code", () => {
    expect(fixtureReport(V1).problems).toEqual([]);
    expect(fixtureReport(V2).problems).toEqual([]);
  });
});

describe("R12 execution status and artifact", () => {
  it("R12a refuses more checks passed than checks in total", () => {
    expect(problemsOf(V3, 0, (row) => { row.artifact = { checks_passed: 13, checks_total: 12 }; })).toEqual(["1 $.artifact.checks_passed R12_artifact_counts"]);
    expect(problemsOf(V3, 1, (row) => { row.artifact = { checks_passed: 1, checks_total: 0 }; })).toEqual(["2 $.artifact.checks_passed R12_artifact_counts"]);
  });

  it("R12a lets passed equal or fall short of total, and leaves a count that is not well formed to R4", () => {
    expect(problemsOf(V3, 0, (row) => { row.artifact = { checks_passed: 12, checks_total: 12 }; })).toEqual([]);
    expect(problemsOf(V3, 0, (row) => { row.artifact = { checks_passed: 0, checks_total: 12 }; })).toEqual([]);
    expect(problemsOf(V3, 0, (row) => { row.artifact = { checks_passed: 0, checks_total: 0 }; })).toEqual([]);
    expect(problemsOf(V3, 0, (row) => { row.artifact = { checks_passed: 0, checks_total: -1 }; })).toEqual(["1 $.artifact.checks_total R4_out_of_range"]);
  });

  it("R12b refuses a not_started row that carries an exit code", () => {
    expect(problemsOf(V3, 3, (row) => { child(row, "execution").exit_code = 0; })).toEqual(["4 $.execution R12_not_started_execution"]);
    expect(problemsOf(V3, 3, (row) => { child(row, "execution").exit_code = 1; })).toEqual(["4 $.execution R12_not_started_execution"]);
  });

  it("R12b refuses a not_started row that carries an artifact", () => {
    expect(problemsOf(V3, 3, (row) => { row.artifact = { checks_passed: 1, checks_total: 1 }; })).toEqual(["4 $.artifact R12_not_started_execution"]);
  });

  it("R12b reports each wrong half of a not_started row once", () => {
    expect(
      problemsOf(V3, 3, (row) => {
        child(row, "execution").exit_code = 0;
        row.artifact = { checks_passed: 1, checks_total: 1 };
      }),
    ).toEqual(["4 $.execution R12_not_started_execution", "4 $.artifact R12_not_started_execution"]);
  });

  it("R12b does not touch a row that started", () => {
    expect(problemsOf(V3, 4, (row) => { child(row, "execution").exit_code = null; row.artifact = null; })).toEqual([]);
    expect(problemsOf(V3, 1, (row) => { child(row, "execution").exit_code = 1; row.artifact = { checks_passed: 3, checks_total: 3 }; })).toEqual([]);
  });
});

describe("R13 measured output tokens", () => {
  it.each(["route_usage", "harness_log"])("refuses a null tokens.output when tokens_source is %s", (source) => {
    expect(
      problemsOf(V3, 0, (row) => {
        row.tokens_source = source;
        child(row, "tokens").output = null;
      }),
    ).toEqual(["1 $.tokens.output R13_measured_output_tokens_null"]);
  });

  it.each(["route_usage", "harness_log", "server_log"])("refuses a null tokens.output on a /4 row when tokens_source is %s", (source) => {
    expect(
      problemsOf(V4, 0, (row) => {
        row.tokens_source = source;
        child(row, "tokens").output = null;
      }),
    ).toEqual(["1 $.tokens.output R13_measured_output_tokens_null"]);
  });

  it("R13 refuses a /4 server_log row whose output is null", () => {
    expect(problemsOf(V4, 1, (row) => { child(row, "tokens").output = null; })).toEqual(["2 $.tokens.output R13_measured_output_tokens_null"]);
  });

  it("accepts a server_log output of 0 and of a positive count on a /4 row", () => {
    expect(problemsOf(V4, 0, (row) => { child(row, "tokens").output = 0; })).toEqual([]);
    expect(problemsOf(V4, 1, (row) => { child(row, "tokens").output = 17; })).toEqual([]);
  });

  it("does not apply to a /4 row whose tokens_source is none, or to a /4 not_started row", () => {
    expect(problemsOf(V4, 0, (row) => { row.tokens_source = "none"; child(row, "tokens").output = null; })).toEqual([]);
    expect(problemsOf(V4, 3, (row) => { row.tokens_source = "server_log"; child(row, "tokens").output = null; })).toEqual([]);
  });

  it("accepts a measured output of 0", () => {
    expect(problemsOf(V3, 0, (row) => { child(row, "tokens").output = 0; })).toEqual([]);
    expect(fixtureReport(V3).problems).toEqual([]);
  });

  it("does not apply when tokens_source is none", () => {
    expect(problemsOf(V3, 0, (row) => { row.tokens_source = "none"; child(row, "tokens").output = null; })).toEqual([]);
  });

  it("does not apply to a not_started row", () => {
    expect(problemsOf(V3, 3, (row) => { row.tokens_source = "route_usage"; child(row, "tokens").output = null; })).toEqual([]);
    expect(problemsOf(V3, 3, (row) => { row.tokens_source = "harness_log"; child(row, "tokens").output = null; })).toEqual([]);
  });

  it("does not apply to /1 and /2 rows", () => {
    expect(problemsOf(V1, 0, (row) => { child(row, "tokens").output = null; })).toEqual([]);
    expect(problemsOf(V2, 0, (row) => { child(row, "tokens").output = null; })).toEqual([]);
  });

  it("leaves the other token counts free to be null", () => {
    expect(problemsOf(V3, 0, (row) => { const tokens = child(row, "tokens"); tokens.input = null; tokens.reasoning = null; tokens.cached_input = null; })).toEqual([]);
  });
});

describe("eval-row/4 carries every /3 rule", () => {
  it("refuses a /4 row without execution or artifact", () => {
    expect(problemsOf(V4, 0, (row) => { delete row.execution; })).toEqual(["1 $.execution R3_missing_key"]);
    expect(problemsOf(V4, 0, (row) => { delete row.artifact; })).toEqual(["1 $.artifact R3_missing_key"]);
  });

  it("R11b refuses an accepted /4 row with exit code 1", () => {
    expect(problemsOf(V4, 0, (row) => { child(row, "execution").exit_code = 1; })).toEqual(["1 $.execution.exit_code R11_nonzero_exit_accepted"]);
  });

  it("R11a refuses an accepted /4 row whose run is exhausted", () => {
    expect(
      problemsOf(V4, 0, (row) => {
        child(row, "exhaustion").exhausted = true;
        child(row, "exhaustion").kind = "time";
      }),
    ).toEqual(["1 $.gate_outcome R11_exhausted_accepted"]);
  });

  it("R11c refuses an accepted /4 row whose exit code was not captured", () => {
    expect(problemsOf(V4, 0, (row) => { child(row, "execution").exit_code = null; })).toEqual(["1 $.execution.exit_code R11_accepted_without_clean_exit"]);
  });

  it("R12a refuses more checks passed than checks in total on a /4 row", () => {
    expect(problemsOf(V4, 0, (row) => { child(row, "artifact").checks_passed = 13; })).toEqual(["1 $.artifact.checks_passed R12_artifact_counts"]);
  });

  it("R12b refuses a /4 not_started row that carries an exit code", () => {
    expect(problemsOf(V4, 3, (row) => { child(row, "execution").exit_code = 0; })).toEqual(["4 $.execution R12_not_started_execution"]);
  });

  it("applies the not_started and label rules to /4", () => {
    expect(problemsOf(V4, 3, (row) => { row.not_started = null; })).toEqual(["4 $.not_started R8_not_started_dependency"]);
    expect(problemsOf(V4, 3, (row) => { row.selection = "cheapest_accepted"; })).toEqual(["4 $.selection R8_not_started_selection"]);
    expect(problemsOf(V4, 0, (row) => { row.label = "isolated phase, stand-in inputs"; })).toEqual(["1 $.label R8_label_accepted"]);
  });

  it("holds a row to the set of the version its schema id names", () => {
    expect(problemsOf(V4, 0, (row) => { row.schema = "mister-clean.eval-row/3"; })).toEqual(["1 $.tokens_source R5_not_in_set"]);
    expect(problemsOf(V3, 0, (row) => { row.schema = "mister-clean.eval-row/4"; })).toEqual([]);
  });

  it("recomputes every /4 fixture row's id from a canonical string written by hand", () => {
    for (const row of fixtureRows(V4)) {
      expect(row.row_id).toBe(sha256(handWrittenIdentity(row)));
      expect(computeEvalRowId(row)).toBe(row.row_id);
    }
  });
});

describe("row id oracle", () => {
  it("recomputes every fixture row's id from a canonical string written by hand", () => {
    const rows = [...fixtureRows(V1), ...fixtureRows(V2)];
    expect(rows.length).toBe(7);
    for (const row of rows) {
      const identity = handWrittenIdentity(row);
      expect(identity.startsWith('{"attempt":')).toBe(true);
      const expected = createHash("sha256").update(identity, "utf8").digest("hex");
      expect(row.row_id).toBe(expected);
      expect(computeEvalRowId(row)).toBe(expected);
    }
  });

  it("writes the identity object with the eight keys in code-unit order", () => {
    const row = fixtureRows(V1)[0] as Row;
    const keys = Object.keys(JSON.parse(handWrittenIdentity(row)) as Row);
    expect(keys).toEqual([...keys].sort());
    expect(keys).toEqual(["attempt", "harness", "lineage_id", "model_requested", "reasoning", "route", "run_id", "task_id"]);
  });

  it("returns undefined when an identity field is missing or of the wrong type", () => {
    const row = fixtureRows(V1)[0] as Row;
    expect(computeEvalRowId({ ...row, attempt: "1" })).toBeUndefined();
    expect(computeEvalRowId({ ...row, route: undefined })).toBeUndefined();
  });
});

describe("contract", () => {
  it("names exactly the five tier ids owned by model-tier-drop", () => {
    expect([...TIERS]).toEqual(["system_one", "specialised", "cheap_generalist", "frontier", "tailored"]);
    for (const tier of TIERS) {
      expect(problemsOf(V2, 1, (row) => { row.tier = tier; })).toEqual([]);
    }
  });

  it("rejects gate_outcome not_started on /1 and accepts it on /2", () => {
    expect(problemsOf(V1, 2, (row) => { row.gate_outcome = "not_started"; })).toEqual(["3 $.gate_outcome R5_not_in_set"]);
    expect(fixtureReport(V2).problems).toEqual([]);
  });

  it("accepts a not_run:<check> finding class with count 1 and blocking false on both versions", () => {
    const entry = { class: "not_run:citation_gate", count: 1, blocking: false };
    expect(problemsOf(V1, 0, (row) => { row.finding_classes = [entry]; })).toEqual([]);
    expect(problemsOf(V2, 0, (row) => { row.finding_classes = [entry]; })).toEqual([]);
  });

  it("accepts a free row with cost \"0\" and an unpriced row with cost null, and refuses their swaps", () => {
    expect(problemsOf(V1, 2, (row) => { row.cost_usd = "0"; row.cost_source = "free"; })).toEqual([]);
    expect(problemsOf(V1, 2, (row) => { row.cost_usd = null; row.cost_source = "unpriced"; })).toEqual([]);
    expect(problemsOf(V1, 2, (row) => { row.cost_usd = null; row.cost_source = "free"; })).toEqual(["3 $.cost_usd R7_cost_free_not_zero"]);
    expect(problemsOf(V1, 2, (row) => { row.cost_usd = "0"; row.cost_source = "unpriced"; })).toEqual(["3 $.cost_usd R7_cost_unpriced_not_null"]);
  });

  it("holds a decimal cost to at most 8 places and never a number", () => {
    expect(problemsOf(V1, 0, (row) => { row.cost_usd = "12.12345678"; })).toEqual([]);
    expect(problemsOf(V1, 0, (row) => { row.cost_usd = "12.123456789"; })).toEqual(["1 $.cost_usd R4_bad_format"]);
    expect(problemsOf(V1, 0, (row) => { row.cost_usd = 12; })).toEqual(["1 $.cost_usd R4_wrong_type"]);
  });
});

describe("schema agreement", () => {
  type Node = Record<string, unknown>;
  const schemaPath = fileURLToPath(new URL("../assets/eval-row.schema.json", import.meta.url));
  const committed = readFileSync(schemaPath, "utf8");
  const schema = JSON.parse(committed) as Node;

  function sorted(values: readonly unknown[]): string {
    return JSON.stringify([...values].sort());
  }

  function nullableIn(node: Node): boolean {
    return Array.isArray(node.type) && node.type.includes("null");
  }

  function compareObject(fields: readonly Field[], node: Node | undefined, path: string, failures: string[]): void {
    if (node === undefined) {
      failures.push(`${path} is absent from the schema`);
      return;
    }
    if (node.additionalProperties !== false) failures.push(`${path} does not close additionalProperties`);
    const names = fields.map((entry) => entry.name);
    if (sorted(node.required as string[]) !== sorted(names)) failures.push(`${path} required keys differ`);
    const properties = node.properties as Record<string, Node>;
    if (sorted(Object.keys(properties)) !== sorted(names)) failures.push(`${path} property names differ`);
    for (const entry of fields) compareField(entry, properties[entry.name], `${path}.${entry.name}`, failures);
  }

  function compareField(entry: Field, node: Node | undefined, path: string, failures: string[]): void {
    if (node === undefined) {
      failures.push(`${path} is absent from the schema`);
      return;
    }
    if (nullableIn(node) !== entry.nullable) failures.push(`${path} nullability differs`);
    const kind = entry.kind;
    if (kind.type === "enum") {
      const values = (node.enum as unknown[]).filter((value) => value !== null);
      if (sorted(values) !== sorted(kind.values)) failures.push(`${path} enum set differs`);
    } else if (kind.type === "object") {
      compareObject(kind.fields, node, path, failures);
    } else if (kind.type === "array") {
      if (node.minItems !== kind.minItems) failures.push(`${path} minItems differs`);
      if (kind.items.type === "object") compareObject(kind.items.fields, node.items as Node, `${path}[]`, failures);
    } else if (kind.type === "integer") {
      if (node.minimum !== kind.minimum) failures.push(`${path} minimum differs`);
    }
  }

  function objectLevels(node: unknown, path: string, found: { path: string; closed: boolean }[]): void {
    if (Array.isArray(node)) {
      node.forEach((entry, index) => objectLevels(entry, `${path}[${index}]`, found));
      return;
    }
    if (node === null || typeof node !== "object") return;
    const record = node as Node;
    const type = record.type;
    if (type === "object" || (Array.isArray(type) && type.includes("object"))) {
      found.push({ path, closed: record.additionalProperties === false });
    }
    for (const [key, value] of Object.entries(record)) objectLevels(value, `${path}.${key}`, found);
  }

  it("is exactly what the generator writes from the declaration", () => {
    expect(committed).toBe(evalRowSchemaText());
    expect(committed.endsWith("}\n")).toBe(true);
    expect(committed.endsWith("\n\n")).toBe(false);
  });

  it.each(EVAL_ROW_VERSIONS)("matches the declaration of /%s: required keys, nullable keys and enum sets", (version) => {
    const failures: string[] = [];
    const definitions = schema.$defs as Record<string, Node>;
    compareObject(declaredFields(version), definitions[`eval_row_${version}`], "$", failures);
    expect(failures).toEqual([]);
  });

  it("closes additionalProperties at every object level", () => {
    const found: { path: string; closed: boolean }[] = [];
    objectLevels(schema, "$", found);
    expect(found.length).toBeGreaterThanOrEqual(20);
    expect(found.filter((level) => !level.closed)).toEqual([]);
  });

  it("offers exactly the four versions, gives /2 the keys that /1 does not have, /3 the keys that /2 does not have and /4 the same keys as /3", () => {
    const definitions = schema.$defs as Record<string, Node>;
    expect(schema.oneOf).toEqual([{ $ref: "#/$defs/eval_row_1" }, { $ref: "#/$defs/eval_row_2" }, { $ref: "#/$defs/eval_row_3" }, { $ref: "#/$defs/eval_row_4" }]);
    expect(Object.keys(definitions)).toEqual(["eval_row_1", "eval_row_2", "eval_row_3", "eval_row_4"]);
    expect(declaredFields("4").map((entry) => entry.name)).toEqual(declaredFields("3").map((entry) => entry.name));
    const first = new Set(declaredFields("1").map((entry) => entry.name));
    const second = declaredFields("2").map((entry) => entry.name);
    const third = declaredFields("3").map((entry) => entry.name);
    expect(second.filter((name) => !first.has(name)).sort()).toEqual(["label", "not_started"]);
    expect([...first].filter((name) => !second.includes(name))).toEqual([]);
    expect(third.filter((name) => !second.includes(name)).sort()).toEqual(["artifact", "execution"]);
    expect(second.filter((name) => !third.includes(name))).toEqual([]);
  });

  it("closes the /3 execution and artifact objects and types their counts", () => {
    const definition = (schema.$defs as Record<string, Node>).eval_row_3 as Node;
    const properties = definition.properties as Record<string, Node>;
    const execution = properties.execution as Node;
    const artifact = properties.artifact as Node;
    expect(execution.type).toBe("object");
    expect(execution.additionalProperties).toBe(false);
    expect(execution.required).toEqual(["exit_code"]);
    expect((execution.properties as Record<string, Node>).exit_code).toEqual({ type: ["integer", "null"] });
    expect(artifact.type).toEqual(["object", "null"]);
    expect(artifact.additionalProperties).toBe(false);
    expect(artifact.required).toEqual(["checks_passed", "checks_total"]);
    expect((artifact.properties as Record<string, Node>).checks_passed).toEqual({ type: "integer", minimum: 0 });
    expect((artifact.properties as Record<string, Node>).checks_total).toEqual({ type: "integer", minimum: 0 });
  });

  it("lists server_log in the tokens_source enum of /4 only", () => {
    const definitions = schema.$defs as Record<string, { properties: Record<string, { enum: unknown[] }> }>;
    for (const version of ["1", "2", "3"]) {
      expect(definitions[`eval_row_${version}`]?.properties.tokens_source?.enum).toEqual(["route_usage", "harness_log", "none"]);
    }
    expect(definitions.eval_row_4?.properties.tokens_source?.enum).toEqual(["route_usage", "harness_log", "server_log", "none"]);
    const holders = EVAL_ROW_VERSIONS.filter((version) => definitions[`eval_row_${version}`]?.properties.tokens_source?.enum.includes("server_log"));
    expect(holders).toEqual(["4"]);
  });

  it("lists the same closed sets that the validator enforces", () => {
    const definitions = schema.$defs as Record<string, { properties: Record<string, { enum: unknown[] }> }>;
    expect(definitions.eval_row_1?.properties.task_kind?.enum).toEqual(["writer", "judge", "other"]);
    expect(definitions.eval_row_1?.properties.gate_outcome?.enum).not.toContain("not_started");
    expect(definitions.eval_row_2?.properties.gate_outcome?.enum).toContain("not_started");
    expect(definitions.eval_row_3?.properties.gate_outcome?.enum).toEqual(definitions.eval_row_2?.properties.gate_outcome?.enum);
    expect(definitions.eval_row_3?.properties.schema?.enum).toEqual(["mister-clean.eval-row/3"]);
    expect(definitions.eval_row_4?.properties.schema?.enum).toEqual(["mister-clean.eval-row/4"]);
    expect(definitions.eval_row_4?.properties.gate_outcome?.enum).toEqual(definitions.eval_row_3?.properties.gate_outcome?.enum);
    expect(sorted(definitions.eval_row_2?.properties.tier?.enum.filter((value) => value !== null) ?? [])).toBe(sorted(TIERS));
  });
});
