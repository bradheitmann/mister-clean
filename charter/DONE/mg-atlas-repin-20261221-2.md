# DONE: mg-atlas-repin-20261221-2 (the model-atlas customer test moves to export 2026.12.21-2, schema model-atlas.export/2)
Slice: MODEL-ATLAS landed reverify-2 at model-atlas main 3ae8b71 and sent its current pin: export 2026.12.21-2, schema `model-atlas.export/2`, sha256 e6927eb2b3d70cbc4d6c562033611927965a6e10f80ee6ececd772957248e8bd, file exports/model-atlas.export-2026.12.21-2.json. The schema is the same as the current pin 2026.12.20-3; a route's `is_free` derived from its price now carries kind assumed. PO-NEON authorized this slice under the owner's overnight autopilot order on 2026-12-21. It is a re-pin. The drift canary takes its atlas file as an argument and pins no edition, so it is not touched. The money checks stay in the linked slice mg-atlas-money-checks. This slice also pays ABLATOR r2 gaps 1 and 3 of mg-atlas-repin-20261220-3 (STATE UPDATED 10), which are owed to the next slice touching these files: nothing checks registry-join.json's `updated`, or the README's table cell, run command and pin history line.

What changes:
- customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.21-2.json: the publisher's file, byte for byte. Older fixtures stay as history.
- customer-tests/model-atlas/registry-join.json: artifact.version, artifact.sha256, artifact.fetch, fixture and updated (2026-12-21) only. artifact.name stays `model-atlas.export/2` and the mutant list is unchanged.
- customer-tests/model-atlas/mutants/*.patch: regenerated against the new fixture only if `git apply --check` of a patch fails on it. Each patch must still fail the test for its own reason.
- customer-tests/README.md: the table's artifact cell and its run command name 2026.12.21-2. The pin history line gains `→ 2026.12.21-2 (2026-12-21, current in the publisher's PINS.tsv; ...)`, and the 2026.12.20-3 entry no longer says it is current.
- customer-tests/model-atlas/registry-join.test.ts: one new test titled `pin record: the README names the manifest's pin, run command and date`. It reads registry-join.json and customer-tests/README.md and passes only when all three hold: the `model-atlas/registry-join` table row's artifact cell is `` `<artifact.name>` <artifact.version> ``; the `Run one:` command names the manifest's `fixture` path; the last pin history entry is `<artifact.version> (<updated>`. Each failure names the expected and the found text.
- Generated outputs that the build regenerates from these sources (bin/mister-clean.js, MANIFEST.sha256), when they change.
- Nothing else.

Base: main 92abc06 (Charter pinned to e93d71af88f39659f23b10916b86f8d32945e357). Repair cycles: 1. QA attempts: 2. Review families: 3. The seats follow the owner's condition of 2026-12-15 and Owner Facts #13, #19 and #25:
- DEV: opencode on the Z.ai Coding Plan, glm-5.4 at variant high.
- ABLATOR: Antigravity agy, gemini-4-neon at effort high, with `--settings '{"useG1Credits":false}'`. The ablator works blind.
- QA: Codex gpt-6.3-astra at xhigh through teamclaude --no-mitm.

That is three model families, pairwise different, and QA differs from DEV in model and level. Each seat runs in a labelled block in Window 1 of the MODELS-EVALS-CLINIC Rex session, which no seat renames. Each seat's identity and level are read from its own session log. Worktree: ~/open_protocols/mister-clean-reference/worktrees/atlas-repin-20261221-2. Stop rule S3 counts only confirmed defects of medium or higher (charter/owner-decisions/2026-12-21-s3-medium-or-higher.md).

Notation:
- `P` is the publisher's file as committed, read with `git -C ~/open_protocols/model-atlas show 3ae8b71:exports/model-atlas.export-2026.12.21-2.json`.
- `X` is `e6927eb2b3d70cbc4d6c562033611927965a6e10f80ee6ececd772957248e8bd`, written here as a literal so that no reopen reads the publisher's pin table.
- `X0` is `d4a7f9881dac9266490b2fa8f8b859adf87c4d85310fa72d936404d46c58fbcd`, the sum of 2026.12.20-3.
- `FX` is customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.21-2.json.

Shell:
- Every reopen and mutant runs from the root of a checkout of the frozen head as `nice -n 15 bash --noprofile --norc -e -o pipefail -c '<command>'`. `~/.local/share/mise/installs/bun/1.4.0/bin` comes first on PATH, and `pnpm install --frozen-lockfile --ignore-scripts` runs first.
- `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000`.
- A mutant is an edit made in a scratch copy of the frozen head and never committed.

Proofs (each re-openable before acceptance):
1. The vendored fixture is the publisher's file and the manifest pins it.
   - reopen: `shasum -a 256 FX` prints X. `cmp FX <(P)` exits 0. `jq -r '.artifact.name, .artifact.version, .artifact.sha256, .artifact.fetch, .fixture, .updated' customer-tests/model-atlas/registry-join.json` prints `model-atlas.export/2`, `2026.12.21-2`, X, `exports/model-atlas.export-2026.12.21-2.json`, FX and `2026-12-21`.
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
4. The README and the manifest name the same pin, and the repository's tests pass.
   - reopen: `V customer-tests/model-atlas/registry-join.test.ts` and `V src/customer-test.test.ts` pass, with every test in each file executed. `V customer-tests/model-atlas/registry-join.test.ts -t "pin record:"` runs exactly one test, and it passes.
   - mutants, each separately, each RED: `V customer-tests/model-atlas/registry-join.test.ts -t "pin record:"` fails, naming the expected and found text, after each of these edits:
     - (a) set the README table's artifact cell back to 2026.12.20-3;
     - (b) set registry-join.json's `updated` to `2026-12-20`;
     - (c) set the README run command's fixture path back to the 2026.12.20-3 fixture.
5. The ablation was run on the candidate and its result is recorded.
   - reopen: ~/.local/share/agent-private/mister-clean/atlas-repin-20261221-2/ablator/RECEIPT.md names the frozen head it judged, each candidate deletion it tried, and, for each deletion, the exact commands that ran after it with the counts each printed. Its header row count equals its table's row count. The seat evidence beside it shows the agy session on gemini-4-neon.
   - mutant: n/a (recorded review).
6. Nothing else changes, and the whole candidate passes the clean CI capsule.
   - reopen, each exits 0: `pnpm run ci:check`; `pnpm run audit:public`; `V src/closeout/inspection.test.ts -t "keeps the prospective public source tree free of private identifiers"`, with 1 passed.
   - reopen: `git diff --name-only 92abc06 <frozen head>` lists only the files named under "What changes", this DONE list, its dispatch record, and any freeze or reopen record.
   - mutant: n/a (regression set).
7. Hosted CI `verify` is green on the tip that holds the freeze record.
   - reopen: `gh run view -R bradheitmann/mister-clean <run id> --json headSha,jobs` shows `headSha` equal to the pushed tip and `verify` concluded `success`. The non-required `charter` job may be red as NOT CHECKED.
   - mutant: n/a (hosted observation).
   - QA is dispatched only after this holds.

Out of scope (recorded obligations):
- The model-atlas CONSUMERS.tsv row. MODEL-ATLAS's PM adds it after this PM sends the merged commit and date.
- mg-atlas-money-checks: QA-AR-D1, QA-AR-D2, QA-AR-D5 and the ABLATOR money gaps.
- ABLATOR r2 gaps 2 and 4 of mg-atlas-repin-20261220-3.
- The full-tree `charter safety` findings recorded as NEEDS_OWNER in STATE UPDATED 13.

Amendment 1 (2026-12-21, repair cycle 1 of 1, after QA attempt 1 rejected bd98340). It is written before any repair code. This amendment holds wherever it differs from the text above, and no proof is added or removed.

QA attempt 1 confirmed three medium defects and one low defect in one place: the `pin record:` test reads the README by loose text matching, so a README that a reader sees differently still passes.
- QA-AT-D1: an old `Run one:` command passes when the new fixture path appears only in the prose after it.
- QA-AT-D2: the last non-empty cell, rather than the Artifact column, is compared; an extra delimiter or a further column hides a blank or stale Artifact cell.
- QA-AT-D3: only the first physical line of the pin history paragraph is read, so a later entry after a soft wrap is missed.
- QA-AT-D4 (low): a mistyped fixture argument is reported as `found <none>`.

S3 does not apply: these come from one reviewer, and the ABLATOR's G1 to G5 are low test gaps. The repair fixes the class, not the cases: the test reads the README's structure as a reader sees it.

What changes, for customer-tests/model-atlas/registry-join.test.ts only. Nothing else changes.
- The README is read by one function in that file, with these rules:
  - The table is the one whose header row has a cell `Artifact`. Cells are split on `|` at the row's edges and between cells. The `model-atlas/registry-join` row must have as many cells as the header row, and the compared cell is the one under `Artifact`.
  - The `Run one:` value is the first inline code span after `Run one: `. It must equal exactly `bun customer-tests/model-atlas/registry-join.ts <fixture> <sha256>`, where `<fixture>` is the manifest's `fixture` and `<sha256>` is literal text.
  - The pin history is the paragraph that starts `Pin history: `, up to the next blank line, with each line break inside it read as one space. Its last ` → ` entry must start `<artifact.version> (<updated>`.
- Each problem names the expected text and the text actually found. `found <none>` appears only when the element is missing.
- New tests, each titled `pin record: ...`, build a README in memory from the real README and assert that the named problem is reported:
  - D1: an old run command with the new fixture path in the prose after it;
  - D2: an extra delimiter that empties the Artifact cell;
  - D2: a further column carrying the new version while the Artifact cell holds the old one;
  - D3: a further pin history entry after a soft wrap;
  - D4: a mistyped fixture argument, reported with the text found.
- The existing test `pin record: the README names the manifest's pin, run command and date` keeps its title and still reads the real README.

Proof 4 instead reads:
- reopen: `V customer-tests/model-atlas/registry-join.test.ts` and `V src/customer-test.test.ts` pass with every test in each file executed. `V customer-tests/model-atlas/registry-join.test.ts -t "pin record:"` runs at least six tests, all passing.
- mutants: (a), (b) and (c) above are unchanged, each RED, on the real README.
- QA attempt 1's inputs: each of qa1/proof4.log's run-prose, table-empty, table-next and history-wrapped READMEs, written over customer-tests/README.md in a scratch copy, makes `V customer-tests/model-atlas/registry-join.test.ts -t "pin record: the README names"` fail (RED).

The ABLATOR's G1 to G5 (the `current` marker on old and new entries, artifact.name and version coverage by the mutants, and `artifact.fetch` checked only by proof 1) are recorded as low obligations on the next slice touching these files, mg-atlas-repin-20261221-3.

QA attempt 2 is dispatched only after hosted CI `verify` is green on the exact tip that holds the new freeze record.
