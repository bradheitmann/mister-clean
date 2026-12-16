# DONE: mg-atlas-repin-20261117-7 (the model-atlas customer test moves to export 2026.11.17-7)
Slice: this repository's customer test `model-atlas/registry-join` (customer-tests/) pins model-atlas export 2026.11.03-1. The publisher's current pin is 2026.11.17-7 (model-atlas exports/PINS.tsv: sha256 80b930ee2dc724cad613193ece7654a395da7802fc08cbfb267409460461efd5, row marked current). Slice 3 of the owner's order of 2026-12-15 moves the test to it. The publisher cleared vendoring any version in its PINS.tsv byte for byte.

What changes:
- customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.17-7.json: the publisher's file, byte for byte. The older fixtures stay as history.
- customer-tests/model-atlas/registry-join.json: artifact version, sha256, fetch path and fixture name name 2026.11.17-7; `updated` is the slice's date.
- customer-tests/model-atlas/mutants/*.patch: each artifact mutant is regenerated against the new fixture, so that it still applies and still makes the test fail for the reason its name gives.
- customer-tests/README.md: its run command names the new fixture, and its pin history line gains 2026.11.17-7.
- Nothing else. Field-eval cards that cite `@2026.11.03-1` are records of what was cited when they were written and are not edited.

Base: main 16926f2. Repair cycles: 1. QA attempts: 2. Review families: 2. Seats (the owner's condition of 2026-12-15): DEV a Claude Code subagent on claude-sonnet-5-5 at effort high; QA pi on deepseek/deepseek-v4.1-flash at thinking max. Each identity and level is recorded from the seat's own session log.

`P` is the publisher's file `~/open_protocols/model-atlas/exports/model-atlas.export-2026.11.17-7.json`, and `X` is `80b930ee2dc724cad613193ece7654a395da7802fc08cbfb267409460461efd5`, written here as a literal so that no reopen reads the publisher's pin table.

Shell: every reopen and mutant runs from the root of a checkout of the frozen head as `bash --noprofile --norc -e -o pipefail -c '<command>'`, with `~/.local/share/mise/installs/bun/1.4.0/bin` first on PATH, after `pnpm install --frozen-lockfile --ignore-scripts`. `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000`.

Proofs (each re-openable before acceptance):
1. The vendored fixture is the publisher's file and the manifest pins it.
   - reopen: `shasum -a 256 customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.17-7.json` prints X; `cmp customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.17-7.json P` exits 0; `jq -r '.artifact.version, .artifact.sha256, .fixture' customer-tests/model-atlas/registry-join.json` prints `2026.11.17-7`, X, and `customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.17-7.json`.
   - mutant: change one byte of the vendored fixture in a scratch copy; the first two commands differ (RED).
2. The customer test passes on the new pin.
   - reopen: `bun customer-tests/model-atlas/registry-join.ts customer-tests/model-atlas/fixtures/model-atlas.export-2026.11.17-7.json X` exits 0 and prints `PASS registry-join`.
   - mutant: n/a here (proofs 3 and 4 hold the negatives).
3. Each artifact mutant still applies to the new fixture and still fails the test for its own reason.
   - reopen: for each patch named in registry-join.json's `mutant` list: `git apply --check` of it to a copy of the new fixture named export.json succeeds; with it applied, the command of proof 2 (with no sha argument, or with the patched file's own sha256) exits non-zero and prints the reason its name gives (a duplicate record id; reasoning levels unstated).
   - mutant: n/a (the patches are the mutants).
4. The repository's own test of the customer test passes with tests executed.
   - reopen: `V customer-tests/model-atlas/registry-join.test.ts` passes with every test in the file executed (none skipped).
   - mutant: point registry-join.json's `artifact.sha256` back at the old fixture's sum; the command fails (RED).
5. Nothing else changes.
   - reopen, each exits 0: `pnpm exec tsc --noEmit` (after `bun run build:materials`); `pnpm run audit:public`; `V src/closeout/inspection.test.ts -t "keeps the prospective public source tree free of private identifiers"`, 1 passed.
   - reopen: `git diff --name-only 16926f2 <frozen head>` lists only the new fixture, registry-join.json, files under customer-tests/model-atlas/mutants/, customer-tests/README.md, this DONE list and its dispatch record.
   - mutant: n/a (regression set).
6. Hosted CI `verify` is green on the tip that holds the freeze record.
   - reopen: `gh run view -R bradheitmann/mister-clean <run id> --json headSha,jobs`; `headSha` is the pushed tip and `verify` concluded `success`. The non-required `charter` job is expected red as NOT CHECKED.
   - mutant: n/a (hosted observation).

Out of scope (recorded obligations): the next re-pin when model-atlas publishes the export with local routes (its PM notifies); moving field-eval records onto eval-row/2; a self-judge by the installed release (no file under src/ or anything published changes).
