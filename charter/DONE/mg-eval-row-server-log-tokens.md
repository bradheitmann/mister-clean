# DONE: mg-eval-row-server-log-tokens (a token count read from the server log can say so)
Slice: PO-NEON's workstream A.1, item 3: server-log token counts must never be labelled `harness_log`. llm-serve's quality-20261214 round 2 sums its output counts from the oMLX and llama.cpp server log lines. eval-row/3 has no value that says this: `tokens_source` is `route_usage`, `harness_log` or `none`. The emitter therefore wrote `harness_log`, and llm-serve has withdrawn both re-emitted /3 files as defective on that label. The value `server_log` is the source name already agreed in mister-clean.decision-evidence/1 (AGREED r3). Adding a value to /3's closed set would change what an existing /3 reader accepts. So this slice adds eval-row/4, which is /3 with `server_log` added to `tokens_source`, and R13 counts `server_log` as a measured source.

What is built:
- src/eval-row.ts declares `mister-clean.eval-row/4`: every /3 field and rule unchanged, except that `tokens_source` on a /4 row takes `route_usage`, `harness_log`, `server_log` or `none`. /1, /2 and /3 keep the set `route_usage`, `harness_log`, `none`, so `server_log` on a /1, /2 or /3 row is refused under R5. /4 is declared as /3 plus its change, never as a hand-written copy.
- Every rule that applies to /3 applies to /4: R8, R11b, R11c, R12a, R12b and R13. The not_started tally and the report's `versions` count both cover "4".
- R13: on a /4 row whose `tokens_source` is `server_log`, `tokens.output` is an integer, never null. A not_started row is exempt, as for the other measured sources.
- assets/eval-row.schema.json is regenerated. The command line and the MCP tool accept /4 through the same declaration.
- New code carries no comments.

Base: main 131391b. Repair cycles: 1. QA attempts: 2. Review families: 2. Seats (the owner's condition of 2026-12-15): DEV is a Claude Code subagent on claude-sonnet-5-5 at effort high; QA is pi on deepseek/deepseek-v4.1-flash at thinking max. Each seat's identity is recorded from its own session log with `charter seat-evidence`. A second QA rejection goes to the owner under S5.

Shell: every reopen and mutant below runs from the root of a checkout of the frozen head as `bash --noprofile --norc -e -o pipefail -c '<command>'`, with `~/.local/share/mise/installs/bun/1.4.0/bin` first on PATH. Run `pnpm install --frozen-lockfile --ignore-scripts`, `bun run build:materials` and `bun run build:raw` first; build:raw writes dist/, which sync:cli:check and manifest:package:check need. This is QA-EX-D1 of the previous slice. `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000`.

Proofs (each re-openable before acceptance):
1. /4 accepts `server_log`, and the older versions refuse it.
   - reopen: `V src/eval-row.test.ts` passes. It has:
     - a valid /4 fixture file `valid-4.jsonl` with its sidecar. It holds at least a `server_log` row with a non-zero output count, a `server_log` row with output 0, a `not_started` row, and a rejected row with exit code 124. It has no problem.
     - tests that a `server_log` value on a /1, a /2 and a /3 row is refused with `R5_not_in_set` at `$.tokens_source`;
     - a test that a /4 result row with `server_log` and `tokens.output` null is refused with `R13_measured_output_tokens_null`;
     - a test that a /4 accepted row with exit code 1 is refused with `R11_nonzero_exit_accepted`, so the /3 rules carry over;
     - the existing valid /1, /2 and /3 fixtures, which still pass.
   - mutant: src/eval-row.mutants/R13-server-log.patch removes `server_log` from R13's measured sources. With it applied, `V src/eval-row.test.ts` fails and names the R13 server_log test (RED).
   - mutant: src/eval-row.mutants/R5-server-log-v3.patch lets /3 accept `server_log`. With it applied, the command fails and names the /3 refusal test (RED).
2. Every earlier rule still holds.
   - reopen: all existing mutants in src/eval-row.mutants/ still apply to the frozen head, and each still turns `V src/eval-row.test.ts` RED. A patch whose context moved may be regenerated as the same one-rule mutation; the report names it.
   - mutant: n/a (regression set).
3. The command line and the MCP tool handle /4.
   - reopen: `V src/cli.test.ts -t "validate eval-rows"` passes with at least 11 tests executed, one of which validates the /4 fixture with exit 0. `V src/server.test.ts -t "validate eval rows"` passes with at least 5 tests executed, one of which gives the tool the /4 fixture and asserts that its output equals `validateEvalRowFile` on the same bytes.
   - mutant: make the command treat a `mister-clean.eval-row/4` schema id as unknown; the cli command fails (RED).
4. The JSON Schema covers /4, and only /4 lists `server_log`.
   - reopen: `bun scripts/generate_eval_row_schema.ts --check` exits 0. `V src/eval-row.test.ts -t "schema agreement"` passes for /1 to /4, including that `tokens_source`'s enum holds `server_log` in the /4 branch only.
   - mutant: add `server_log` to the /3 branch's `tokens_source` enum in assets/eval-row.schema.json by hand; both commands fail (RED).
5. Nothing else changes, and the release surface is regenerated.
   - reopen, each exits 0: `pnpm exec tsc --noEmit`; `bun run sync:cli:check`; `bun run manifest:package:check`; `V src/closeout/inspection.test.ts -t "keeps the prospective public source tree free of private identifiers"`, 1 passed; `V src/skill-contract.test.ts src/server.test.ts src/cli.test.ts src/worker.test.ts src/materials.test.ts`, every test passed; `node ~/.local/share/agent-private/mister-clean/installed-7.5.1-clean/bin/mister-clean.js audit planning . --json` prints status pass.
   - reopen: `git diff --name-only 131391b <frozen head>` lists only: src/eval-row.ts, src/eval-row.test.ts, files under src/eval-row.fixtures/ and src/eval-row.mutants/, src/cli.ts, src/cli.test.ts, src/server.ts, src/server.test.ts, scripts/generate_eval_row_schema.ts, assets/eval-row.schema.json, bin/mister-clean.js, MANIFEST.sha256, this DONE list and its dispatch record. `grep -n -E '^\s*(//|/\*|\*)' src/eval-row.ts scripts/generate_eval_row_schema.ts || echo none` prints `none`.
   - mutant: n/a (regression set).
6. Hosted CI `verify` is green on the tip that holds the freeze record.
   - reopen: `gh run view -R bradheitmann/mister-clean <run id> --json headSha,jobs`. `headSha` is the pushed tip, and the job named `verify` has conclusion `success`.
   - mutant: n/a (hosted observation).

Out of scope (recorded obligations): llm-serve's re-emission of round 2 as /4 with `server_log`, which this PM validates after the merge and reports; the decision-evidence/1 landing slice; any change to /1, /2 or /3.
