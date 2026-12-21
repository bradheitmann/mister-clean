# Owner decision 2026-12-20: one bounded repair and a third QA attempt for mg-customer-test-clone-neutral

## Owner's words
PO-NEON's owner ruling on Morning Packet #3 item #6 (option 6-A, ratified by the owner on 2026-12-20, PO-NEON decision log entry dfa5011) grants one bounded S5 waiver, repair 2 and QA attempt 3, on branch mg/customer-test-clone-neutral (tip 54f98e3, PR #117), strictly scoped to closing QA-CN-D4: relative, `./` and `//` spellings of the consumer path inside the consumer's `.git` are normalized or matched before any child sees the clone, with regression tests that fail before the fix and pass after it. QA attempt 3 is an independent, cross-family, prepaid interactive seat in Window 1 of MODELS-EVALS-CLINIC; no worker renames the Rex session; DEV, ABLATOR and QA are three different seats; no metered API and no grok CLI; no Factory Droid seat while its slots are in use elsewhere; at most four glm-5.4 seats fleet-wide. Worktrees live under ~/open_protocols/mister-clean-reference/worktrees/. The landing is interim, not protected, with the four-check Zero-Leftover Closeout.

## What happened
- QA attempt 1 (Codex gpt-6.3-astra, xhigh) rejected frozen head 8b1fad2 with three low record defects; repair cycle 1 (DONE amendment 1 and a corrected ABLATOR receipt) resolved them.
- QA attempt 2 (same seat, xhigh) confirmed that repair and rejected frozen head 4cfe572 with one high defect, QA-CN-D4: src/customer-test.ts resolves `--consumer` before the scan, so a file under the consumer's own `.git` naming the consumer as passed (relative, with `./` or `//`) reached every child. Under S5 the slice went to the owner on 2026-12-20.

## Scope
This lifts the repair-cycle budget of this one slice from 1 to 2 and its QA-attempt budget from 2 to 3. It changes no stop rule and no other slice's budget. A rejection by QA attempt 3 ends the slice's work and returns it to the owner.
