# DONE: mg-action-evidence-commit-last (nothing appears at action-evidence/<id> until every fallible step of beginAction has succeeded)
Slice: part (c) of the owner's decision charter/owner-decisions/2026-12-21-rc1r2-split-option-a.md (OWNER STEERING ORDER #2, relayed by PO-NEON). It is the successor to the evidence-directory part of the parked mg-rc1r2-safe-defaults (PR #119, closed; branch 713e8f0 kept as history, not a base).

The defect class. On main, `beginAction` (src/closeout/action-lifecycle.ts:909) creates action-evidence/<id> with `mkdirSync(..., { recursive: true })`, writes evidence into it, rewrites report, manifest and bundle through `transactionalWrite` (src/closeout/action-lifecycle-runtime.ts:216), and on any failure runs `rmSync(actionRoot, { force: true, recursive: true })`. That path may by then hold something this call did not make. The parked slice's three QA attempts found that class in five forms: a boolean taken as proof of ownership (QA-SD-D1); recursive removal of a replacement occupant (QA-SD-D2, QA-SD-D3); removal of an in-place edit made after publication (QA-SD-D5); a rollback rename that moved another writer's replacement into hidden staging (QA-SD-D6); and a directory walk that claimed a planted file (QA-SD-D7). The evidence is in ~/.local/share/agent-private/mister-clean/rc1r2-safe-defaults/qa1, qa2 and qa3. This slice fixes the class, not each case (habit 6).

Guarantees (behaviour, not implementation):
- G1: no failure path of `beginAction` removes, moves, renames or rewrites anything at or under action-evidence/<id>, or anything this call did not itself write.
- G2: the step that makes evidence visible at action-evidence/<id> is the last step that can fail. After it succeeds the call cannot fail. Report, manifest and bundle never reference evidence that is not visible.
- G3: on failure, the call removes exactly the files it recorded at write time. It never finds them by walking a directory. Anything else in its staging area stays where it is, and the error names that location.
- G4: the action lock is held through cleanup and released on every path, including a failure inside cleanup.

Design first. Phase 1 is a design note only, with no source change: ~/.local/share/agent-private/mister-clean/action-evidence-commit-last/dev/DESIGN.md. It names:
- every fallible step of `beginAction` in order, with file:line on the base;
- the single commit point, and why no step after it can throw;
- where staging lives, how it is created so that only this call owns it, and what is recorded as each file is written;
- how report, manifest and bundle are made to reference the evidence without referencing anything invisible. On the base, `transactionalWrite` validates the new bundle against evidence at its final path before it can fail, so the design states how it resolves that;
- the fault-injection seam the tests use (a port passed in as a value, not timing);
- any change to a persisted record or its readers. A change to a persisted format, or to what an existing reader accepts, is a contract change: the PM sends it to the owner before any code.
The PM reviews the note against G1 to G4. Code starts only after the PM records the review in LIFECYCLE.txt. The note gets one revision at most; if the PM rejects the revision, the slice stops for the owner.

What changes (phase 2, after the review):
- src/closeout/action-lifecycle.ts and src/closeout/action-lifecycle-runtime.ts, only as the reviewed design states.
- src/closeout/action-lifecycle.test.ts: tests whose titles start with "evidence commit:".
- src/closeout/action-lifecycle.mutants/: one patch per proof-1 regression and one for proof 3, each reintroducing the defect it guards.
- Generated outputs that the build regenerates (bin/mister-clean.js, MANIFEST.sha256, src/generated-materials.ts), when they change.
- Nothing else. Before freeze the branch takes main by merge if main has moved, and the generated outputs are regenerated on the merged tree.

Base: main 8d0b9fd (Charter pinned to e93d71af88f39659f23b10916b86f8d32945e357). Repair cycles: 1. QA attempts: 2. Review families: 3. The seats follow the owner's condition of 2026-12-15, Owner Facts #13, #19 and #25, and PO-NEON's quota guardrail of 2026-12-22 (no new Z.ai lanes before 2026-12-23 02:37):
- DEV: Factory Droid kimi-k3.1-pro at reasoning high, through PO-NEON's contract settings file.
- ABLATOR: agy gemini-4-neon at effort high, with `--settings '{"useG1Credits":false}'`. The ablator works blind.
- QA: Codex gpt-6.3-astra at xhigh through teamclaude --no-mitm. QA also writes the charter.style-verdict/1 that acceptance requires.

Each seat runs in a labelled block in Window 1 of MODELS-EVALS-CLINIC, which no seat renames. Each seat's identity and level are read from its own session log. Worktree: ~/open_protocols/mister-clean-reference/worktrees/action-evidence-commit-last. Stop rule S3 counts only confirmed defects of medium or higher.

Shell:
- Every reopen and mutant runs from the root of a checkout of the frozen head as `nice -n 15 bash --noprofile --norc -e -o pipefail -c '<command>'`. `~/.local/share/mise/installs/bun/1.4.0/bin` comes first on PATH, and `pnpm install --frozen-lockfile --ignore-scripts` and `bun run build:materials` run first.
- `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000`.
- A mutant is applied with `git apply` to a scratch copy of the frozen head and never committed.

Proofs (each re-openable before acceptance):
1. The parked slice's findings no longer occur.
   - reopen: `V src/closeout/action-lifecycle.test.ts -t "evidence commit:"` passes, with one named regression per form: QA-SD-D1's replacement occupant, QA-SD-D2's replacement after the last observation, QA-SD-D3's replacement before the first observation, QA-SD-D5's in-place edit, QA-SD-D6's replacement at the public path, and QA-SD-D7's planted staging file. Each drives the scenario through the design's seam. Each then checks that the other writer's bytes are unchanged at their path, that the lock is released, and that any error names where anything not removed sits.
   - mutant: each regression's patch reintroduces its defect, and that regression fails (RED).
2. A failure at every fallible step leaves the evidence home as it was.
   - reopen: the "evidence commit:" tests inject a failure at each step the design note lists, one test per step. After each: nothing this call created exists at action-evidence/<id> or in its staging area; report, manifest and bundle are byte-identical to before; the lock file is gone.
   - mutant: a patch that skips removing one recorded staging file makes at least one of these tests fail (RED).
3. A successful begin publishes evidence that report, manifest and bundle reference, and nothing after the commit point can fail.
   - reopen: an "evidence commit:" test runs a successful begin, then finish, through the existing lifecycle, and checks every evidence reference against the bytes at its visible path.
   - mutant: a patch that moves one fallible step after the commit point makes the step-injection test for it leave visible evidence (RED).
4. The existing lifecycle still holds.
   - reopen: `V src/closeout/action-lifecycle.test.ts` passes, with every test in the file executed.
   - mutant: n/a (regression set).
5. The ablation was run on the candidate and its result is recorded.
   - reopen: ~/.local/share/agent-private/mister-clean/action-evidence-commit-last/ablator/RECEIPT.md names the frozen head, and has one row per exact edit with only the commands that ran on that edit, each with its exit code and count. Its header row count equals its table's row count. The seat evidence beside it counts the agy session's gemini-4-neon records on raw bytes.
   - mutant: n/a (recorded review).
6. Nothing else changes, and the whole candidate passes the clean CI capsule.
   - reopen, each exits 0: `pnpm run ci:check`; `pnpm run audit:public`; `V src/closeout/inspection.test.ts -t "keeps the prospective public source tree free of private identifiers"`, with 1 passed.
   - reopen: `git diff --name-only <merge base with main> <frozen head>` lists only the files named under "What changes", this DONE list, its dispatch record, and any freeze or reopen record.
   - mutant: n/a (regression set).
7. Hosted CI `verify` is green on the tip that holds the freeze record.
   - reopen: `gh run view -R bradheitmann/mister-clean <run id> --json headSha,jobs` shows `headSha` equal to the pushed tip and `verify` concluded `success`. The non-required `charter` job may be red as NOT CHECKED.
   - mutant: n/a (hosted observation).
   - QA is dispatched only after this holds.

Out of scope (recorded obligations): finishAction's own failure paths (src/closeout/action-lifecycle.ts:1163). If the design finds the same defect there, the note names it for the next slice. Also out of scope: the CLI `prepare` fallback to CLOSE (src/cli.ts:280 and 292).

Amendment 1 (2026-12-22, after the design review and the owner's ruling; before any code). This amendment holds wherever it differs from the text above. Phase 2 (code) starts under it.

The owner's ruling B.5 (charter/owner-decisions/2026-12-22-evidence-commit-last.md) approved 1a and 2a:
- 1a: beginAction writes only the action lock and the action's evidence. Report, manifest and bundle stay byte-identical through begin, on success and on failure. finishAction records the action and its result in its one terminal transaction, deriving begin's coordination projection from the lifecycle record.
- 2a: action-evidence/<id> is a relative symlink to a private sibling directory in the same evidence home, created by mkdtemp. Creating the symlink is begin's commit point and last fallible step; it refuses any existing occupant.

The design is ~/.local/share/agent-private/mister-clean/action-evidence-commit-last/dev/DESIGN.md as reviewed by the PM (LIFECYCLE.txt, 2026-12-22). Any departure from it needs the PM's approval, recorded in LIFECYCLE.txt, before it is built. Its fallible-step list S01 to S31 is the list proof 2 injects at, as the design amends it (S11 becomes exclusive staging creation, S29 the final in-memory check, S30 the symlink publication, S31 journaled cleanup and unconditional lock release).

What changes, replacing the phase 2 list above:
- src/closeout/action-lifecycle.ts: beginAction per the design; finishAction only as far as it must project begin's action into its terminal transaction; `actionCoordination` split into a pure projection and staged evidence writes.
- src/closeout/action-lifecycle-runtime.ts: the evidence write port and its journal, staging creation, symlink publication and journaled cleanup.
- src/closeout/prepare.ts and src/closeout/native-gate-runner.ts: the write port threaded through as a value, so a partial snapshot is cleaned only from what was recorded at write time. Their behaviour is otherwise unchanged; the default port is the plain filesystem.
- src/closeout/action-lifecycle.test.ts: the "evidence commit:" tests, and the existing tests whose expectations after begin change because of 1a (no planned row in the manifest after begin; finish records the action). The report names each changed expectation with file:line.
- Other existing test files only where 1a changes an expectation after begin, each named in the report with the reason.
- src/closeout/action-lifecycle.mutants/: the patches the design lists.
- Generated outputs that the build regenerates (bin/mister-clean.js, MANIFEST.sha256, src/generated-materials.ts), when they change.

Proof 3 reads, replacing its text above:
3. A successful begin publishes evidence and persists nothing early; finish then references only visible evidence.
   - reopen: an "evidence commit:" test runs a successful begin and checks that action-evidence/<id> is a relative symlink to a sibling directory inside the evidence home and that report, manifest and bundle are byte-identical to before begin. It then runs finish through the existing lifecycle and checks every evidence reference in the final bundle against the bytes at its visible path, through the symlink. Live bundle validation accepts the result.
   - mutant: a patch that moves one fallible step after the commit point makes the step-injection test for it leave visible evidence (RED).

Proofs 1, 2 and 4 to 7 read as above. The finishAction failure paths stay out of scope except for the projection this amendment requires. Repair cycles: 1. QA attempts: 2. DEV seat: Factory Droid kimi-k3.1-pro high (the design seat); ABLATOR and QA as above, with QA's style verdict required for acceptance.

Amendment 2 (2026-12-22, after the PM's review of 324f3a1, before the freeze; no proof removed).
- charter/STATE.md may also differ, in its generated part only (between the two `charter: generated` markers). `charter check --strict` refuses a charter commit whose generated part is stale, so every dispatch and freeze commit refreshes it. The scope list above omitted it by the PM's mistake.
- An action begun by an earlier release, whose planned row and active lane are already in the manifest, is refused by finishAction before anything is written, with an error that names the cause and says to finish it with that release. This is the only behaviour added to finishAction beyond Amendment 1.
- "Their behaviour is otherwise unchanged" in Amendment 1 includes file modes, directory modes and write flags of prepare and native gate output when no journaled port is passed.

Amendment 3 (2026-12-22, after the ablation of 677e210 and before QA; no proof removed). It wins where it differs from the text above.
- The ablation judged the first frozen head, 677e210. The PM took thirteen of its fourteen removals (98fe959 to 0751307) and declined A23, which made prepare record the digest of the bytes it meant to write instead of reading the written file again. Prepare keeps reading it again, as on main. The PM approves the design departures the removals make: the write port has no `replace`, `realpath` or `lstat`, and begin reads the native gate control once.
- src/closeout/action-lifecycle.test.ts gains tests for parts of G1, G3, G4, the pre-publication check and finish's agreement check that the ablator found untested. The generated outputs are rebuilt.
- Proof 5's receipt names 677e210, the head it judged. `git diff 677e210 <frozen head> -- src` holds only those thirteen removals and those tests, plus any fix a trial forces, which the report names and the PM approves in LIFECYCLE.txt.
