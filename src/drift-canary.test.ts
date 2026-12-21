import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "vitest";

import { canonicalJson } from "./canonical-json.js";
import { runCli } from "./cli.js";
import {
  GENESIS_PREV_SHA256,
  canaryEventLines,
  decideCanary,
  parseCanaryPolicy,
  readCanaryAtlas,
  readCanaryEvidence,
  readCanaryLedger,
  type CanaryAtlas,
  type CanaryEvent,
  type CanaryEvidence,
  type CanaryLedger,
  type CanaryPolicy,
  type CanaryResult,
} from "./drift-canary.js";
import {
  OTHER_SOURCE,
  atlasBytes,
  inputDigest,
  makeItems,
  policyObject,
  sha,
  writeEvidence,
  type AtlasSpec,
  type GroupSpec,
  type Item,
} from "./drift-canary.fixtures/evidence-builder.test-fixture.js";

const NOW = "2026-12-16T12:00:00Z";
const ROUTE_ID = "route.provider-a.wire-a";
const RELAXED = { max_accuracy_drop: "1", max_coverage_drop: "1", max_brier_rise: "2", max_ece_rise: "1", max_latency_p95_ratio: "1000" };

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function scratch(): string {
  const root = mkdtempSync(join(tmpdir(), "mister-clean-canary-"));
  roots.push(root);
  return root;
}

function must<T>(result: CanaryResult<T>): T {
  if (!result.ok) throw new Error(`expected success, got ${JSON.stringify(result.problems)}`);
  return result.value;
}

function problemsOf<T>(result: CanaryResult<T>): readonly { readonly code: string; readonly path: string; readonly detail: string; readonly line: number | null }[] {
  if (result.ok) throw new Error("expected a refusal");
  return result.problems;
}

let written = 0;

function evidenceOf(groups: readonly GroupSpec[]): CanaryEvidence {
  written += 1;
  const directory = scratch();
  const path = writeEvidence(directory, `evidence-${written}`, groups);
  const sidecar = readFileSync(path.replace(/\.jsonl$/u, ".sha256"), "utf8");
  return must(readCanaryEvidence(new Uint8Array(readFileSync(path)), sidecar));
}

function policyOf(thresholds: Record<string, unknown> = {}, requalifyAfter = 2): CanaryPolicy {
  return must(parseCanaryPolicy(JSON.stringify(policyObject({ thresholds, requalify_after: requalifyAfter }))));
}

function freshAtlas(overrides: Partial<AtlasSpec["routes"][number]> = {}): AtlasSpec {
  return { routes: [{ id: ROUTE_ID, provider: "provider.provider-a", wire: "wire-a", last_verified: "2026-12-16", freshness_days: 7, ...overrides }] };
}

function atlasOf(spec: AtlasSpec): CanaryAtlas {
  return must(readCanaryAtlas(atlasBytes(spec)));
}

function ledgerOf(text: string): CanaryLedger {
  return must(readCanaryLedger(text));
}

interface Run {
  readonly base: readonly GroupSpec[];
  readonly cand: readonly GroupSpec[];
  readonly policy?: CanaryPolicy;
  readonly atlas?: AtlasSpec;
  readonly ledger?: string;
  readonly now?: string;
}

function decide(run: Run): CanaryResult<readonly CanaryEvent[]> {
  return decideCanary({
    policy: run.policy ?? policyOf(RELAXED),
    policy_sha256: sha("policy"),
    baseline: evidenceOf(run.base),
    candidate: evidenceOf(run.cand),
    atlas: atlasOf(run.atlas ?? freshAtlas()),
    ledger: ledgerOf(run.ledger ?? ""),
    now: run.now ?? NOW,
  });
}

function eventsOf(run: Run): readonly CanaryEvent[] {
  return must(decide(run));
}

function only(run: Run): CanaryEvent {
  const events = eventsOf(run);
  expect(events).toHaveLength(1);
  return events[0] as CanaryEvent;
}

const TEN = makeItems(10);

function group(items: readonly Item[], extra: Omit<GroupSpec, "items"> = {}): GroupSpec[] {
  return [{ items, ...extra }];
}

describe("canary policy", () => {
  const fixture = fileURLToPath(new URL("./drift-canary.fixtures/example-policy.json", import.meta.url));

  it("validates the example policy", () => {
    const policy = must(parseCanaryPolicy(readFileSync(fixture, "utf8")));
    expect(policy.thresholds.min_n).toBe(30);
    expect(policy.thresholds.max_latency_p95_ratio).toBe("1.5");
    expect(policy.requalify_after).toBe(2);
    expect(policy.fixture_source_sha256s).toHaveLength(2);
  });

  const refusals: ReadonlyArray<readonly [string, (policy: Record<string, unknown>) => void, string, string]> = [
    ["a missing threshold", (policy) => delete (policy.thresholds as Record<string, unknown>).max_brier_rise, "C1_missing_key", "$.thresholds.max_brier_rise"],
    ["an unknown key", (policy) => { policy.surprise = 1; }, "C1_unknown_key", "$.surprise"],
    ["an unknown threshold key", (policy) => { (policy.thresholds as Record<string, unknown>).max_extra = "1"; }, "C1_unknown_key", "$.thresholds.max_extra"],
    ["a decimal with an exponent", (policy) => { (policy.thresholds as Record<string, unknown>).max_ece_rise = "5e-2"; }, "C1_type", "$.thresholds.max_ece_rise"],
    ["a number where a decimal string is declared", (policy) => { (policy.thresholds as Record<string, unknown>).max_accuracy_drop = 0.05; }, "C1_type", "$.thresholds.max_accuracy_drop"],
    ["min_n of 0", (policy) => { (policy.thresholds as Record<string, unknown>).min_n = 0; }, "C1_type", "$.thresholds.min_n"],
    ["requalify_after of 0", (policy) => { policy.requalify_after = 0; }, "C1_type", "$.requalify_after"],
    ["an empty fixture_source_sha256s", (policy) => { policy.fixture_source_sha256s = []; }, "C1_type", "$.fixture_source_sha256s"],
    ["a fixture digest that is not 64 hex characters", (policy) => { policy.fixture_source_sha256s = ["abc"]; }, "C1_type", "$.fixture_source_sha256s[0]"],
  ];

  for (const [name, edit, code, path] of refusals) {
    it(`refuses ${name} with ${code} at ${path}`, () => {
      const policy = policyObject();
      edit(policy);
      const problems = problemsOf(parseCanaryPolicy(JSON.stringify(policy)));
      expect(problems.map((problem) => `${problem.code} ${problem.path}`)).toContain(`${code} ${path}`);
    });
  }

  it("refuses a file that is not JSON and a file with another schema", () => {
    expect(problemsOf(parseCanaryPolicy("{"))[0]?.code).toBe("C1_not_json");
    const other = { ...policyObject(), schema: "mister-clean.canary-policy/2" };
    expect(problemsOf(parseCanaryPolicy(JSON.stringify(other)))[0]).toMatchObject({ code: "C1_schema", path: "$.schema" });
  });

  it("reports every problem at once", () => {
    const policy = policyObject();
    delete (policy.thresholds as Record<string, unknown>).max_brier_rise;
    policy.requalify_after = 0;
    expect(problemsOf(parseCanaryPolicy(JSON.stringify(policy)))).toHaveLength(2);
  });
});

describe("canary drift", () => {
  const baseline = group(TEN);

  function degraded(count: number, kind: "wrong" | "abstain"): GroupSpec[] {
    return group(makeItems(10, (index) => (index < count ? { kind } : {})));
  }

  it("treats an accuracy drop equal to its bound as inside and one hundred-millionth more as drift, naming both values", () => {
    const inside = only({ base: baseline, cand: degraded(2, "wrong"), policy: policyOf({ ...RELAXED, max_accuracy_drop: "0.2" }) });
    expect(inside.outcome).toBe("pass");
    const outside = only({ base: baseline, cand: degraded(2, "wrong"), policy: policyOf({ ...RELAXED, max_accuracy_drop: "0.19999999" }) });
    expect(outside.outcome).toBe("drift");
    expect(outside.breaches).toEqual([{ code: "accuracy_drop", baseline: "1", candidate: "0.8", limit: "0.19999999" }]);
    const further = only({ base: baseline, cand: degraded(3, "wrong"), policy: policyOf({ ...RELAXED, max_accuracy_drop: "0.2" }) });
    expect(further.breaches).toEqual([{ code: "accuracy_drop", baseline: "1", candidate: "0.7", limit: "0.2" }]);
  });

  it("treats a coverage drop equal to its bound as inside and more as drift, naming both values", () => {
    const inside = only({ base: baseline, cand: degraded(2, "abstain"), policy: policyOf({ ...RELAXED, max_coverage_drop: "0.2" }) });
    expect(inside.outcome).toBe("pass");
    const outside = only({ base: baseline, cand: degraded(3, "abstain"), policy: policyOf({ ...RELAXED, max_coverage_drop: "0.2" }) });
    expect(outside.outcome).toBe("drift");
    expect(outside.breaches).toEqual([{ code: "coverage_drop", baseline: "1", candidate: "0.7", limit: "0.2" }]);
  });

  it("treats a brier rise equal to its bound as inside and one hundred-millionth more as drift, naming both values", () => {
    const sharp = group(makeItems(10, () => ({ p: "0.9" })));
    const blurred = group(makeItems(10, () => ({ p: "0.8" })));
    expect(only({ base: sharp, cand: blurred, policy: policyOf({ ...RELAXED, max_brier_rise: "0.06" }) }).outcome).toBe("pass");
    const outside = only({ base: sharp, cand: blurred, policy: policyOf({ ...RELAXED, max_brier_rise: "0.05999999" }) });
    expect(outside.outcome).toBe("drift");
    expect(outside.breaches).toEqual([{ code: "brier_rise", baseline: "0.02", candidate: "0.08", limit: "0.05999999" }]);
  });

  it("treats an ece rise equal to its bound as inside and one hundred-millionth more as drift, naming both values", () => {
    const sharp = group(makeItems(10, () => ({ p: "0.9" })));
    const blurred = group(makeItems(10, () => ({ p: "0.8" })));
    expect(only({ base: sharp, cand: blurred, policy: policyOf({ ...RELAXED, max_ece_rise: "0.1" }) }).outcome).toBe("pass");
    const outside = only({ base: sharp, cand: blurred, policy: policyOf({ ...RELAXED, max_ece_rise: "0.09999999" }) });
    expect(outside.outcome).toBe("drift");
    expect(outside.breaches).toEqual([{ code: "ece_rise", baseline: "0.1", candidate: "0.2", limit: "0.09999999" }]);
  });

  it("treats a p95 decision latency of exactly the ratio as inside and one millisecond more as drift, naming both values", () => {
    const slowed = (decision: number): GroupSpec[] => group(makeItems(10, (index) => (index === 9 ? { decision } : {})));
    expect(only({ base: baseline, cand: slowed(60), policy: policyOf({ ...RELAXED, max_latency_p95_ratio: "1.5" }) }).outcome).toBe("pass");
    const outside = only({ base: baseline, cand: slowed(61), policy: policyOf({ ...RELAXED, max_latency_p95_ratio: "1.5" }) });
    expect(outside.outcome).toBe("drift");
    expect(outside.breaches).toEqual([{ code: "latency_p95_decision", baseline: "40", candidate: "61", limit: "1.5" }]);
  });

  it("treats a p95 total latency of exactly the ratio as inside and one millisecond more as drift, naming both values", () => {
    const slowed = (total: number): GroupSpec[] => group(makeItems(10, (index) => (index === 9 ? { total } : {})));
    expect(only({ base: baseline, cand: slowed(150), policy: policyOf({ ...RELAXED, max_latency_p95_ratio: "1.5" }) }).outcome).toBe("pass");
    const outside = only({ base: baseline, cand: slowed(151), policy: policyOf({ ...RELAXED, max_latency_p95_ratio: "1.5" }) });
    expect(outside.outcome).toBe("drift");
    expect(outside.breaches).toEqual([{ code: "latency_p95_total", baseline: "100", candidate: "151", limit: "1.5" }]);
  });

  it("does not compare a metric that is null on either side", () => {
    const silent = group(makeItems(10, () => ({ decision: null })));
    const event = only({ base: silent, cand: group(makeItems(10, () => ({ decision: 5000 }))), policy: policyOf({ ...RELAXED, max_latency_p95_ratio: "1.5" }) });
    expect(event.outcome).toBe("pass");
  });

  it("names a key missing from the candidate as drift and ignores a key only the candidate has", () => {
    const event = only({ base: baseline, cand: group(TEN, { provider: "provider-b" }) });
    expect(event.outcome).toBe("drift");
    expect(event.breaches).toEqual([{ code: "missing_from_candidate", baseline: "v1", candidate: null, limit: null }]);
    expect(event.candidate_harness).toBeNull();
    expect(event.baseline_harness).toEqual({ id: "canary-suite", version: "v1" });
  });

  it("names a candidate whose input set differs by one item as fixture_mismatch even when every metric agrees", () => {
    const swapped = makeItems(10).map((item, index) => (index === 3 ? { ...item, input: inputDigest(99) } : item));
    const event = only({ base: baseline, cand: group(swapped) });
    expect(event.outcome).toBe("drift");
    expect(event.breaches.map((entry) => entry.code)).toEqual(["fixture_mismatch"]);
    expect(event.breaches[0]?.baseline).not.toBe(event.breaches[0]?.candidate);
  });

  it("treats a candidate with the same inputs repeated as the same set", () => {
    const repeated = [...TEN, ...makeItems(10)];
    expect(only({ base: baseline, cand: group(repeated) }).outcome).toBe("pass");
  });

  it("ignores a group outside fixture_source_sha256s", () => {
    const events = eventsOf({
      base: [...baseline, { items: TEN, source: OTHER_SOURCE, question: "question-b" }],
      cand: baseline,
    });
    expect(events).toHaveLength(1);
    expect(JSON.parse((events[0] as CanaryEvent).route_key).source_sha256).not.toBe(OTHER_SOURCE);
  });

  it("calls a route inconclusive when n_labeled is below min_n on the baseline or on the candidate", () => {
    const thin = only({ base: baseline, cand: baseline, policy: policyOf({ ...RELAXED, min_n: 11 }) });
    expect(thin.outcome).toBe("inconclusive");
    expect(thin.breaches).toEqual([{ code: "n_labeled_below_min_n", baseline: "10", candidate: "10", limit: "11" }]);
    const candidateThin = only({ base: baseline, cand: group(makeItems(10, (index) => (index < 8 ? { kind: "abstain" } : {}))), policy: policyOf({ ...RELAXED, min_n: 4 }) });
    expect(candidateThin.outcome).toBe("inconclusive");
    expect(candidateThin.breaches[0]).toMatchObject({ code: "n_labeled_below_min_n", baseline: "10", candidate: "2", limit: "4" });
    const baselineThin = only({ base: group(makeItems(10, (index) => (index < 8 ? { kind: "abstain" } : {}))), cand: baseline, policy: policyOf({ ...RELAXED, min_n: 4 }) });
    expect(baselineThin.outcome).toBe("inconclusive");
  });

  it("keeps the route key across a harness version change and records both versions", () => {
    const event = only({ base: group(TEN, { harness: "v1" }), cand: group(TEN, { harness: "v2" }) });
    expect(event.outcome).toBe("pass");
    expect(event.baseline_harness?.version).toBe("v1");
    expect(event.candidate_harness?.version).toBe("v2");
    const key = JSON.parse(event.route_key) as { identity: Record<string, unknown> };
    expect(key.identity.harness).toBeUndefined();
    expect(key.identity.route).toEqual({ provider_id: "provider-a", wire_id: "wire-a" });
  });

  it("ranks stale above drift above inconclusive and lists every breach", () => {
    const run: Run = { base: baseline, cand: degraded(5, "wrong"), policy: policyOf({ ...RELAXED, max_accuracy_drop: "0.2", min_n: 11 }) };
    expect(only(run).outcome).toBe("drift");
    const stale = only({ ...run, atlas: freshAtlas({ last_verified: "2026-11-01" }) });
    expect(stale.outcome).toBe("stale");
    expect(stale.breaches.map((entry) => entry.code)).toEqual(["route_expired", "accuracy_drop", "n_labeled_below_min_n"]);
  });

  it("refuses when no baseline route belongs to a pinned fixture and when one file repeats a route key", () => {
    const none = decide({ base: [{ items: TEN, source: OTHER_SOURCE }], cand: baseline });
    expect(problemsOf(none)[0]?.code).toBe("C5_no_routes");
    const twice = decide({ base: [{ items: TEN, harness: "v1" }, { items: TEN, harness: "v2" }], cand: baseline });
    expect(problemsOf(twice)[0]?.code).toBe("C2_duplicate_route");
  });

  it("refuses a file that fails the decision-evidence validator", () => {
    const directory = scratch();
    const path = writeEvidence(directory, "tampered", baseline);
    const bytes = new Uint8Array(readFileSync(path));
    const sidecar = readFileSync(path.replace(/\.jsonl$/u, ".sha256"), "utf8");
    const edited = new TextEncoder().encode(new TextDecoder().decode(bytes).replace('"n":10', '"n":11'));
    expect(problemsOf(readCanaryEvidence(edited, sidecar)).map((problem) => problem.code)).toContain("C2_evidence_invalid");
    expect(problemsOf(readCanaryEvidence(bytes, null)).map((problem) => problem.detail).join(" ")).toContain("D9_sidecar_missing");
  });

  it("reads the aggregates the validator closed and does not recompute them", () => {
    const evidence = evidenceOf(group(TEN));
    expect(evidence.routes[0]).toMatchObject({ n_labeled: 10, accuracy: "1", coverage: "1", brier: "0.08", latency_p95_total: 100, latency_p95_decision: 40 });
  });
});

describe("canary freshness", () => {
  const baseline = group(TEN);
  const verified = "2026-12-09";

  function outcomeAt(now: string, atlas: AtlasSpec = freshAtlas({ last_verified: verified })): CanaryEvent {
    return only({ base: baseline, cand: baseline, atlas, now });
  }

  it("treats a route whose age equals freshness_days as current and one day older as route_expired", () => {
    const current = outcomeAt("2026-12-16T12:00:00Z");
    expect(current.outcome).toBe("pass");
    expect(current.freshness_days).toBe(7);
    expect(current.last_verified).toBe(verified);
    expect(current.atlas_route).toBe(`model-atlas:${ROUTE_ID}@2026.12.16-1`);
    const expired = outcomeAt("2026-12-16T12:00:00Z", freshAtlas({ last_verified: "2026-12-08" }));
    expect(expired.outcome).toBe("stale");
    expect(expired.breaches).toEqual([{ code: "route_expired", baseline: "2026-12-08", candidate: "2026-12-16", limit: "7" }]);
    expect(expired.atlas_route).toBe(`model-atlas:${ROUTE_ID}@2026.12.16-1`);
  });

  it("uses the route record's window and not the card's", () => {
    const atlas: AtlasSpec = {
      ...freshAtlas({ last_verified: "2026-12-01", freshness_days: 7 }),
      cards: [{ kind: "card", id: "card-a", freshness_days: 365, last_verified: "2026-12-16" }],
    };
    expect(outcomeAt(NOW, atlas).outcome).toBe("stale");
    const roomy: AtlasSpec = {
      ...freshAtlas({ last_verified: "2026-12-01", freshness_days: 30 }),
      cards: [{ kind: "card", id: "card-a", freshness_days: 1, last_verified: "2026-12-01" }],
    };
    expect(outcomeAt(NOW, roomy).outcome).toBe("pass");
  });

  it("ignores the export's own stale and freshness fields", () => {
    const flaggedButCurrent = outcomeAt(NOW, freshAtlas({ last_verified: verified, stale: true, freshness: "stale" }));
    expect(flaggedButCurrent.outcome).toBe("pass");
    const unflaggedButExpired = outcomeAt(NOW, freshAtlas({ last_verified: "2026-11-01", stale: false, freshness: "current" }));
    expect(unflaggedButExpired.outcome).toBe("stale");
  });

  it("calls no matching route and two matching routes route_unresolved", () => {
    const none = outcomeAt(NOW, { routes: [{ id: "route.other", provider: "provider.provider-a", wire: "other-wire", last_verified: verified, freshness_days: 7 }] });
    expect(none.outcome).toBe("stale");
    expect(none.breaches).toEqual([{ code: "route_unresolved", baseline: null, candidate: "0", limit: "1" }]);
    expect(none.atlas_route).toBeNull();
    expect(none.freshness_days).toBeNull();
    const wrongProvider = outcomeAt(NOW, { routes: [{ id: "route.x", provider: "provider.provider-b", wire: "wire-a", last_verified: verified, freshness_days: 7 }] });
    expect(wrongProvider.breaches[0]?.code).toBe("route_unresolved");
    const two = outcomeAt(NOW, {
      routes: [
        { id: "route.one", provider: "provider.provider-a", wire: "wire-a", last_verified: verified, freshness_days: 7 },
        { id: "route.two", provider: "provider.provider-a", wire: "wire-a", last_verified: verified, freshness_days: 7 },
      ],
    });
    expect(two.outcome).toBe("stale");
    expect(two.breaches).toEqual([{ code: "route_unresolved", baseline: null, candidate: "2", limit: "1" }]);
    expect(two.atlas_route).toBeNull();
  });

  it("calls a superseded route route_superseded even when it is within its window", () => {
    const event = outcomeAt(NOW, freshAtlas({ last_verified: "2026-12-16", status: "superseded" }));
    expect(event.outcome).toBe("stale");
    expect(event.breaches).toEqual([{ code: "route_superseded", baseline: null, candidate: "superseded", limit: null }]);
    expect(event.atlas_route).toBe(`model-atlas:${ROUTE_ID}@2026.12.16-1`);
  });

  const malformed: ReadonlyArray<readonly [string, AtlasSpec, string]> = [
    ["a route", { routes: [{ id: "route.broken", provider: "provider.provider-a", wire: "wire-a", last_verified: "2026-12-16" }] }, "route route.broken"],
    ["a card", { routes: [], cards: [{ kind: "card", id: "card-broken", last_verified: "2026-12-16" }] }, "card card-broken"],
    ["a provider", { routes: [], providers: [{ kind: "provider", id: "provider.broken", last_verified: "2026-12-16" }] }, "provider provider.broken"],
    ["a route with a fractional window", { routes: [{ id: "route.half", provider: "provider.provider-a", wire: "wire-a", last_verified: "2026-12-16", freshness_days: 6.5 }] }, "route route.half"],
    ["a route with an impossible date", { routes: [{ id: "route.date", provider: "provider.provider-a", wire: "wire-a", last_verified: "2026-02-30", freshness_days: 7 }] }, "route route.date"],
  ];

  for (const [name, spec, expected] of malformed) {
    it(`refuses ${name} without a usable freshness_days or last_verified, naming its id`, () => {
      const problems = problemsOf(readCanaryAtlas(atlasBytes(spec)));
      expect(problems[0]?.code).toBe("C3_atlas_record");
      expect(problems.map((problem) => problem.detail).join(" ")).toContain(expected);
    });
  }

  it("refuses an export with another schema, naming the value seen and both accepted, and one with no export_version", () => {
    const wrong = new TextEncoder().encode(JSON.stringify({ schema: "model-atlas.export/3", export_version: "x", records: [] }));
    const problem = problemsOf(readCanaryAtlas(wrong))[0];
    expect(problem?.code).toBe("C3_atlas_schema");
    for (const name of ["model-atlas.export/3", "model-atlas.export/1", "model-atlas.export/2"]) expect(problem?.detail).toContain(name);
    const bare = new TextEncoder().encode(JSON.stringify({ schema: "model-atlas.export/1", records: [] }));
    expect(problemsOf(readCanaryAtlas(bare))[0]?.path).toBe("$.export_version");
  });

  it("atlas schema: export/2 is read like export/1", () => {
    const first = must(readCanaryAtlas(atlasBytes(freshAtlas())));
    const export2 = JSON.parse(new TextDecoder().decode(atlasBytes(freshAtlas()))) as Record<string, unknown>;
    const [route] = export2.records as Record<string, unknown>[];
    const second = must(
      readCanaryAtlas(
        new TextEncoder().encode(
          JSON.stringify({
            ...export2,
            schema: "model-atlas.export/2",
            records: [{ ...route, is_free: "not read", tariff: { input_usd_per_mtok: { micro_usd_per_mtok: "not read", value: 1 } } }],
          }),
        ),
      ),
    );
    expect(second).toEqual({ ...first, sha256: second.sha256 });
    expect(second.sha256).not.toBe(first.sha256);
  });

  it("atlas schema: the pinned 2026.12.20-3 fixture reads 140 routes", () => {
    const fixture = fileURLToPath(new URL("../customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.20-3.json", import.meta.url));
    const atlas = must(readCanaryAtlas(new Uint8Array(readFileSync(fixture))));
    expect(atlas.export_version).toBe("2026.12.20-3");
    expect(atlas.routes).toHaveLength(140);
  });

  it("takes the UTC date of now, late in the day and just after midnight", () => {
    expect(outcomeAt("2026-12-16T23:59:59Z").outcome).toBe("pass");
    expect(outcomeAt("2026-12-16T23:59:59.999999999Z").outcome).toBe("pass");
    expect(outcomeAt("2026-12-17T00:00:00Z").outcome).toBe("stale");
    expect(outcomeAt("2026-12-17T00:00:00Z").breaches[0]).toMatchObject({ candidate: "2026-12-17" });
    expect(outcomeAt("2026-12-09T00:00:00Z").outcome).toBe("pass");
  });

  it("refuses a now that is not RFC 3339 UTC ending in Z", () => {
    for (const now of ["2026-12-16T12:00:00+00:00", "2026-12-16", "2026-12-16T12:00:00", "2026-12-16T25:00:00Z", "2026-02-30T00:00:00Z", ""]) {
      expect(problemsOf(decide({ base: baseline, cand: baseline, now }))[0]?.code).toBe("C5_now_invalid");
    }
  });
});

describe("canary ledger", () => {
  const baseline = group(TEN);
  const failing = group(makeItems(10, (index) => (index < 5 ? { kind: "wrong" } : {})));
  type Kind = "pass" | "drift" | "stale" | "inconclusive";

  function session(requalifyAfter = 2) {
    let text = "";
    let tick = 0;
    return {
      get text(): string {
        return text;
      },
      set text(value: string) {
        text = value;
      },
      step(kind: Kind): CanaryEvent {
        tick += 1;
        const events = must(
          decide({
            base: baseline,
            cand: kind === "drift" ? failing : baseline,
            policy: policyOf({ max_accuracy_drop: "0.2", max_coverage_drop: "0.2", max_brier_rise: "0.5", max_ece_rise: "0.5", max_latency_p95_ratio: "1.5", min_n: kind === "inconclusive" ? 11 : 4 }, requalifyAfter),
            atlas: freshAtlas(kind === "stale" ? { last_verified: "2026-11-01" } : {}),
            ledger: text,
            now: `2026-12-16T12:${String(tick).padStart(2, "0")}:00Z`,
          }),
        );
        text += canaryEventLines(events);
        return events[0] as CanaryEvent;
      },
    };
  }

  it("starts a new route quarantined as never_qualified", () => {
    const first = session().step("pass");
    expect(first).toMatchObject({ outcome: "pass", state_before: "quarantined", state_after: "quarantined", quarantine_reason: "never_qualified", streak: 1 });
    expect(first.prev_sha256).toBe(GENESIS_PREV_SHA256);
    const failed = session().step("drift");
    expect(failed).toMatchObject({ outcome: "drift", state_after: "quarantined", quarantine_reason: "drift", streak: 0 });
  });

  it("requalifies after requalify_after consecutive passes", () => {
    const run = session(2);
    run.step("pass");
    const second = run.step("pass");
    expect(second).toMatchObject({ state_before: "quarantined", state_after: "qualified", quarantine_reason: null, streak: 2 });
    expect([...ledgerOf(run.text).routes.values()].map((entry) => entry.state)).toEqual(["qualified"]);
    const single = session(1);
    expect(single.step("pass")).toMatchObject({ state_after: "qualified", streak: 1 });
  });

  it("resets the streak on an inconclusive check without changing the state", () => {
    const run = session(2);
    run.step("pass");
    expect(run.step("inconclusive")).toMatchObject({ outcome: "inconclusive", state_after: "quarantined", streak: 0, quarantine_reason: "never_qualified" });
    expect(run.step("pass")).toMatchObject({ state_after: "quarantined", streak: 1 });
    expect(run.step("pass")).toMatchObject({ state_after: "qualified", streak: 2 });
    expect(run.step("inconclusive")).toMatchObject({ state_before: "qualified", state_after: "qualified", streak: 0 });
  });

  it("quarantines a qualified route on drift and on stale, and keeps the streak at 0 until it passes again", () => {
    const run = session(2);
    run.step("pass");
    run.step("pass");
    expect(run.step("drift")).toMatchObject({ state_before: "qualified", state_after: "quarantined", quarantine_reason: "drift", streak: 0 });
    expect(run.step("pass")).toMatchObject({ state_after: "quarantined", quarantine_reason: "drift", streak: 1 });
    expect(run.step("pass")).toMatchObject({ state_after: "qualified", streak: 2 });
    expect(run.step("stale")).toMatchObject({ state_before: "qualified", state_after: "quarantined", quarantine_reason: "stale", streak: 0 });
  });

  it("chains each event to the line before it", () => {
    const run = session(2);
    run.step("pass");
    run.step("pass");
    const lines = run.text.split("\n").filter((line) => line.length > 0);
    const second = JSON.parse(lines[1] as string) as CanaryEvent;
    expect(second.prev_sha256).toBe(sha(lines[0] as string));
    expect(ledgerOf(run.text).lastHash).toBe(sha(lines[1] as string));
  });

  it("appends one event per route in route-key order", () => {
    const two = [...group(TEN, { provider: "provider-b" }), ...group(TEN, { provider: "provider-a" })];
    const atlas: AtlasSpec = {
      routes: [
        { id: "route.a", provider: "provider.provider-a", wire: "wire-a", last_verified: "2026-12-16", freshness_days: 7 },
        { id: "route.b", provider: "provider.provider-b", wire: "wire-a", last_verified: "2026-12-16", freshness_days: 7 },
      ],
    };
    const events = eventsOf({ base: two, cand: two, atlas });
    expect(events.map((event) => event.route_key)).toEqual([...events.map((event) => event.route_key)].sort());
    expect(events).toHaveLength(2);
    expect(events[1]?.prev_sha256).toBe(sha(canonicalJson(events[0])));
  });

  function threeEvents(): string[] {
    const run = session(3);
    run.step("pass");
    run.step("pass");
    run.step("drift");
    return run.text.split("\n").filter((line) => line.length > 0);
  }

  const joinLines = (lines: readonly string[]): string => `${lines.join("\n")}\n`;
  const codesOf = (text: string): string[] => problemsOf(readCanaryLedger(text)).map((problem) => problem.code);

  it("accepts an untouched ledger and an empty one", () => {
    expect(ledgerOf(joinLines(threeEvents())).events).toHaveLength(3);
    const empty = ledgerOf("");
    expect(empty.events).toEqual([]);
    expect(empty.lastHash).toBe(GENESIS_PREV_SHA256);
    expect(empty.lastNow).toBeNull();
  });

  it("refuses a ledger whose middle line was edited and written back in canonical form", () => {
    const lines = threeEvents();
    const edited = { ...(JSON.parse(lines[1] as string) as CanaryEvent), streak: 0 };
    const problems = problemsOf(readCanaryLedger(joinLines([lines[0] as string, canonicalJson(edited), lines[2] as string])));
    expect(problems).toEqual([expect.objectContaining({ code: "C4_ledger_chain", line: 3, path: "$.prev_sha256" })]);
  });

  it("refuses a ledger whose first line was edited", () => {
    const lines = threeEvents();
    const edited = { ...(JSON.parse(lines[0] as string) as CanaryEvent), outcome: "drift" };
    expect(codesOf(joinLines([canonicalJson(edited), ...lines.slice(1)]))).toContain("C4_ledger_chain");
  });

  it("refuses a reordered ledger", () => {
    const lines = threeEvents();
    expect(codesOf(joinLines([lines[1] as string, lines[0] as string, lines[2] as string]))).toContain("C4_ledger_chain");
  });

  it("refuses a ledger with a line removed from the middle", () => {
    const lines = threeEvents();
    expect(codesOf(joinLines([lines[0] as string, lines[2] as string]))).toContain("C4_ledger_chain");
  });

  it("refuses a ledger line that is not canonical, has an unknown key, or has no final newline", () => {
    const lines = threeEvents();
    const pretty = JSON.stringify(JSON.parse(lines[2] as string), null, 1).replace(/\n/gu, " ");
    expect(codesOf(joinLines([lines[0] as string, lines[1] as string, pretty]))).toContain("C4_ledger_line");
    const extra = canonicalJson({ ...(JSON.parse(lines[2] as string) as CanaryEvent), extra: 1 });
    expect(problemsOf(readCanaryLedger(joinLines([lines[0] as string, lines[1] as string, extra])))[0]).toMatchObject({ code: "C4_ledger_line", line: 3, path: "$.extra" });
    expect(codesOf(lines.join("\n"))).toContain("C4_ledger_line");
    expect(codesOf(`${lines[0] as string}\n\n`)).toContain("C4_ledger_line");
  });

  it("refuses a now earlier than the last ledger event and accepts an equal one", () => {
    const run = session(2);
    run.step("pass");
    const earlier = decide({ base: baseline, cand: baseline, ledger: run.text, now: "2026-12-16T12:00:30Z" });
    expect(problemsOf(earlier)[0]?.code).toBe("C5_now_regressed");
    const equal = decide({ base: baseline, cand: baseline, ledger: run.text, now: "2026-12-16T12:01:00Z" });
    expect(equal.ok).toBe(true);
  });

  it("records the hashes of the four inputs on every event", () => {
    const event = only({ base: baseline, cand: baseline });
    for (const key of ["baseline_sha256", "candidate_sha256", "atlas_sha256", "policy_sha256"] as const) {
      expect(event[key]).toMatch(/^[0-9a-f]{64}$/u);
    }
    expect(event.baseline_sha256).toBe(event.candidate_sha256);
  });

  it("leaves the ledger file byte-identical when a check is refused", async () => {
    const root = scratch();
    const evidence = writeEvidence(root, "evidence", baseline);
    const policy = join(root, "policy.json");
    writeFileSync(policy, JSON.stringify(policyObject()));
    const atlas = join(root, "atlas.json");
    writeFileSync(atlas, atlasBytes(freshAtlas()));
    const ledger = join(root, "ledger.jsonl");
    const args = (now: string): string[] => ["canary", "check", "--policy", policy, "--baseline", evidence, "--candidate", evidence, "--atlas", atlas, "--ledger", ledger, "--now", now];
    const quiet = { stdout: () => undefined, stderr: () => undefined };

    expect(await runCli(args("2026-12-16T12:05:00Z"), quiet)).toBe(1);
    const accepted = readFileSync(ledger, "utf8");
    expect(accepted.split("\n").filter((line) => line.length > 0)).toHaveLength(1);

    expect(await runCli(args("2026-12-16T12:00:00Z"), quiet)).toBe(2);
    expect(readFileSync(ledger, "utf8")).toBe(accepted);

    const doubled = `${accepted}${accepted}`;
    writeFileSync(ledger, doubled);
    expect(await runCli(args("2026-12-16T12:10:00Z"), quiet)).toBe(2);
    expect(readFileSync(ledger, "utf8")).toBe(doubled);
  });
});
