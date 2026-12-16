import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { evalRowSchemaText } from "../src/eval-row.js";

const rootPath = dirname(dirname(fileURLToPath(import.meta.url)));
const outputPath = join(rootPath, "assets/eval-row.schema.json");
const unknownArguments = process.argv.slice(2).filter((argument: string) => argument !== "--check");
if (unknownArguments.length > 0) throw new Error(`unknown argument(s): ${unknownArguments.join(" ")}; the only option is --check`);
const checkOnly = process.argv.includes("--check");
const source = evalRowSchemaText();

if (checkOnly) {
  if (!existsSync(outputPath) || readFileSync(outputPath, "utf8") !== source) {
    throw new Error(`eval-row JSON Schema is stale: ${relative(rootPath, outputPath)}; run bun scripts/generate_eval_row_schema.ts`);
  }
} else {
  writeFileSync(outputPath, source, "utf8");
}
console.error(`${checkOnly ? "Verified" : "Generated"} ${relative(rootPath, outputPath)}`);
