# DONE: mg-atlas-repin-20261216-2 (the model-atlas customer test moves to export 2026.12.16-2)
Slice: slice 3 of the owner's order of 2026-12-15, held until model-atlas cut local-1 and local-2 together (PO-NEON). That pin is now published: model-atlas export 2026.12.16-2 (exports/PINS.tsv at model-atlas main 712cce7: sha256 10e8b0bafd5facdf51643e9eee84f6e57e8475d22592bddbf872028e20650f40, producing commit 31f2b7f, row marked current; 2026.12.16-1 was an intermediate pin and is skipped). This repository's customer test `model-atlas/registry-join` (customer-tests/) still pins 2026.11.03-1; the earlier re-pin branch to 2026.11.17-7 was never merged and is superseded by this slice. The publisher cleared vendoring any version in its PINS.tsv byte for byte. Tier B; interim, not protected (Master Order v2.2 Rule 2.1).

What changes:
- customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.16-2.json: the publisher's file, byte for byte. The older fixtures stay as history.
- customer-tests/model-atlas/registry-join.json: artifact version, sha256, fetch path and fixture name name 2026.12.16-2; `updated` is the slice's date.
- customer-tests/model-atlas/mutants/*.patch: each artifact mutant is regenerated against the new fixture, so that it still applies and still makes the test fail for the reason its name gives.
- customer-tests/README.md: the table's artifact cell, its run command and its pin history line name 2026.12.16-2.
- Nothing else. Field-eval cards that cite `@2026.11.03-1` are records of what was cited when they were written and are not edited.

Base: main c79bc68. Repair cycles: 1. QA attempts: 2. Review families: 2. Seats (the owner's condition of 2026-12-15): DEV a Claude Code subagent on claude-sonnet-5-5 at effort high; QA pi on deepseek/deepseek-v4.1-flash at thinking max, in a labelled Rex pane split in the PM's tab. Each identity and level is recorded from the seat's own session log. Worktree ~/worktrees/mister-clean/mg-atlas-repin; QA clones under ~/worktrees/mister-clean/qa-atlas-repin/.

`P` is the publisher's file as committed, read with `git -C ~/open_protocols/model-atlas show 712cce7:exports/model-atlas.export-2026.12.16-2.json`, and `X` is `10e8b0bafd5facdf51643e9eee84f6e57e8475d22592bddbf872028e20650f40`, written here as a literal so that no reopen reads the publisher's pin table.

Shell: every reopen and mutant runs from the root of a checkout of the frozen head as `bash --noprofile --norc -e -o pipefail -c '<command>'`, with `~/.local/share/mise/installs/bun/1.4.0/bin` first on PATH, after `pnpm install --frozen-lockfile --ignore-scripts`. `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000`.

Proofs (each re-openable before acceptance):
1. The vendored fixture is the publisher's file and the manifest pins it.
   - reopen: `shasum -a 256 customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.16-2.json` prints X; `cmp customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.16-2.json <(P)` exits 0; `jq -r '.artifact.version, .artifact.sha256, .artifact.fetch, .fixture' customer-tests/model-atlas/registry-join.json` prints `2026.12.16-2`, X, `exports/model-atlas.export-2026.12.16-2.json` and `customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.16-2.json`.
   - mutant: change one byte of the vendored fixture in a scratch copy; the first two commands differ (RED).
2. The customer test passes on the new pin.
   - reopen: `bun customer-tests/model-atlas/registry-join.ts customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.16-2.json X` exits 0 and prints `PASS registry-join`.
   - mutant: n/a here (proofs 3 and 4 hold the negatives).
3. Each artifact mutant still applies to the new fixture and still fails the test for its own reason.
   - reopen: for each patch named in registry-join.json's `mutant` list: `git apply --check` of it to a copy of the new fixture named export.json in an empty temporary directory succeeds; with it applied, `bun customer-tests/model-atlas/registry-join.ts <patched copy>` (no sha argument) exits non-zero and prints the reason its name gives (a duplicate record id; reasoning levels unstated), and the same command on the unpatched copy exits 0.
   - mutant: n/a (the patches are the mutants).
4. The repository's own test of the customer test passes with tests executed.
   - reopen: `V customer-tests/model-atlas/registry-join.test.ts` passes with every test in the file executed (none skipped).
   - mutant: point registry-join.json's `artifact.sha256` back at the 2026.11.03-1 fixture's sum; the command fails (RED).
5. Nothing else changes.
   - reopen, each exits 0: `bun run build:materials` then `pnpm exec tsc --noEmit`; `pnpm run audit:public`; `V src/closeout/inspection.test.ts -t "keeps the prospective public source tree free of private identifiers"`, 1 passed; `V src/backbone-single-implementation.test.ts src/closeout/phase-registry.test.ts`, every test passed.
   - reopen: `git diff --name-only c79bc68 <frozen head>` lists only the new fixture, customer-tests/model-atlas/registry-join.json, files under customer-tests/model-atlas/mutants/, customer-tests/README.md, this DONE list and its dispatch record.
   - mutant: n/a (regression set).
6. Hosted CI `verify` is green on the tip that holds the freeze record.
   - reopen: `gh run view -R bradheitmann/mister-clean <run id> --json headSha,jobs`: `headSha` is the pushed tip and `verify` concluded `success`. The non-required `charter` job is expected red as NOT CHECKED (charter source unreachable from the runner).
   - mutant: n/a (hosted observation).

Out of scope (recorded obligations): a CONSUMERS.tsv row in model-atlas (its PM adds it after this PM sends the merged commit sha and date); the next re-pin after model-atlas money-1; moving field-eval records onto eval-row/2; deleting the superseded branch mg/atlas-repin-20261117-7 (unmerged, so `git branch -d` refuses it; a separate owner-visible decision).
