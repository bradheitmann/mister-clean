# DONE: mg-rc1r2-safe-defaults (the MCP prompts default to read-only AUDIT, and a refused action begin keeps an existing evidence directory)
Slice: PO-NEON owner directive CHARTER-RC1-R2 track 5 item 2 (2026-12-21), queued behind ruling Q6-A. Two safety defects on main f74005b. (1) src/server.ts registers two MCP prompts, `mister_clean_closeout` (line 459) and `mister_clean_orchestration_goal` (line 489), whose `mode` argument defaults to "CLOSE", the mutating mode; a client that omits `mode` is told to close the repository. (2) In src/closeout/action-lifecycle.ts, beginAction's try block (from line 958) first throws "action evidence directory already exists" when `action-evidence/<id>` exists, and its catch (lines 1156-1158) then removes `actionRoot` recursively, so the refusal deletes the directory it refused to overwrite.

What changes:
- src/server.ts: in the argsSchema of `mister_clean_closeout` and of `mister_clean_orchestration_goal`, `mode` defaults to "AUDIT". The enum, titles, descriptions and prompt texts are unchanged. Nothing else in the file changes.
- src/closeout/action-lifecycle.ts, beginAction only: when `action-evidence/<id>` already exists, the call throws naming the directory, leaves that directory and everything under it unchanged, and releases the action lock it took. When a later step of the same call fails, the call removes the evidence directory only if this call created it, and releases the lock, as today. No other function changes.
- src/server.test.ts: tests whose titles start "prompt default:": `mister_clean_closeout` called without `mode` returns text containing "in AUDIT mode" and not "in CLOSE mode"; `mister_clean_orchestration_goal` called without `mode` returns text containing "in `AUDIT` mode" and not "in `CLOSE` mode".
- src/closeout/action-lifecycle.test.ts: tests whose titles start "evidence keep:": (a) a begin whose `action-evidence/<id>` directory already exists, holding a file with known bytes, is refused with an error naming that directory; afterwards the directory exists, the file's bytes are unchanged, the directory holds exactly the entries it held before, and the action lock file is absent; (b) a begin that fails after it created its own `action-evidence/<id>` directory leaves no `action-evidence/<id>` directory and no action lock file.
- src/server.mutants/prompt-default-close.patch: a patch to src/server.ts restoring "CLOSE" as both defaults.
- src/closeout/action-lifecycle.mutants/evidence-dir-always-removed.patch: a patch to src/closeout/action-lifecycle.ts under which beginAction's failure path removes `actionRoot` whether or not this call created it.
- src/closeout/action-lifecycle.mutants/evidence-dir-never-removed.patch: a patch to src/closeout/action-lifecycle.ts under which beginAction's failure path removes no evidence directory.
- Generated outputs that the build regenerates from these sources (bin/mister-clean.js, MANIFEST.sha256, src/generated-materials.ts) when they change.
- Nothing else.

Base: main f74005b. Repair cycles: 1. QA attempts: 2. Review families: 3. Seats (the owner's condition of 2026-12-15; Owner Facts #13, #19, #25): DEV opencode on the Z.ai Coding Plan, glm-5.4 at variant high; ABLATOR Antigravity agy gemini-4-neon at effort high with useG1Credits false; QA Codex gpt-6.3-astra at xhigh through teamclaude --no-mitm. Three model families, pairwise different; QA differs from DEV in model and level. Each in a labelled block in Window 1 of the MODELS-EVALS-CLINIC Rex session; no worker runs rex or renames the session. S3 counts only confirmed defects of medium or higher (charter/owner-decisions/2026-12-21-s3-medium-or-higher.md). QA is dispatched only after hosted CI `verify` is green on the exact tip that holds the freeze record (S6).

Shell: every reopen and mutant runs from the root of a checkout of the frozen head as `bash --noprofile --norc -e -o pipefail -c '<command>'`, with `~/.local/share/mise/installs/bun/1.4.0/bin` first on PATH, after `pnpm install --frozen-lockfile --ignore-scripts`. `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000`. A source mutant is applied with `git apply` to a scratch copy of the frozen head and never committed.

Proofs (each re-openable before acceptance):
1. Both MCP prompts default to AUDIT, and an explicit mode is still honoured.
   - reopen: `V src/server.test.ts -t "prompt default:"` runs at least two tests, all passing; `V src/server.test.ts` passes with every test in the file executed (the existing CLOSE and GUARD prompt tests included).
   - mutant: apply src/server.mutants/prompt-default-close.patch; `V src/server.test.ts -t "prompt default:"` fails both tests (RED).
2. A refused begin keeps a pre-existing evidence directory byte for byte and releases its lock.
   - reopen: `V src/closeout/action-lifecycle.test.ts -t "evidence keep:"` runs at least two tests, all passing.
   - mutant: apply src/closeout/action-lifecycle.mutants/evidence-dir-always-removed.patch; `V src/closeout/action-lifecycle.test.ts -t "evidence keep:"` fails test (a) (RED).
3. A begin that fails after creating its own evidence directory still removes it and releases its lock.
   - reopen: as proof 2.
   - mutant: apply src/closeout/action-lifecycle.mutants/evidence-dir-never-removed.patch; `V src/closeout/action-lifecycle.test.ts -t "evidence keep:"` fails test (b) (RED).
4. The action lifecycle suite passes whole.
   - reopen: `V src/closeout/action-lifecycle.test.ts` passes with every test in the file executed.
   - mutant: n/a (regression set).
5. The ablation was run on the candidate and its result is recorded.
   - reopen: ~/.local/share/agent-private/mister-clean/rc1r2-safe-defaults/ablator/RECEIPT.md names the frozen head it judged, each candidate deletion it tried (one row per exact edit), the proof commands it ran after each with their exit codes, and whether each deletion was taken or declined with the failing command; the seat evidence beside it shows the agy session on gemini-4-neon with useG1Credits false.
   - mutant: n/a (recorded review).
6. Nothing else changes and the whole candidate passes the clean CI capsule.
   - reopen, each exits 0: `pnpm run ci:check`; `pnpm run audit:public`; `V src/closeout/inspection.test.ts -t "keeps the prospective public source tree free of private identifiers"`, 1 passed.
   - reopen: `git diff --name-only f74005b <frozen head>` lists only the files named under "What changes", this DONE list, its dispatch record and any freeze or reopen record.
   - mutant: n/a (regression set).
7. Hosted CI `verify` is green on the tip that holds the freeze record.
   - reopen: `gh run view -R bradheitmann/mister-clean <run id> --json headSha,jobs`: `headSha` is the pushed tip and `verify` concluded `success`. The non-required `charter` job may be red as NOT CHECKED.
   - mutant: n/a (hosted observation).

Out of scope (recorded obligations): the CLI's `prepare` falls back to CLOSE when no mode is given (src/cli.ts:280 and 292), a separate surface; the money checks (mg-atlas-money-checks); ABLATOR r2 gaps 1 to 4 of mg-atlas-repin-20261220-3; QA-CN-D5 to D7; any charter repin (32180c33 is held until CHARTER-RC1-R2 settles).
