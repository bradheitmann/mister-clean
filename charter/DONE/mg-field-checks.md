# DONE: mg-field-checks (the field failures a program can recognise, as offline checks)
Base: main d5e3eb2. Plan: mister-clean-reference/plans/mg-field-checks.graph.json, Standard 2, no findings. It stays outside the repository because a plans/graph.json trips this repository's planning audit (charter/STATE.md, slice 4).

What changes: offline-scorer/field-checks.ts, its test, and one section in offline-scorer/README.md. Nothing published changes. No branch, worktree or case file is removed.

Shell: from the root of a checkout, after `pnpm install --frozen-lockfile --ignore-scripts`. `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false offline-scorer/field-checks.test.ts`.

Proofs (each re-openable before acceptance):
1. Every case file under field-evals/ has one decision in FIELD_CASES.
   - reopen: `V -t "decides every recorded case"` passes.
   - mutant: delete the CS-022 entry; that test fails.
2. Each compiled case replays its recorded failure and keeps a silent control: CS-002, CS-003, CS-004, CS-019, CS-020. CS-007 and CS-016 are not mechanical, by the owner's ruling of 2026-12-22: reading a screen or a command for them meant guessing.
   - reopen: `V -t "CS-"` passes with five tests executed.
   - mutant: make FAILED_LINE match anywhere in a line; the test of quoted failures fails.
3. More than two linked worktrees, more than five local branches, or a branch main already contains is reported with the command that fixes it.
   - reopen: `V -t "accepts the limits"` passes.
   - mutant: raise LINKED_WORKTREE_LIMIT by one inside the comparison only; that test fails.
4. The check reads Git through src/closeout/git-hardening.ts with a deadline, changes nothing, and refuses what it cannot read with exit 2.
   - reopen: `V -t "refuses what it cannot check"` passes, and `bun offline-scorer/field-checks.ts` exits 2.
   - mutant: remove the refusal of --branch without --report; that test fails.
5. Nothing published changes and the repository's own gate passes.
   - reopen: `pnpm run ci:check` exits 0, and `git diff --name-only d5e3eb2` lists only the files above and this slice's charter records.
   - mutant: n/a (regression set).

Out of scope (recorded obligations): the fourteen cases marked notMechanical stay replay work; checks of remote branches.
