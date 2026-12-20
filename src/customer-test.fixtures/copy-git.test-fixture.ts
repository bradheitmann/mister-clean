import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, rmSync } from "node:fs";

const artifact = process.argv[2];
const target = process.env.GIT_COPY;
if (artifact === undefined || target === undefined) {
  console.error("usage: GIT_COPY=<directory> copy-git.test-fixture.ts <artifact>");
  process.exit(2);
}
const gitDirectory = execFileSync("git", ["rev-parse", "--git-dir"], { cwd: process.cwd(), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
rmSync(target, { recursive: true, force: true });
cpSync(gitDirectory, target, { recursive: true, dereference: false });
process.exit(readFileSync(artifact, "utf8").includes('"leve"') ? 1 : 0);
