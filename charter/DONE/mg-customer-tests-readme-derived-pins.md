# DONE: mg-customer-tests-readme-derived-pins (customer-tests/README.md is generated from the manifest and the vendored fixtures, never parsed)
Slice: the owner's ruling B.5, third bullet of charter/owner-decisions/2026-12-22-atlas-repin-option-a.md. mg-atlas-repin-20261221-2 (PR #120, closed) checked the README's pin lines with a hand-written Markdown reader, and two QA attempts found eight ways that reader and a renderer disagree (QA-AT-D1 to D8). mg-atlas-repin-20261221-4 (PR #122) copies the pin lines by hand, and QA's style verdict refused the hand copies (C19). This slice removes both causes: one generator renders the whole README, and the check compares whole-file bytes. No code reads Markdown.

The pin does not move here. It stays 2026.12.20-3.

Design (fixed by this list):
- `renderCustomerTestsReadme` returns the full text of customer-tests/README.md. It takes its facts as values and does no I/O. The caller reads the files.
- Sources of each fact:
  - The artifact cell, the `Run one:` command and the current pin come from customer-tests/model-atlas/registry-join.json, through `validateManifestFile` and `parseCustomerTestManifest` in src/customer-test.ts and the `CustomerTestManifest` type.
  - The pin history is one entry per file in customer-tests/model-atlas/fixtures/, ordered by version (the date, then the number after the dash, compared as numbers). Each entry's version is the fixture's `export_version` and its date is the day of the fixture's `as_of`.
  - The only hand-written pin text is a short note per version, in one record in the generator. The rest of the README is fixed prose in the generator.
- Refusals. The generator and its check collect every problem and name each file and value. They write nothing when there is a problem:
  - the manifest fails its schema validation;
  - `artifact.version` is not the pinned fixture's `export_version`;
  - `artifact.name` is not the pinned fixture's `schema`;
  - `artifact.fetch` is not `exports/` plus the pinned fixture's file name;
  - `updated` is absent or is not the day of the pinned fixture's `as_of`;
  - the pinned fixture is not the newest vendored fixture;
  - a fixture's file name does not carry its own `export_version`, or a version does not have the form YYYY.MM.DD-N;
  - a note names a version with no fixture.
- The check compares the README's bytes with the rendered bytes. When they differ it exits non-zero, names the first differing line with the line expected and the line found, and names the command that regenerates the file.

What changes:
- scripts/generate_customer_tests_readme.ts (new): the renderer, the refusals and the command, with `--check` as the only option, in the shape of scripts/generate_eval_row_schema.ts.
- scripts/generate_customer_tests_readme.test.ts (new): tests whose titles start with "derived readme:".
- scripts/generate_customer_tests_readme.mutants/ (new): one patch per source mutant named below.
- customer-tests/README.md: the generated text. It keeps every statement it makes today, with these exceptions. The current entry says it is the pin tested here, instead of making a claim about the publisher's PINS.tsv that nothing here checks. One sentence names the command that generates the file.
- src/customer-test.ts: `CustomerTestManifest` and `parseCustomerTestManifest` gain `updated`, only if the generator needs it there. No validation rule changes.
- package.json: a build script and its `:check`, wired into `build:raw` and `generated:postbuild:check`. scripts/verify_generated_candidate.ts: customer-tests/README.md joins `GENERATED_OUTPUTS`. tsconfig.json: the two new script files join `include`.
- Generated outputs that the build regenerates from these sources (bin/mister-clean.js, MANIFEST.sha256, src/generated-materials.ts), when they change.
- charter/STATE.md, in its generated part only.
- Nothing else. registry-join.json, registry-join.ts, registry-join.test.ts, the fixtures and the mutant patches of the customer test are unchanged.

Base: main 45bf4bf (Charter pinned to e93d71af88f39659f23b10916b86f8d32945e357). Repair cycles: 1. QA attempts: 2. Review families: 3. The seats follow the owner's condition of 2026-12-15, Owner Facts #13, #19 and #25, and PO-NEON's quota guardrail:
- DEV: Factory Droid, kimi-k3.1-pro at reasoning high.
- ABLATOR: Antigravity agy, gemini-4-neon at effort high, with `--settings '{"useG1Credits":false}'`. The ablator works blind.
- QA: Codex gpt-6.3-astra at xhigh through teamclaude --no-mitm. QA also writes the charter.style-verdict/1 that acceptance requires.

That is three model families, pairwise different, and QA differs from DEV in model and level. Each seat runs in a labelled block in Window 1 of the MODELS-EVALS-CLINIC Rex session, which no seat renames. Each seat's identity and level are read from its own session log. Worktree: ~/open_protocols/mister-clean-reference/worktrees/customer-tests-readme-derived-pins. Stop rule S3 counts only confirmed defects of medium or higher (charter/owner-decisions/2026-12-21-s3-medium-or-higher.md).

Notation:
- `G` is `bun scripts/generate_customer_tests_readme.ts`.
- `T` is scripts/generate_customer_tests_readme.test.ts.

Shell:
- Every reopen and mutant runs from the root of a checkout of the frozen head as `nice -n 15 bash --noprofile --norc -e -o pipefail -c '<command>'`. `~/.local/share/mise/installs/bun/1.4.0/bin` comes first on PATH, and `pnpm install --frozen-lockfile --ignore-scripts` and `bun run build:materials` run first.
- `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000`.
- A mutant is an edit made in a scratch copy of the frozen head and never committed.

Proofs (each re-openable before acceptance):
1. The committed README is exactly what the generator renders, and any other bytes are refused.
   - reopen: `G --check` exits 0. `G` leaves `git diff --exit-code -- customer-tests/README.md` at exit 0. `V T -t "derived readme:"` passes.
   - reopen: the tests include one README per input of QA-AT-D1 to D8 (the command named only in later prose; an empty artifact cell and a further column; a later history entry after a soft wrap; a mistyped `.jsn` argument; the command inside a link title; a second row, `Run one:` paragraph and history paragraph indented by one space; a later entry separated by `&rarr;`; an unmatched double backtick). Each is refused, and the message names the first differing line.
   - mutant: change one byte of customer-tests/README.md. `G --check` exits non-zero naming that line (RED).
2. The pin facts are read from their declarations, not copied.
   - reopen: a test renders from a manifest and fixture set for a later edition, given as values, and every pin line names that edition.
   - mutant (patch): the renderer uses a literal `2026.12.20-3` where it should use the manifest's version. That test fails (RED).
   - mutant: rename `version` in `CustomerTestManifest`'s artifact type and nothing else. `pnpm exec tsc --noEmit` fails and names scripts/generate_customer_tests_readme.ts (RED).
3. A manifest that disagrees with its fixture, or that points at an older fixture, is refused.
   - reopen: one test per refusal in the Design list, each asserting the file and the value that the message names. One test gives a manifest with several problems and asserts that all of them are reported.
   - reopen: in a scratch copy, each of these edits to registry-join.json makes `G --check` exit non-zero and name the field: `artifact.version`, `artifact.fetch` or `updated` set to its 2026.12.16-2 value; `updated` deleted; all five pin fields set to their 2026.12.16-2 values together (gaps G1 to G4 of mg-atlas-repin-20261221-4).
   - mutant (patch): the newest-fixture refusal is removed. Its test fails (RED).
4. The build and the clean-candidate check own the file.
   - reopen: `bun run generated:check` exits 0.
   - mutant: commit a one-byte README change in a scratch copy and run `bun run generated:postbuild:check`. It exits non-zero because of the README (RED).
   - reopen: `V customer-tests/model-atlas/registry-join.test.ts` and `V src/customer-test.test.ts` pass, with every test in each file executed.
5. The ablation was run on the candidate and its result is recorded.
   - reopen: ~/.local/share/agent-private/mister-clean/readme-derived-pins/ablator/RECEIPT.md names the frozen head, and has one row per exact edit with only the commands that ran on that edit, each with its exit code and count. Its header row count equals its table's row count. The seat evidence beside it counts the agy session's gemini-4-neon records on raw bytes.
   - mutant: n/a (recorded review).
6. Nothing else changes, and the whole candidate passes the clean CI capsule.
   - reopen, each exits 0: `pnpm run ci:check`; `pnpm run audit:public`; `V src/closeout/inspection.test.ts -t "keeps the prospective public source tree free of private identifiers"`, with 1 passed.
   - reopen: `git diff --name-only 45bf4bf <frozen head>` lists only the files named under "What changes", this DONE list, its dispatch record, and any freeze or reopen record.
   - mutant: n/a (regression set).
7. Hosted CI `verify` is green on the tip that holds the freeze record.
   - reopen: `gh run view -R bradheitmann/mister-clean <run id> --json headSha,jobs` shows `headSha` equal to the pushed tip and `verify` concluded `success`. The non-required `charter` job may be red as NOT CHECKED.
   - mutant: n/a (hosted observation).
   - QA is dispatched only after this holds.

Gaps G1 to G16 of mg-atlas-repin-20261221-2 are gaps in the removed Markdown reader and its tests. The reader never reached main, so they have no code left to cover. G2 and G3 (which entry is marked current) are settled by the renderer, and proof 2 covers them.

Out of scope (recorded obligations): moving the pin to 2026.12.21-4 (PR #122); mg-atlas-money-checks; generating the README rows of a second customer test, until a second one exists.

Amendment 1 (2026-12-22, after the PM's review of 0424b3f, before the freeze; no proof removed). It wins where it differs from the text above.
- scripts/verify_generated_candidate.test.ts may change in two ways: its sample repository also builds customer-tests/README.md, and one new test shows that a candidate without that file is refused by name. The list above made customer-tests/README.md a required output but did not allow the sample repository to carry it.
- The README generator and its check may be wired in through `build:materials` and `build:materials:check`, which `build:raw` and `generated:postbuild:check` already run. scripts/release_path.test.ts pins those two command strings and stays unchanged.
- Proof 4 gains a reopen: `V scripts/verify_generated_candidate.test.ts` and `V scripts/release_path.test.ts` pass, with every test in each file executed. customer-tests/README.md is a required output in every candidate; nothing makes the check skip it.

Amendment 2 (2026-12-22, after the ablation of 0da3f5b and before QA; no proof removed). It wins where it differs from the text above.
- The ablation judged the first frozen head, 0da3f5b. The PM applied seven of its eight removals and declined A15a, which folds a named comparison into its one caller and removes nothing. The slice is frozen again after that.
- scripts/generate_customer_tests_readme.test.ts gains tests for behaviour the Design list requires and the ablator found untested (its gaps G1 to G4 and G6): a manifest that pins a file that is not there, a note in its entry, check mode on a changed README and on a missing one, and unreadable fixtures and manifest.
- Proof 5's receipt names 0da3f5b, the head it judged. The seat evidence lists the removals taken and declined. `git diff 0da3f5b <frozen head> -- scripts src customer-tests package.json tsconfig.json` holds only the seven removals and those tests, plus any fix a new test forces, which the report names.

Amendment 3 (2026-12-22, repair cycle 1 of 1, after QA attempt 1). It wins where it differs from the text above; no proof is removed.

QA attempt 1 rejected e78c3d5 with two medium defects, QA-RD-D1 (the check compared decoded text, so a README with an invalid byte passed) and QA-RD-D2 (the number after the dash was rounded, so an older pin could pass as the newest), six low ones (D3 to D8), and a style verdict of revise, 0.788. The repair rests on one rule: an input is decoded once into an exact typed value, or it is refused by name.

The Design list reads with these changes:
- A version has the form YYYY.MM.DD-N, where the date is a real calendar day and N is 1 to 999999999 with no leading zero. Anything else is refused, and the message states the form.
- A fixture whose `as_of` does not start with a real calendar day is refused.
- A run argument that the README could not show as one shell word is refused, by name and index.
- The check compares the README's bytes, not decoded text. A file that differs in any byte is refused.
- Problems in the manifest and problems in the fixtures are all reported in one run, whatever state the other is in. A check that needs a refused value is skipped and adds no second problem.
- A pinned fixture that is not there is named by its whole path at the command line.
- Writing and checking are two operations over one shared function that returns the rendered text or the problems.
- The generator's path is written once. A test ties the command string to package.json's two scripts.

What changes: scripts/generate_customer_tests_readme.ts, its test and its two mutant patches, MANIFEST.sha256 if the build changes it, this list, its records and STATE's generated part. src/customer-test.ts, package.json, tsconfig.json, the generated-candidate files and customer-tests/README.md stay as they are at e78c3d5.

Proof 1's tests take QA-AT-D1 as a stale `Run one:` command with the right command only in later prose, and QA-AT-D6 as one case per indented duplicate (QA-RD-D7). Proof 3 covers the refusals above as well, with one test each, and QA's trials for D1 to D6 are run through the command line.

Proof 5: the ablation runs again on the repaired frozen head, blind. The first receipt and its seat evidence are kept as attempt 1. In the new receipt every row describes the exact edit its results came from (QA-RD-D8). Amendment 2's bound on the difference from 0da3f5b no longer applies.

Amendment 4 (2026-12-22, same repair cycle, after the PM's trials on de9a225 and before the freeze). It narrows Amendment 3's rule where that text left room; no proof is removed.
- A fixture's `as_of` is a timestamp that the repository's `record` profile accepts, as a whole. The day is its first ten characters. Any other value is refused.
- A run argument and a fixture's `schema` are shown in the README, so each is one word of the ASCII characters letters, digits and `_@%+=:,./-`. Any other value is refused by name.
- A fixture file that is not valid UTF-8 is refused.

Amendment 5 (2026-12-22, same repair cycle, after the second blind ablation and before QA attempt 2). No proof is removed.
- The second ablation judged a539a10. The PM took five of its eight removals (70e36e7 to 7b10175) and declined A10a (the sequence limit stays one named constant), A09 (a named step stays named) and A27 (a mislabelled test row is corrected, not deleted).
- Tests are added for the behaviour the ablator found untested (its gaps TG-1 to TG-10), and a refused display word is shown with \u escapes for every character outside printable ASCII.
- Proof 5's receipt names a539a10, the head it judged. `git diff a539a10 <frozen head> -- scripts src customer-tests package.json tsconfig.json` holds only those removals, those tests, the escapes, and three small clean-ups named in the slice report, plus any fix a new test forces, which the report names.
