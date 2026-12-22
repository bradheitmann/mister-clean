# DONE: mg-atlas-repin-20261221-4 (the model-atlas customer test moves to export 2026.12.21-4, schema model-atlas.export/2; re-pin only)
Slice: the owner's ruling B.5, option a (charter/owner-decisions/2026-12-22-atlas-repin-option-a.md). MODEL-ATLAS landed pin 2026.12.21-4 at model-atlas main 6d7f4ed: schema `model-atlas.export/2`, sha256 d46184ab5d580ce348e0cc176924aea7638eff42c0be931e3a2517b373a6e33c, file exports/model-atlas.export-2026.12.21-4.json. The schema is the same as the current pin 2026.12.20-3. This slice replaces the closed mg-atlas-repin-20261221-2 (PR #120), whose two QA attempts rejected only its README-reading test, never the re-pin. It is a re-pin only: no test reads the README. The drift canary takes its atlas file as an argument and pins no edition, so it is not touched. The money checks stay in mg-atlas-money-checks.

What changes:
- customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.21-4.json: the publisher's file, byte for byte. Older fixtures stay as history.
- customer-tests/model-atlas/registry-join.json: artifact.version, artifact.sha256, artifact.fetch, fixture and updated (2026-12-21) only. artifact.name stays `model-atlas.export/2` and the mutant list is unchanged.
- customer-tests/model-atlas/mutants/*.patch: regenerated against the new fixture only if `git apply --check` of a patch fails on it. Each patch must still fail the test for its own reason.
- customer-tests/README.md, by hand: the `model-atlas/registry-join` table row's artifact cell and the `Run one:` command name 2026.12.21-4 and its fixture path. The pin history line gains `→ 2026.12.21-4 (2026-12-21, current in the publisher's PINS.tsv; same schema; the earlier 2026-12-21 pins were intermediate and are skipped)`, and the 2026.12.20-3 entry no longer says it is current.
- Generated outputs that the build regenerates from these sources (bin/mister-clean.js, MANIFEST.sha256), when they change.
- Nothing else.

Base: main cfb0fc3 (Charter pinned to e93d71af88f39659f23b10916b86f8d32945e357). Repair cycles: 1. QA attempts: 2. Review families: 3. The seats follow the owner's condition of 2026-12-15, Owner Facts #13, #19 and #25, and PO-NEON's quota guardrail (no new Z.ai lanes before 2026-12-23 02:37):
- DEV: Claude Code through teamclaude --no-mitm, model alias opus at effort high. The exact model is read from the session log.
- ABLATOR: Antigravity agy, gemini-4-neon at effort high, with `--settings '{"useG1Credits":false}'`. The ablator works blind.
- QA: Codex gpt-6.3-astra at xhigh through teamclaude --no-mitm. QA also writes the charter.style-verdict/1 that acceptance requires.

That is three model families, pairwise different, and QA differs from DEV in model and level. Each seat runs in a labelled block in Window 1 of the MODELS-EVALS-CLINIC Rex session, which no seat renames. Each seat's identity and level are read from its own session log. Worktree: ~/open_protocols/mister-clean-reference/worktrees/atlas-repin-20261221-4. Stop rule S3 counts only confirmed defects of medium or higher (charter/owner-decisions/2026-12-21-s3-medium-or-higher.md).

Notation:
- `P` is the publisher's file as committed, read with `git -C ~/open_protocols/model-atlas show 6d7f4ed:exports/model-atlas.export-2026.12.21-4.json`.
- `X` is `d46184ab5d580ce348e0cc176924aea7638eff42c0be931e3a2517b373a6e33c`, written here as a literal so that no reopen reads the publisher's pin table.
- `X0` is `d4a7f9881dac9266490b2fa8f8b859adf87c4d85310fa72d936404d46c58fbcd`, the sum of 2026.12.20-3.
- `FX` is customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.21-4.json.

Shell:
- Every reopen and mutant runs from the root of a checkout of the frozen head as `nice -n 15 bash --noprofile --norc -e -o pipefail -c '<command>'`. `~/.local/share/mise/installs/bun/1.4.0/bin` comes first on PATH, and `pnpm install --frozen-lockfile --ignore-scripts` runs first.
- `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000`.
- A mutant is an edit made in a scratch copy of the frozen head and never committed.

Proofs (each re-openable before acceptance):
1. The vendored fixture is the publisher's file and the manifest pins it.
   - reopen: `shasum -a 256 FX` prints X. `cmp FX <(P)` exits 0. `jq -r '.artifact.name, .artifact.version, .artifact.sha256, .artifact.fetch, .fixture, .updated' customer-tests/model-atlas/registry-join.json` prints `model-atlas.export/2`, `2026.12.21-4`, X, `exports/model-atlas.export-2026.12.21-4.json`, FX and `2026-12-21`.
   - mutant: change one byte of FX in a scratch copy. The first two commands then differ (RED).
2. The customer test passes on the new pin and refuses the old sum.
   - reopen: `bun customer-tests/model-atlas/registry-join.ts FX X` exits 0 and prints `PASS registry-join`. `bun customer-tests/model-atlas/registry-join.ts FX X0` exits non-zero, and its output contains `pinned sha256 mismatch`.
   - mutant: point registry-join.json's artifact.sha256 at X0. `V customer-tests/model-atlas/registry-join.test.ts` fails (RED).
3. Each artifact mutant applies to the new fixture and fails for its own reason.
   - reopen: run this for each patch in registry-join.json's `mutant` list:
     - Copy FX to a file named export.json in an empty temporary directory. `git apply --check` of the patch to it succeeds.
     - With the patch applied, `bun customer-tests/model-atlas/registry-join.ts <patched copy>` (no sha argument) exits non-zero, and its output names the patch's reason: a duplicate record id, or reasoning levels unstated.
     - The same command on the unpatched copy exits 0.
   - mutant: n/a (the patches are the mutants).
4. The repository's customer tests pass on the new pin.
   - reopen: `V customer-tests/model-atlas/registry-join.test.ts` and `V src/customer-test.test.ts` pass, with every test in each file executed.
   - reopen: the README's table row, `Run one:` command and last pin history entry name 2026.12.21-4, checked by reading the file (no test reads it in this slice).
   - mutant: n/a (regression set; proof 2's mutant covers the pin).
5. The ablation was run on the candidate and its result is recorded.
   - reopen: ~/.local/share/agent-private/mister-clean/atlas-repin-20261221-4/ablator/RECEIPT.md names the frozen head, and has one row per exact edit with only the commands that ran on that edit, each with its exit code and count. Its header row count equals its table's row count. The seat evidence beside it counts the agy session's gemini-4-neon records on raw bytes.
   - mutant: n/a (recorded review).
6. Nothing else changes, and the whole candidate passes the clean CI capsule.
   - reopen, each exits 0: `pnpm run ci:check`; `pnpm run audit:public`; `V src/closeout/inspection.test.ts -t "keeps the prospective public source tree free of private identifiers"`, with 1 passed.
   - reopen: `git diff --name-only cfb0fc3 <frozen head>` lists only the files named under "What changes", this DONE list, its dispatch record, and any freeze or reopen record.
   - mutant: n/a (regression set).
7. Hosted CI `verify` is green on the tip that holds the freeze record.
   - reopen: `gh run view -R bradheitmann/mister-clean <run id> --json headSha,jobs` shows `headSha` equal to the pushed tip and `verify` concluded `success`. The non-required `charter` job may be red as NOT CHECKED.
   - mutant: n/a (hosted observation).
   - QA is dispatched only after this holds.

Out of scope (recorded obligations): the derive-don't-parse README pin-lines slice, carrying QA-AT-D1 to D10 of mg-atlas-repin-20261221-2 as regression inputs and its ABLATOR r2 gaps G1 to G16; mg-atlas-money-checks.

Amendment 1 (2026-12-22, before any DEV work; seat change only, no proof change). The DEV seat is Factory Droid, kimi-k3.1-pro at reasoning high, through PO-NEON's contract settings file, instead of Claude Code. Claude Code could not be seated without its permission checks, which this session's auto mode refuses to switch off. Moonshot (DEV), Google (ABLATOR) and OpenAI (QA) are still three families, pairwise different, and QA still differs from DEV in model and level.

Amendment 2 (2026-12-22, before the freeze; scope of proof 6 only). charter/STATE.md may also differ, in its generated part only (between the two `charter: generated` markers). `charter check --strict` refuses a charter commit whose generated part is stale, so every dispatch and freeze commit refreshes it. The scope list above omitted it by the PM's mistake.
