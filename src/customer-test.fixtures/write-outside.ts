import { writeFileSync } from "node:fs";
import { join } from "node:path";

writeFileSync(join(process.cwd(), "stray.txt"), "written by a customer test\n");
process.exit(0);
