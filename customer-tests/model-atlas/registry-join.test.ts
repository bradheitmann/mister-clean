import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pinnedSha256For } from "./registry-join.js";

const here = import.meta.dirname;
const repositoryRoot = resolve(here, "..", "..");
const spec = JSON.parse(readFileSync(join(here, "registry-join.json"), "utf8")) as { fixture: string; artifact: { sha256: string } };
const fixture = resolve(repositoryRoot, spec.fixture);
const script = join(here, "registry-join.ts");
const scratch: string[] = [];
const MONEY_ROUTE = "route.money-fixture";

function run(args: string[]) {
  return spawnSync("bun", [script, ...args], { cwd: repositoryRoot, encoding: "utf8" });
}

afterEach(() => {
  for (const root of scratch.splice(0)) rmSync(root, { recursive: true, force: true });
});

function exportWithRecord(record: Record<string, unknown>): string {
  const root = mkdtempSync(join(tmpdir(), "mister-clean-registry-join-"));
  scratch.push(root);
  const parsed = JSON.parse(readFileSync(fixture, "utf8")) as { records: readonly unknown[] };
  const path = join(root, "export.json");
  writeFileSync(path, JSON.stringify({ ...parsed, records: [...parsed.records, record] }, null, 2));
  return path;
}

function exportWithRoute(tariff: Record<string, unknown>, isFree: unknown): string {
  return exportWithRecord({ id: MONEY_ROUTE, kind: "route", is_free: isFree, tariff });
}

function failuresOn(path: string): string[] {
  return run([path]).stderr.split("\n").filter((line) => line.startsWith("FAIL "));
}

describe("model-atlas customer test pin", () => {
  it("fixture matches the pin: the vendored fixture's sha256 equals registry-join.json", () => {
    expect(createHash("sha256").update(readFileSync(fixture)).digest("hex")).toBe(spec.artifact.sha256);
    expect(pinnedSha256For(fixture)).toBe(spec.artifact.sha256);
  });

  it("pinned fixture: one changed byte fails with no sha argument", () => {
    const original = readFileSync(fixture);
    try {
      const edited = Buffer.from(original);
      const index = edited.indexOf(Buffer.from('"schema"'));
      edited[index + 1] = "S".charCodeAt(0);
      writeFileSync(fixture, edited);
      const result = run([fixture]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("pinned sha256 mismatch");
    } finally {
      writeFileSync(fixture, original);
    }
    expect(run([fixture]).status).toBe(0);
  });

  it("unpinned: another artifact without a sha argument runs semantic checks and says so", () => {
    const root = mkdtempSync(join(tmpdir(), "mister-clean-registry-join-"));
    scratch.push(root);
    const copy = join(root, "current-main.json");
    copyFileSync(fixture, copy);
    const result = run([copy]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("UNPINNED");
  });
});

it("schema: export/1 is refused naming the schema seen and model-atlas.export/2", () => {
  const result = run([join(here, "fixtures", "model-atlas.export-2026.12.16-2.json")]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('schema is "model-atlas.export/1", expected model-atlas.export/2');
});

it("money: a priced fact passes", () => {
  const priced = [["0.15", 150000], ["1.0", 1000000], ["0.0028", 2800], ["0.000001", 1], ["12", 12000000]] as const;
  for (const [value, micro] of priced) {
    const result = run([exportWithRoute({ input_usd_per_mtok: { value, micro_usd_per_mtok: micro } }, { value: false })]);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  }
});

it("money: a JSON-number value fails, naming the record, the fact and the value seen", () => {
  const path = exportWithRoute({ input_usd_per_mtok: { value: 0.15, micro_usd_per_mtok: 150000 } }, { value: false });
  expect(failuresOn(path)).toEqual([expect.stringContaining(`${MONEY_ROUTE}: tariff.input_usd_per_mtok value 0.15 is not a decimal string`)]);
});

it("money: a mismatch fails, naming the record, the fact, the amount seen and the amount the value gives", () => {
  const path = exportWithRoute({ input_usd_per_mtok: { value: "0.15", micro_usd_per_mtok: 150001 } }, { value: false });
  expect(failuresOn(path)).toEqual([
    expect.stringContaining(`${MONEY_ROUTE}: tariff.input_usd_per_mtok micro_usd_per_mtok 150001 differs from value "0.15" times 1000000 (150000)`),
  ]);
});

it("money: an unpriced null passes", () => {
  const result = run([
    exportWithRoute({ cached_input_usd_per_mtok: { unknown: "no cached-input rate is published", micro_usd_per_mtok: null } }, { value: false }),
  ]);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

it("money: an unpriced 0 on a paid route fails, naming the route that is not free", () => {
  for (const isFree of [{ value: false }, undefined]) {
    const path = exportWithRoute({ cached_input_usd_per_mtok: { unknown: "no cached-input rate is published", micro_usd_per_mtok: 0 } }, isFree);
    expect(failuresOn(path)).toContainEqual(expect.stringContaining(`${MONEY_ROUTE}: tariff.cached_input_usd_per_mtok micro_usd_per_mtok 0 on a route that is not free`));
  }
});

it("money: a 0 on a free route passes", () => {
  const result = run([
    exportWithRoute(
      { input_usd_per_mtok: { value: "0", micro_usd_per_mtok: 0 }, cached_input_usd_per_mtok: { unknown: "no cached-input rate is published", micro_usd_per_mtok: null } },
      { value: true },
    ),
  ]);
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
});

it("money: a priced 0 on a paid route fails, naming the route that is not free", () => {
  const path = exportWithRoute({ input_usd_per_mtok: { value: "0", micro_usd_per_mtok: 0 } }, { value: false });
  expect(failuresOn(path)).toEqual([expect.stringContaining(`${MONEY_ROUTE}: tariff.input_usd_per_mtok micro_usd_per_mtok 0 on a route that is not free (is_free.value false)`)]);
});

it("money: a fact missing micro_usd_per_mtok fails, naming the record, the fact and the value seen", () => {
  const path = exportWithRoute({ output_usd_per_mtok: { value: "0.15" } }, { value: false });
  expect(failuresOn(path)).toEqual([expect.stringContaining(`${MONEY_ROUTE}: tariff.output_usd_per_mtok has no micro_usd_per_mtok (value "0.15")`)]);
});

it("money: a malformed decimal string fails, naming the record, the fact and the string seen", () => {
  const malformed = [
    ["01", 1000000, false],
    ["1.", 1000000, false],
    ["1.1234567", 11234567, false],
    ["-1", 1000000, false],
    ["1e2", 1000000, false],
    [" 1", 1000000, false],
    ["", 0, true],
  ] as const;
  const refusals = malformed.map(([value, micro_usd_per_mtok, free]) =>
    failuresOn(exportWithRoute({ input_usd_per_mtok: { value, micro_usd_per_mtok } }, { value: free })),
  );
  expect(refusals).toEqual(
    malformed.map(([value]) => [
      expect.stringContaining(`${MONEY_ROUTE}: tariff.input_usd_per_mtok value ${JSON.stringify(value)} is not a decimal string matching `),
    ]),
  );
});

it("money: a micro_usd_per_mtok that is not null or a non-negative safe integer fails, naming the record, the fact and the value seen", () => {
  const notMicro = [
    [1.5, "0.15"],
    [-1, "0.15"],
    [2 ** 53, "0.15"],
    ["150000", "0.15"],
    [true, "0.000001"],
  ] as const;
  const refusals = notMicro.map(([micro_usd_per_mtok, value]) =>
    failuresOn(exportWithRoute({ input_usd_per_mtok: { value, micro_usd_per_mtok } }, { value: false })),
  );
  expect(refusals).toEqual(
    notMicro.map(([micro_usd_per_mtok]) => [
      expect.stringContaining(
        `${MONEY_ROUTE}: tariff.input_usd_per_mtok micro_usd_per_mtok ${JSON.stringify(micro_usd_per_mtok)} is not null or a non-negative safe integer`,
      ),
    ]),
  );
});

it("money: a priced fact with a null micro_usd_per_mtok fails, naming the record, the fact and the amount the value gives", () => {
  const path = exportWithRoute({ input_usd_per_mtok: { value: "0.15", micro_usd_per_mtok: null } }, { value: false });
  expect(failuresOn(path)).toEqual([
    expect.stringContaining(`${MONEY_ROUTE}: tariff.input_usd_per_mtok micro_usd_per_mtok null differs from value "0.15" times 1000000 (150000)`),
  ]);
});

it("money: an unpriced fact with a micro_usd_per_mtok that is not null fails, naming the record, the fact and the amount seen", () => {
  const amounts = [5, 0] as const;
  const refusals = amounts.map((micro_usd_per_mtok) =>
    failuresOn(
      exportWithRoute(
        { cached_input_usd_per_mtok: { unknown: "no cached-input rate is published", micro_usd_per_mtok } },
        { value: true },
      ),
    ),
  );
  expect(refusals).toEqual(
    amounts.map((micro_usd_per_mtok) => [
      expect.stringContaining(
        `${MONEY_ROUTE}: tariff.cached_input_usd_per_mtok micro_usd_per_mtok ${micro_usd_per_mtok} is not null for a fact with no value`,
      ),
    ]),
  );
});

it("route scope: the money rules judge records whose kind is route, and no other record", () => {
  const tariff = {
    input_usd_per_mtok: { value: "0.15", micro_usd_per_mtok: 150001 },
    cached_input_usd_per_mtok: { unknown: "no cached-input rate is published", micro_usd_per_mtok: 5 },
    output_usd_per_mtok: { value: "0", micro_usd_per_mtok: 0 },
  };
  const reasoningLevels = { kind: "documented", source: "src.models-dev-api", last_verified: "2026-11-17", value: ["high"] };
  const records = [
    { id: "card.money-unjudged", kind: "card", is_free: { value: false }, reasoning_levels: reasoningLevels, tariff },
    { id: "provider.money-unjudged", kind: "provider", is_free: { value: false }, tariff },
  ];
  const outcomes = records.map((record) => {
    const result = run([exportWithRecord(record)]);
    return [result.status, result.stderr] as const;
  });
  expect(outcomes).toEqual(records.map(() => [0, ""]));
});
