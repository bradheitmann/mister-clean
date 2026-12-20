import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { createFixtureRepository, fixtureCommit } from "../test-support/fixture-repo.js";

export const FIXTURES = fileURLToPath(new URL("./", import.meta.url));
export const SCENARIO_PREFIX = "mister-clean-ct-scenario-";
export const PINNED_FIXTURE = "demo.export-1.json";
export const FETCH_PATH = "exports/demo.export.json";

export type Json = Record<string, unknown>;

export function fixtureBytes(name: string): Buffer {
  return readFileSync(join(FIXTURES, name));
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export interface ScenarioOptions {
  readonly script?: string;
  readonly argv?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  readonly envFor?: (consumer: string) => Readonly<Record<string, string>>;
  readonly files?: Readonly<Record<string, string>>;
  readonly timeoutSeconds?: number;
  readonly mutants?: readonly string[];
  readonly upstream?: string;
  readonly upstreamExtra?: Readonly<Record<string, string>>;
  readonly pinnedEdit?: (bytes: Buffer) => Buffer;
}

export interface Scenario {
  readonly root: string;
  readonly consumer: string;
  readonly upstream: string;
  readonly manifestPath: string;
  readonly manifest: Json;
  readonly pin: string;
}

export function buildScenario(options: ScenarioOptions = {}): Scenario {
  const root = mkdtempSync(join(tmpdir(), SCENARIO_PREFIX));
  const consumer = join(root, "consumer");
  const upstream = join(root, "upstream");
  const script = options.script ?? "check-levels.ts";
  const mutants = options.mutants ?? ["field-change.patch"];
  const pin = sha256(fixtureBytes(PINNED_FIXTURE));

  createFixtureRepository(consumer);
  const focusDirectory = join(consumer, "customer-tests", "demo");
  mkdirSync(join(focusDirectory, "fixtures"), { recursive: true });
  mkdirSync(join(focusDirectory, "mutants"), { recursive: true });
  const pinned = fixtureBytes(PINNED_FIXTURE);
  writeFileSync(join(focusDirectory, "fixtures", PINNED_FIXTURE), options.pinnedEdit === undefined ? pinned : options.pinnedEdit(pinned));
  copyFileSync(join(FIXTURES, script), join(focusDirectory, script));
  for (const name of mutants) copyFileSync(join(FIXTURES, name), join(focusDirectory, "mutants", name));
  for (const [path, text] of Object.entries(options.files ?? {})) {
    mkdirSync(join(consumer, dirname(path)), { recursive: true });
    writeFileSync(join(consumer, path), text);
  }

  const manifest: Json = {
    schema: "customer-test/1",
    id: "consumer.demo.1",
    focus: "demo",
    owner: "tester",
    created: "2026-12-16",
    artifact: { name: "demo.export/1", version: "1", sha256: pin, fetch: FETCH_PATH },
    fixture: `customer-tests/demo/fixtures/${PINNED_FIXTURE}`,
    run: {
      argv: options.argv ?? ["bun", `customer-tests/demo/${script}`, "{artifact}", "{sha256}"],
      cwd: ".",
      timeout_s: options.timeoutSeconds ?? 60,
      env: { ...options.env, ...options.envFor?.(consumer) },
    },
    mutant: mutants.map((name) => ({ kind: "artifact_patch", ref: `customer-tests/demo/mutants/${name}`, expect: "fail" })),
    expect: "pass",
    writes: "none",
  };
  const manifestPath = join(focusDirectory, "consumer.demo.1.json");
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  fixtureCommit(consumer, "consumer");

  createFixtureRepository(upstream);
  const files: Record<string, string> = { [FETCH_PATH]: options.upstream ?? "demo.export-2.json", ...options.upstreamExtra };
  for (const [path, name] of Object.entries(files)) {
    mkdirSync(join(upstream, dirname(path)), { recursive: true });
    copyFileSync(join(FIXTURES, name), join(upstream, path));
  }
  fixtureCommit(upstream, "upstream");
  return { root, consumer, upstream, manifestPath, manifest, pin };
}
