import { readFileSync, realpathSync, writeFileSync } from "node:fs";

const artifact = process.argv[2];
const target = process.env.REPORT_FILE;
if (artifact === undefined || target === undefined) {
  console.error("usage: REPORT_FILE=<file> report-location.ts <artifact>");
  process.exit(2);
}
const report = { cwd: realpathSync(process.cwd()), gitConfig: readFileSync(".git/config", "utf8") };
writeFileSync(target, `${JSON.stringify(report)}\n`);
process.exit(readFileSync(artifact, "utf8").includes('"leve"') ? 1 : 0);
