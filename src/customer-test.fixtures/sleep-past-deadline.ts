import { writeFileSync } from "node:fs";

const pidFile = process.env.PID_FILE;
if (pidFile === undefined) {
  console.error("PID_FILE is required");
  process.exit(2);
}
writeFileSync(pidFile, String(process.pid));
setTimeout(() => process.exit(0), 60_000);
