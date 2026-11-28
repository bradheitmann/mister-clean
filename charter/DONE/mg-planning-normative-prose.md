# Done list — mg-planning-normative-prose (fresh re-scope written BEFORE dispatch; does not grow during it)
Base bytes: d225c03490e9684f2e8fb32a9ca00366f8039f2b (tip of release/7.5.x). The dispatch record names the commit that adds this list; the source base is d225c03. Independent of mg-planning-scope; shares `src/closeout/planning-analysis/policy.ts` with `mg-planning-vocabulary` and `mg-plangraph-plan` in disjoint functions.
Work order: the owner, 2026-11-27, during tonight's cleaning rounds ("if it is discovered changes are needed to /mister-clean repo itself you will orchestrate that with your other agents"), and PO-NEON Ruling 01 (2026-11-28, Captain-approved, owner-ratified): re-scope `mg-planning-normative-prose` as a fresh bounded slice directly on clean `release/7.5.x` (`d225c034`) fixing both original defects and `gpt-qa-3`'s two High/Low root causes by class (Hashimoto `#6`, zero case patching). Release: 7.5.3 on release/7.5.x.
Defects:
- Normative text under headings (`MUST`, `MUST NOT`, `SHOULD`, `SHOULD NOT`, `MAY`, `Constraints`, `Rules`, `Instructions`) or bare colon labels (`MUST:`, `**MUST NOT:**`) is scanned as current acceptance/pending state.
- `QA RESULT: PASS, 16/16` gives `acceptance_gate_unknown`, while partial/malformed scores on structured review fields (`story_review_status`) — including Markdown-formatted scores (`PASS, **12** / **16**`, ``PASS, `12` / `16` ``), Unicode fraction/division slashes (`PASS, 12⁄16`, `PASS, 12∕16`), full-width digits (`PASS, １２/１６`), vulgar fractions, `N of M` / `N out of M`, and percentages — evade ASCII digit/slash matching and falsely fall through to legacy review `PASS`.
- List-item fenced code block ownership under bare normative labels (`MUST:`) cannot be inferred from "any indentation > 0": a 1-space top-level fence after `- Keep scope bounded.` (content column 2) or `10. Keep scope bounded.` (content column 4) is outside the list item and must terminate the normative label block, and closing code fences must obey CommonMark §4.5 (optional trailing horizontal whitespace only, never trailing info text like ```` ```not-a-close ````).
Design, fixed here so the proofs can name it:
- **`scanBody` three-class section stack with CommonMark column-aware list-item fence ownership & strict closing fence:**
  - `scanBody` marks each line with section class `current`, `historical`, or `normative` (replacing boolean `historical`). Heading sections use a level stack so nested normative headings never override an enclosing historical section and headings restore enclosing context cleanly.
  - Bare normative label lines (`MUST:`, `**MUST NOT:**`, etc.) enter `awaiting_item` and transition to `in_list` ONLY upon a valid Markdown list item (`- `, `* `, `+ `, or `1.`/`10)`), recording that list item's **content column** (`itemContentColumn`, counting leading spaces with tabs expanded to 4-column CommonMark tab stops plus marker+space width, e.g., `2` for `- item`, `4` for `10. item`).
  - A continuation line or opening code fence preserves the active normative label list **ONLY IF** its leading indentation width (`>= itemContentColumn`). Any opening code fence with indentation `< itemContentColumn` is outside the list item and immediately terminates the normative label block (`normativeLabelState = "none"`).
  - A closing code fence closes an open fence ONLY IF it uses the same fence character, has length `>=` opening fence length, and contains ONLY optional horizontal whitespace (`[ \t]*`) after the closing fence characters (CommonMark §4.5).
  - `bodyAcceptanceObservations`, `pendingAcceptanceRefs`, and `bodyProjection` skip `normative` lines as they skip `historical` lines; tables and unchecked markers stay unchanged.
- **Single typed `parseAcceptance` parser with NFKC + formatting-stripped score-class refusal:**
  - One parser `parseAcceptance(value)` serves both `acceptance()` (body labels & strict fields) and `acceptanceForArtifact()` (structured review fields).
  - Exact single verdict tokens return `exact`. Strict full-score forms (`<verdict> [,|;]? <ws> <digits>/<digits>$` with ASCII digits, canonical digit comparison without float precision loss, `M > 0`, `N == M`) return `full_score`.
  - Before any `legacy_review_prose` fallback is ever permitted, normalize the tail with `value.normalize("NFKC")` and strip inline Markdown wrappers (`*`, `_`, `` ` ``, `~`). If the normalized tail contains ANY score/ratio signal — any decimal digit (`\p{Nd}`) adjacent across whitespace/punctuation to a slash separator (`[\/\u2044\u2215]`), any Unicode numeric fraction (`\p{No}`), any `<digits> (?:out\s+of|of) <digits>` expression, or any `<digits>\s*%` percentage — return `{ kind: "refused_score", state: "unknown" }`. Thus NO formatted, Unicode, partial, zero, overflow, or prose-ratio score can ever fall through to legacy `PASS`.
  - Unscored legacy review prose (e.g. `PASS with notes`, `CONDITIONAL ACCEPT — ...`) remains valid for `review` artifacts only.
Base: release/7.5.x d225c03. Repair cycles: 1. QA attempts: 3. Review families: 2. Builder: non-Claude maker (reveng DECISION 262). Mandatory Gemini Neon `LLM-ABLATOR` (`1000060083`) pass before cross-family QA. QA: a model family other than the builder's.
Evidence root: ~/.local/share/agent-private/mister-clean/fix-753-rescope/mg-planning-normative-prose/ (private, outside the repository).
Shell: every reopen and mutant runs from the root of a checkout of the frozen head as `bash --noprofile --norc -e -o pipefail -c '<command>'`, with `~/.local/share/mise/installs/bun/1.4.0/bin` first on PATH, after `pnpm install --frozen-lockfile --ignore-scripts --offline`, `bun run build:materials` and `bun run build:raw`. `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 nice -n 10 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000`. Fixtures are scratch repositories built via `createFixtureRepository` (no private identifiers).
Proofs (each: name, what it guarantees, reopen step, fail-without mutant):
1. normative-lines-carry-no-state: a done slice whose only "pending holdout" and "pending fresh QA PASS" lines are list items under `MUST:` or under `## Constraints` gives no `completed_parent_unexecuted_acceptance` and no `accepted_artifact_pending_prose`. Twins under `## Status` give both findings.
   - reopen: `V src/closeout/planning.test.ts -t "normative prose: lines in a normative section carry no state"`
   - mutant: make `bodyAcceptanceObservations` read `normative` lines (RED); second mutant: make `pendingAcceptanceRefs` read them (RED).
   - test file: `src/closeout/planning.test.ts` (new case).
2. normative-section-is-bounded: a done slice with `MUST:` block, blank line, then `Holdout pending.` reports `completed_parent_unexecuted_acceptance` referencing that paragraph line; `## Rules` followed by `## Status` containing "pending review" reports the finding in `Status`; nested `### Constraints` inside `## Historical` remains historical.
   - reopen: `V src/closeout/planning.test.ts -t "normative prose: a normative section ends where the documented rule says"`
   - mutant: let a label block run to end of document; the command fails (RED).
   - test file: `src/closeout/planning.test.ts` (new case).
3. full-score-is-passed: `QA RESULT: PASS, 16/16`, `QA RESULT: PASS; 4/4`, `QA RESULT: PASS, 000016/016` give no `acceptance_gate_unknown` and no `completed_parent_unexecuted_acceptance` on body labels and structured review fields; `QA RESULT: FAIL, 16/16` gives the same finding codes as `QA RESULT: FAIL`.
   - reopen: `V src/closeout/planning.test.ts -t "normative prose: a verdict with a full score is that verdict"`
   - mutant: remove the full-score rule from `parseAcceptance`; the command fails with `acceptance_gate_unknown` (RED).
   - test file: `src/closeout/planning.test.ts` (new case).
4. partial-score-is-unknown: `QA RESULT: PASS, 12/16`, `QA RESULT: PASS, 0/0`, `QA RESULT: PASS, 16/16 pending`, and `QA RESULT: PASS, 9007199254740992/9007199254740993` each give `acceptance_gate_unknown`.
   - reopen: `V src/closeout/planning.test.ts -t "normative prose: any other score or trailing text stays unknown"`
   - mutant: strip `N/M` suffix (12/16 and 0/0 fail RED); second mutant: drop end anchor (trailing text fails RED).
   - test file: `src/closeout/planning.test.ts` (new case).
5. formatted-and-unicode-scores-refused: on BOTH body `QA RESULT:` labels AND structured review `story_review_status` fields, EVERY score-shaped non-canonical form — `PASS (12/16)`, `PASS, -12/16`, `PASS, 12 / 16`, `PASS, **12** / **16**`, ``PASS, `12` / `16` ``, `PASS, 12⁄16`, `PASS, １２/１６`, `PASS, 12 out of 16`, `PASS, 75%`, `PASS, ½` — emits `acceptance_gate_unknown` and NEVER projects a passing review, while `PASS, 16/16`, `PASS, 000016/016`, and unscored `PASS with notes` on a review artifact still pass.
   - reopen: `V src/closeout/planning.test.ts -t "normative prose: formatted and unicode score-shaped inputs never fall back to legacy review pass"`
   - mutant: test only raw ASCII `/(?:\d\s*\/|\/\s*[-+]?\d)/` without NFKC/wrapper stripping; formatted/Unicode cases falsely project PASS on structured review fields and fail (RED).
   - test file: `src/closeout/planning.test.ts` (new case).
6. column-aware-list-fence-and-strict-close: under a `MUST:` label block: (a) a fence indented at `>=` the list item's content column (`  ```text` under `- Keep scope bounded.`, or `    ```text` under `10. Keep scope bounded.`) stays inside the normative list so the next list item `- Holdout pending.` / `11. Holdout pending.` produces no finding; (b) a 1-space top-level fence after `- Keep scope bounded.` or after `10. Keep scope bounded.` terminates the normative label block so the following `- Holdout pending.` / `11. Holdout pending.` DOES emit `completed_parent_unexecuted_acceptance` and `accepted_artifact_pending_prose`; (c) a line ````  ```not-a-close ```` inside an open indented fence does NOT prematurely close the fence, so sample text inside the fence stays suppressed; (d) a blank line after a valid nested fence terminates the label block so a following `Holdout pending.` paragraph emits findings.
   - reopen: `V src/closeout/planning.test.ts -t "normative prose: list-item fence ownership requires content-column indentation and strict closing fences"`
   - mutant: allow any `(indent > 0)` fence to preserve the list (1-space top-level cases lose findings and fail RED); second mutant: allow trailing text on closing fence (`false-fence-close` leaks sample text and fails RED).
   - test file: `src/closeout/planning.test.ts` (new case).
7. regression-set-green: each command exits 0. `pnpm exec tsc --noEmit`. `V src/closeout/inspection.test.ts -t "keeps the prospective public source tree free of private identifiers"`, 1 passed. `V src/closeout/planning.test.ts src/closeout/planning-config.test.ts src/closeout/planning-roots.test.ts src/closeout/semantic.test.ts src/closeout/bundle.test.ts src/skill-contract.test.ts src/cli.test.ts`, every test passed, including "never scans structured records, fenced examples, or HTML comments as current prose state" unchanged from d225c03. Separately, `git diff d225c03 <frozen head> -- ':(glob)src/**/*.test.ts'` has no removed or changed line. `bun run audit:public` passes with d225c03's file count (83). After `bun run build:raw` twice under bun 1.4.0 with identical hashes, `bun run sync:cli:check` and `bun run manifest:package:check` pass.
   - reopen: the commands as named.
   - mutant: n/a (regression set).
8. hosted-ci-verify: hosted CI `verify` is green on the tip that holds the freeze record.
   - reopen: `gh run view -R bradheitmann/mister-clean <run id> --json headSha,jobs`; `headSha` is the pushed tip and `verify` has conclusion `success`.
   - mutant: n/a (hosted observation).
9. self-judge-no-new-debt: installed 7.5.1 (`~/.local/state/mister-clean-runtime/7.5.1`) runs `prepare --mode CLOSE` read-only on a frozen clone of the pushed tip; its debt classes are a subset of those on `d225c03`.
   - reopen: `RUN.txt` in the run folder.
   - mutant: n/a (baseline comparison).
Rules for every proof:
- Whole numbers only (`charter reopen`). One criterion per proof. Literal commits. Same shell as hosted CI. Includes public-safety tree test. Zero comments added in first-party TS code.
Files a builder may touch: `src/closeout/planning-analysis/policy.ts` (`scanBody` and its line type, `bodyAcceptanceObservations`, `pendingAcceptanceRefs`, `bodyProjection`, `parseAcceptance` / `acceptance` / `acceptanceForArtifact`, and the compiler-named readers of the line type), `src/closeout/planning.test.ts`, `README.md` (one sentence on normative sections beside the Markdown-scanning sentence, one on scores), and `bin/mister-clean.js` and `MANIFEST.sha256` as `bun run build:raw` writes them. Nothing else. No version bump.
Gates (exact commands):
- pnpm install --frozen-lockfile --ignore-scripts --offline
- bun run build:materials
- pnpm exec tsc --noEmit
- bun run build:raw (twice, bun 1.4.0 first on PATH, hashes identical), then bun run sync:cli:check && bun run manifest:package:check
- MISTER_CLEAN_SOURCE_DEVELOPMENT=1 nice -n 10 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000 src/closeout/planning.test.ts src/closeout/planning-config.test.ts src/closeout/planning-roots.test.ts src/closeout/semantic.test.ts src/closeout/bundle.test.ts src/closeout/inspection.test.ts src/skill-contract.test.ts src/cli.test.ts
- bun run audit:public
- ~/.local/share/charter/bin/cf05eb5c9a1f1768d7aed8edee087e992bd9ad16/bin/charter check --strict
Out of scope (recorded obligations, not fixed here):
- Holdout and unchecked-marker rules (scope #5): unchanged.
- Table rows and unchecked markers inside normative sections: unchanged by design.
- Phrase allowlists: rejected.
Owner decision points: none (authorized by PO-NEON Ruling 01, Captain-approved & owner-ratified 2026-11-28).
