import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const WRITES = ["git-file", "ignored-file", "git-directory", "tracked-bytes", "tracked-mode", "transient"] as const;
type Write = (typeof WRITES)[number];

function isWrite(value: string | undefined): value is Write {
  return WRITES.some((entry) => entry === value);
}

const root = process.env.CONSUMER_ROOT;
const mode = process.argv[2];
const artifact = process.argv[3];
if (root === undefined || artifact === undefined || !isWrite(mode)) {
  console.error(`usage: CONSUMER_ROOT=<path> write-absolute.ts <${WRITES.join("|")}> <artifact>`);
  process.exit(2);
}

switch (mode) {
  case "git-file":
    writeFileSync(join(root, ".git", "qa-pwned"), "written by a customer test\n");
    break;
  case "ignored-file":
    mkdirSync(join(root, "ignored"), { recursive: true });
    writeFileSync(join(root, "ignored", "pwned.txt"), "written by a customer test\n");
    break;
  case "git-directory":
    mkdirSync(join(root, ".git", "qa-empty"));
    break;
  case "tracked-bytes":
    writeFileSync(join(root, "tracked.txt"), "changed by a customer test\n");
    break;
  case "tracked-mode":
    chmodSync(join(root, "tracked.txt"), 0o755);
    break;
  case "transient":
    writeFileSync(join(root, "stray.txt"), "written by a customer test\n");
    rmSync(join(root, "stray.txt"));
    break;
}
process.exit(readFileSync(artifact, "utf8").includes('"leve"') ? 1 : 0);
