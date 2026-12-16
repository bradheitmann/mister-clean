import { createHash } from "node:crypto";
import { appendFileSync, readFileSync } from "node:fs";

const LEVELS: ReadonlySet<string> = new Set(["low", "high"]);

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failures(bytes: Uint8Array, pin: string | undefined): string[] {
  const found: string[] = [];
  if (pin !== undefined && createHash("sha256").update(bytes).digest("hex") !== pin) {
    found.push("sha256 differs from the pin");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    return [...found, "not valid JSON"];
  }
  if (!isObject(parsed)) return [...found, "not an object"];
  if (parsed.schema !== "demo.export/1") found.push("wrong schema");
  const records = parsed.records;
  if (!Array.isArray(records) || records.length === 0) return [...found, "no records"];
  for (const [index, record] of records.entries()) {
    if (!isObject(record) || typeof record.id !== "string") {
      found.push(`records[${index}] has no id`);
    } else if (typeof record.level !== "string" || !LEVELS.has(record.level)) {
      found.push(`${record.id}: level is not low or high`);
    }
  }
  return found;
}

const args = process.argv.slice(2);
const [path, pin] = args;
if (path === undefined) {
  console.error("usage: check-levels.ts <artifact> [<sha256>]");
  process.exit(2);
}
const log = process.env.ARGV_LOG;
if (log !== undefined) appendFileSync(log, `${JSON.stringify(args)}\n`);
const problems = failures(readFileSync(path), pin);
for (const problem of problems) console.error(`FAIL ${problem}`);
process.exit(problems.length === 0 ? 0 : 1);
