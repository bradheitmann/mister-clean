import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const PINNED = "02f4ed4d56286e84cfb8845cb1888b6eb8e3f9ebe9da554a7b427fda49d216e8";

const path = process.argv[2];
if (path === undefined) {
  console.error("usage: hash-reader.ts <artifact>");
  process.exit(2);
}
const actual = createHash("sha256").update(readFileSync(path)).digest("hex");
if (actual !== PINNED) {
  console.error("FAIL the artifact is not the pinned bytes");
  process.exit(1);
}
process.exit(0);
