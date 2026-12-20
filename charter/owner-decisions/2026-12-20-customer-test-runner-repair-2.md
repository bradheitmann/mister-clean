# Owner decision 2026-12-20: one bounded repair and a third QA attempt for mg-customer-test-runner

## Owner's words
PO-NEON's Owner Consolidated Order of 2026-12-20 (Order E item 4, option 4-A, drafted by the owner's advocate and ratified by the owner on 2026-12-20) grants a single-slice waiver of S1 and S5 for one bounded repair of mg/customer-test-runner: DONE amendment 2, a rebase onto main 2f725e6, and a third QA attempt on an interactive TUI seat that is not the grok CLI and is independent of the DEV seat in model and reasoning level. Each customer test runs inside a fresh temporary clone of the consumer's main and never uses the real consumer as its working directory; a whole-tree digest of the real consumer, including `.git` and gitignored paths, is checked before and after; a transient write into the real consumer by absolute path, created and deleted within one run, is recorded as a limitation beside the setsid one; hosted CI and the four-check Zero-Leftover Closeout Gate are verified; the landing is interim, not protected. If QA attempt 3 rejects, the slice stops. The same order records Owner Fact #11: the grok CLI is never used, directly or otherwise, except through droid where a Grok model is needed.

## What happened
- QA attempt 1 (pi, deepseek/deepseek-v4.1-flash, thinking max) rejected frozen head e2c96a4; repair cycle 1 (DONE amendment 1) fixed D1 to D6.
- QA attempt 2 (same seat family, thinking max) rejected frozen head 2689886 with one high defect, QA-CT-D7: the `git status --porcelain` comparison let a child write into the consumer's `.git`, write to a gitignored path, and create and delete a file within one run. Under S5 the slice was held for the owner on 2026-12-16.

## How the order is carried out
- The branch is already pushed and force-push is barred, so main 2f725e6 is merged into the branch instead of rebasing it; the resulting tree is the same.
- DONE amendment 2 states the clone, the digest and the recorded limitation, and adds the tests and mutants that hold them to proof 4.

## Scope
This lifts the repair-cycle budget of this one slice from 1 to 2 and its QA-attempt budget from 2 to 3. It changes no stop rule and no other slice's budget. A rejection by QA attempt 3 ends the slice's work and returns it to the owner.
