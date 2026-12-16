# DONE: mg-eval-row-execution-status (a run that did not finish cleanly is never accepted)
Slice: PO-NEON's ruling of 2026-12-16 on workstream A.1 (relayed in the owner's session; the owner said on 2026-12-16 to follow his PO agent's direct instructions): a row whose agent exited with a nonzero code, or whose run hit a limit (a timeout), is never `gate_outcome: "accepted"`, and execution status, artifact validity and the decision stay separate. eval-row/2 cannot say how the agent exited: a timeout shows only as `exhaustion`, and an exit code of 1 leaves no trace. In llm-serve's quality-20261214 round 2, eight rows that exited 1 or 124 but passed every hidden test were written as accepted, and this PM's slice-2 reading let them through. This slice adds eval-row/3, which records the exit code and the artifact check apart from the decision, and makes the validator refuse an accepted row that did not finish cleanly, on every version.

What is built:
- src/eval-row.ts declares `mister-clean.eval-row/3`: every /2 field unchanged, plus two required keys:
  - `execution`: object {`exit_code`: integer or null}. null only when the agent never ran (a `not_started` row) or its exit code was not captured.
  - `artifact`: object {`checks_passed`: integer ≥ 0, `checks_total`: integer ≥ 0} or null. null when no artifact check ran.
- /1 and /2 rows stay valid under their own declarations apart from rule R11a below. assets/eval-row.schema.json is regenerated to cover /3. The command line and the MCP tool accept /3 through the same declaration.
- New code carries no comments.

New rules, each with a refusal code, a negative control and a mutant patch:
- R11a, all versions: a row with `exhaustion.exhausted` true has a `gate_outcome` other than `accepted`. Code `R11_exhausted_accepted`.
- R11b, /3: a row whose `execution.exit_code` is a nonzero integer has a `gate_outcome` other than `accepted`. Code `R11_nonzero_exit_accepted`.
- R11c, /3: an accepted row has `execution.exit_code` exactly 0. Code `R11_accepted_without_clean_exit`.
- R12a, /3: `artifact.checks_passed` ≤ `artifact.checks_total`. Code `R12_artifact_counts`.
- R12b, /3: a `not_started` row has `execution.exit_code` null and `artifact` null. Code `R12_not_started_execution`.
- R13, /3: when `tokens_source` is `route_usage` or `harness_log` and the row is not `not_started`, `tokens.output` is an integer, never null (a measured count of zero is written as 0). Code `R13_measured_output_tokens_null`.

Base: main 2e95954. Repair cycles: 1. QA attempts: 2. Review families: 2. Seats (the owner's condition of 2026-12-15): DEV is a Claude Code subagent on claude-sonnet-5-5 at effort high; QA is pi on deepseek/deepseek-v4.1-flash at thinking max. Each seat's identity is recorded from its own session log with `charter seat-evidence`. A second QA rejection goes to the owner under S5.

Shell: every reopen and mutant below runs from the root of a checkout of the frozen head as `bash --noprofile --norc -e -o pipefail -c '<command>'`, with `~/.local/share/mise/installs/bun/1.4.0/bin` first on PATH, after `pnpm install --frozen-lockfile --ignore-scripts` and `bun run build:materials`. `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000`.

Proofs (each re-openable before acceptance):
1. Every new rule refuses its negative control, and the valid fixtures of all three versions pass.
   - reopen: `V src/eval-row.test.ts` passes. For each of R11a, R11b, R11c, R12a, R12b and R13 it has at least one test that feeds a row breaking only that rule and asserts that rule's code at the right line and path; R11a has a negative control on /1, /2 and /3. A valid /3 fixture file with its sidecar has no problem, and holds at least: an accepted row with exit code 0, a rejected row with exit code 1 whose artifact checks all passed, a rejected row with exit code 124 and `exhaustion.kind` `time`, a `not_started` row, and a row with `tokens_source` `route_usage` and `tokens.output` 0.
   - mutant: for each of the files src/eval-row.mutants/R11a.patch, R11b.patch, R11c.patch, R12a.patch, R12b.patch and R13.patch: `git apply <patch>`, then `V src/eval-row.test.ts` fails and names that rule's test (RED); `git apply -R <patch>` restores.
2. The rules from the first slice still hold.
   - reopen: the mutants src/eval-row.mutants/R1.patch to R10.patch still apply to the frozen head and each still turns `V src/eval-row.test.ts` RED; the R1 to R10 tests still pass.
   - mutant: n/a (regression set).
3. The command line and the MCP tool handle /3.
   - reopen: `V src/cli.test.ts -t "validate eval-rows"` passes with at least 8 tests executed (counted from the summary line), one of which runs the command on a /3 file whose only problem is an accepted row with exit code 1 and asserts exit 1 and the code `R11_nonzero_exit_accepted` in the output; `V src/server.test.ts -t "validate eval rows"` passes with at least 3 tests executed, one of which gives the tool a valid /3 file and asserts that its output equals `validateEvalRowFile` on the same bytes.
   - mutant: make the command treat a `mister-clean.eval-row/3` schema id as unknown; the cli command fails (RED).
4. The JSON Schema covers /3 and agrees with the declaration.
   - reopen: `bun scripts/generate_eval_row_schema.ts --check` exits 0, and `V src/eval-row.test.ts -t "schema agreement"` passes for /1, /2 and /3 (required keys, nullable keys, enum sets, `additionalProperties` false at every object level, including `execution` and `artifact`).
   - mutant: delete `execution` from the /3 branch of assets/eval-row.schema.json by hand; both commands fail (RED).
5. The real round-2 file shows the defect the ruling names.
   - reopen: the built command line on ~/local-llm/evals/quality-20261214/eval-rows-quality-20261214-round2-part1b.jsonl (read only, never edited) exits 1, and every problem it reports has the code `R11_exhausted_accepted`; the count of those problems equals `jq -c 'select(.exhaustion.exhausted and .gate_outcome=="accepted")' <file> | wc -l`, which is 4 at the time of writing (the fifth timeout, l01, is in the separate rescore file; the three exit-1 rows cannot be seen in /2 at all, which is why /3 exists).
   - mutant: n/a (an observation on another repository's file; proof 1's R11a mutant covers the rule).
6. Nothing else changes, and the release surface is regenerated, not hand-edited.
   - reopen, each exits 0: `pnpm exec tsc --noEmit`; `bun run sync:cli:check`; `bun run manifest:package:check`; `bun run build:materials`; `V src/closeout/inspection.test.ts -t "keeps the prospective public source tree free of private identifiers"`, 1 passed; `V src/skill-contract.test.ts src/server.test.ts src/cli.test.ts src/worker.test.ts src/materials.test.ts`, every test passed; `node ~/.local/share/agent-private/mister-clean/installed-7.5.1-clean/bin/mister-clean.js audit planning . --json` prints status pass.
   - reopen: `git diff --name-only 2e95954 <frozen head>` lists only: src/eval-row.ts, src/eval-row.test.ts, files under src/eval-row.fixtures/ and src/eval-row.mutants/, src/cli.ts, src/cli.test.ts, src/server.ts, src/server.test.ts, scripts/generate_eval_row_schema.ts, assets/eval-row.schema.json, bin/mister-clean.js, MANIFEST.sha256, this DONE list and its dispatch record. `grep -n -E '^\s*(//|/\*|\*)' src/eval-row.ts scripts/generate_eval_row_schema.ts || echo none` prints `none`.
   - mutant: n/a (regression set).
7. Hosted CI `verify` is green on the tip that holds the freeze record.
   - reopen: `gh run view -R bradheitmann/mister-clean <run id> --json headSha,jobs`; `headSha` is the pushed tip and the job named `verify` has conclusion `success`. The non-required `charter` job is expected red as NOT CHECKED, the known baseline.
   - mutant: n/a (hosted observation).

Out of scope (recorded obligations): the adjudication of the eight rows itself, which goes to llm-serve as a ruling per row in the replies file (llm-serve owns its emitter and re-emits; this repository edits no file of theirs); llm-serve's move to eval-row/3; the companion System 1 decision-evidence contract (workstream A.3, its own slice); any change to the meaning of a /2 field.
