# Done list — mg-planning-vocabulary (written BEFORE dispatch; does not grow during it)
Base bytes: d225c03490e9684f2e8fb32a9ca00366f8039f2b (tip of release/7.5.x). The dispatch record names the commit that adds this list; the source base is d225c03. Independent of mg-planning-scope (no shared file; `git diff d225c03..HEAD -- src/closeout/bundle-runtime.ts` must be empty).
Work order: the owner, 2026-11-27, during tonight's cleaning rounds ("if it is discovered changes are needed to /mister-clean repo itself you will orchestrate that with your other agents"), and PO-NEON Ruling 01 (2026-11-28, Captain-approved, owner-ratified): restack `mg-planning-vocabulary` directly onto clean `release/7.5.x` (`d225c034`). Scope: the read-only fix scope of 2026-11-27 (private, ~/open_protocols/skill-audit-2026-11-25/_work/routed/mister-clean-fix-scope-20261127.txt), section 2 items #3 and #6 and section 3 slice B. Release: 7.5.3 on release/7.5.x.
Defects:
- A metadata key counts as a state alias when any of its words is a state word. unsupportedStateAliasError (src/closeout/planning-analysis/policy.ts:846-863) tests `words.some(... STATE_HEADER_WORDS ...)`, so `phase_count: 5`, a count, fails closed as planning_relationship_conflict "contains unsupported state-like aliases". The same file already judges table headers by their last word (stateLikeHeader, policy.ts:1413-1415).
- `status: RETIRED` gives lifecycle_state_unknown: lifecycle() (policy.ts:401-409) knows no "retired". The closed set ARCHIVED (policy.ts:219) has "superseded" but not "retired", while the table-row parser of the same file already strips a trailing RETIRED as a terminal label (policy.ts:1552).
Design, fixed here so the proofs can name it:
- unsupportedStateAliasError decides with stateLikeHeader. Keys and table headers then share one rule: the last word of the normalized key is a state word. No second word list is added.
- "retired" joins ARCHIVED. It means what "superseded" means. No other lifecycle word is added, and the lane table in src/closeout/planning-analysis/lifecycle.ts is unchanged.
Base: release/7.5.x d225c03. Repair cycles: 1. QA attempts: 3. Review families: 2. Builder: MC/DEV or another non-Claude maker (reveng DECISION 262). QA: a model family other than the builder's. A second QA rejection goes to the owner under S5.
Evidence root: ~/.local/share/agent-private/mister-clean/fix-753-restack/mg-planning-vocabulary/ (private, outside the repository).
Shell: every reopen and mutant runs from the root of a checkout of the frozen head as `bash --noprofile --norc -e -o pipefail -c '<command>'`, with `~/.local/share/mise/installs/bun/1.4.0/bin` first on PATH, after `pnpm install --frozen-lockfile --ignore-scripts --offline`, `bun run build:materials` and `bun run build:raw` (src/skill-contract.test.ts reads dist/, which is git-ignored and written only by build:raw). `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 nice -n 10 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000`. Proofs 1, 3 and 4 run `runCli(["audit", "planning", <fixture>, "--json"])` on a scratch repository written in the test under the convention of src/closeout/planning-roots.test.ts (`createFixtureRepository`, files written one by one). No fixture holds a private identifier.
Proofs (each: name, what it guarantees, reopen step, fail-without mutant):
1. count-key-is-not-state: a fixture with planning/active/EPIC-1.md, whose front matter declares artifact_type epic, its id, `status: active` and `phase_count: 5`, gives no planning_relationship_conflict. A twin whose key is `phase_state: active` gives planning_relationship_conflict naming "phase_state", which shows the fixture is not vacuous.
   - reopen: `V src/closeout/planning.test.ts -t "planning vocabulary: a key is state-like only when its last word is a state word"`
   - mutant: restore `words.some((word) => STATE_HEADER_WORDS.has(word))` in unsupportedStateAliasError; the phase_count fixture gives a conflict and the command fails (RED).
   - test file: src/closeout/planning.test.ts (new case).
2. state-alias-still-fail-closed: every key whose last word is a state word and that is not a supported field still fails closed. The existing test "fails closed on unsupported state-like aliases at every graph scope" (work_state, execution_phase, release_status, delivery_stage) passes with its text unchanged from d225c03. A new case gives planning_relationship_conflict for `remediation_status: REMEDIATION_APPLIED` beside `status: done` on a done slice, as the contract requires until the owner rules otherwise (scope O2).
   - reopen: `V src/closeout/planning.test.ts -t "state-like aliases"`
   - mutant: make unsupportedStateAliasError return undefined; both cases fail (RED).
   - test file: src/closeout/planning.test.ts (existing case unchanged plus one new case whose title contains "state-like aliases").
3. retired-is-archived: a status of RETIRED is read exactly as SUPERSEDED. Two fixtures use the field shape of a real retired record: planning/maintenance/MAINT-X.md with front matter artifact_type maintenance_manifest, maint_id, title, `status: RETIRED`, created, and a body with a `## MAINT-ALLOWED:` list. A second pair does the same with artifact_type maintenance and the resolution evidence of the existing test "detects active maintenance whose verified implementation commit already landed". In each pair the RETIRED fixture and its twin with `status: SUPERSEDED` give identical finding lists, and neither list contains lifecycle_state_unknown, maintenance_lifecycle_stale or archive_classification_conflict. On d225c03 the RETIRED fixtures give lifecycle_state_unknown.
   - reopen: `V src/closeout/planning.test.ts -t "planning vocabulary: RETIRED is an archived lifecycle"`
   - mutant: remove "retired" from ARCHIVED; the command fails with lifecycle_state_unknown (RED).
   - test file: src/closeout/planning.test.ts (new case).
4. unknown-word-still-refused: proof 3's fixture with `status: RETIRD` gives lifecycle_state_unknown with the detail `declared lifecycle "RETIRD" is outside the recognized vocabulary`.
   - reopen: `V src/closeout/planning.test.ts -t "planning vocabulary: a misspelt lifecycle is still unknown"`
   - mutant: make lifecycle() return "archived" for any unrecognized word; the command fails (RED).
   - test file: src/closeout/planning.test.ts (new case).
5. regression-set-green: each command exits 0. `pnpm exec tsc --noEmit`. `V src/closeout/inspection.test.ts -t "keeps the prospective public source tree free of private identifiers"`, 1 passed. `V src/closeout/planning.test.ts src/closeout/planning-config.test.ts src/closeout/planning-roots.test.ts src/closeout/semantic.test.ts src/closeout/bundle.test.ts src/skill-contract.test.ts src/cli.test.ts`, every test passed. Separately, `git diff d225c03 <frozen head> -- ':(glob)src/**/*.test.ts'` has no removed or changed line, and `git diff d225c03 <frozen head> -- src/closeout/bundle-runtime.ts` is empty. `bun run audit:public` passes with d225c03's file count. After `bun run build:raw` twice under bun 1.4.0 with identical hashes, `bun run sync:cli:check` and `bun run manifest:package:check` pass.
   - reopen: the commands as named.
   - mutant: n/a (regression set).
6. hosted-ci-verify: hosted CI `verify` is green on the tip that holds the freeze record.
   - reopen: `gh run view -R bradheitmann/mister-clean <run id> --json headSha,jobs`; `headSha` is the pushed tip and `verify` has conclusion `success`.
   - mutant: n/a (hosted observation).
7. self-judge-no-new-debt: the installed 7.5.1, run from the attested copy ~/.local/state/mister-clean-runtime/7.5.1 (version and MANIFEST.sha256 digest recorded), runs `prepare --mode CLOSE` read-only on a frozen clone of the pushed tip, natively or on Kiri or Tart, never Docker. Its debt classes are a subset of those it reports on a frozen clone of d225c03.
   - reopen: the RUN.txt in the run folder (exact commands, both debt lists, exit codes).
   - mutant: n/a (comparison with the baseline).
Rules for every proof (each from a recorded miss):
- Number every proof with a whole number. `charter reopen` reads whole numbers only, so a proof "4a" cannot be reopened on its own.
- State one criterion per proof. A proof that allows a debt "if it recurs" and also says every gate passed has two.
- A reopen reads no file that another repository can rewrite. Write a pin as a literal commit in the proof.
- Say which shell a reopen runs under, and use the one hosted CI uses for that step.
- The regression set names the public-safety tree test: src/closeout/inspection.test.ts, "keeps the prospective public source tree free of private identifiers".
Files a builder may touch: src/closeout/planning-analysis/policy.ts (unsupportedStateAliasError and the ARCHIVED set only), src/closeout/planning.test.ts, README.md (one sentence on the key rule next to the state-alias sentence, and "retired" wherever the archived vocabulary is listed), and bin/mister-clean.js and MANIFEST.sha256 as `bun run build:raw` writes them. Nothing else. No version bump.
Gates (exact commands):
- pnpm install --frozen-lockfile --ignore-scripts --offline
- bun run build:materials
- pnpm exec tsc --noEmit
- bun run build:raw (twice, bun 1.4.0 first on PATH, hashes identical), then bun run sync:cli:check && bun run manifest:package:check
- MISTER_CLEAN_SOURCE_DEVELOPMENT=1 nice -n 10 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000 src/closeout/planning.test.ts src/closeout/planning-config.test.ts src/closeout/planning-roots.test.ts src/closeout/semantic.test.ts src/closeout/bundle.test.ts src/closeout/inspection.test.ts src/skill-contract.test.ts src/cli.test.ts
- bun run audit:public
- ~/.local/share/charter/bin/cf05eb5c9a1f1768d7aed8edee087e992bd9ad16/bin/charter check --strict
- pnpm run test:node (full; every red classified in the DEV report)
Out of scope (recorded obligations, not fixed here):
- remediation_status as a supported field: it stays fail-closed (proof 2). Brought in only by an owner ruling on scope item O2.
- A "retired" lane folder name in lifecycle.ts. Brought in by a repository that files records under a retired/ lane.
- Lifecycle words other than "retired", including plangraph's node vocabulary. Brought in by slice D after scope O3.
- Keys whose first word is a state word and whose last word is not (for example `status_note`, `state_reason`, `status_override`) stop failing closed under the last-word rule. A read-only grep on 2026-11-27 for keys that begin with a state word, run over llm-serve, round-authority, lang-guard-gate and training-table, found only `phase_count` (3 files) and `status_vocabulary` (1 file), neither of them a state. Brought in by the first such key seen carrying a lifecycle value in a field audit: that would be a named-modifier list (habit 6), not a revert.
Owner decision points:
- O2 (scope section 5): remediation_status stays fail-closed unless the owner names it a supported field. This slice pins the fail-closed behaviour and needs no answer to proceed.
- The fail-open trade-off above is the PM's to accept at pinning. The recommendation is to accept: one rule for keys and headers, and the modifier case was not seen in the four repositories grepped.
