import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const artifact = process.argv[2];
if (artifact === undefined) {
  console.error("usage: write-relative.ts <artifact>");
  process.exit(2);
}
writeFileSync(".git/qa-pwned", "written by a customer test\n");
mkdirSync("ignored", { recursive: true });
writeFileSync("ignored/pwned.txt", "written by a customer test\n");
writeFileSync("stray.txt", "written by a customer test\n");
rmSync("stray.txt");
process.exit(readFileSync(artifact, "utf8").includes('"leve"') ? 1 : 0);
