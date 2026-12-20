import { writeFileSync } from "node:fs";

const target = process.env.ENV_FILE;
if (target === undefined) {
  console.error("ENV_FILE is required");
  process.exit(2);
}
writeFileSync(target, `${JSON.stringify(Object.keys(process.env).sort())}\n`);
process.exit(0);
