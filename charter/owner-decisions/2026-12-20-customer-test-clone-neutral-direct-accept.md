# Owner decision 2026-12-20: mg-customer-test-clone-neutral lands as is

## Owner's words
PO-NEON's owner decision on Table C item #2 (option 2-A, drafted by the advocate and ratified by the owner on 2026-12-20): direct accept of mg-customer-test-clone-neutral at frozen head bc03d4a (freeze record f887f20, PR #117) as is, interim, not protected. QA-CN-D5, QA-CN-D6, QA-CN-D7 and the missing direct assertion for the resolve(consumer) spelling are carried as tracked low obligations.

## What this records
- QA attempt 3 (Codex gpt-6.3-astra, xhigh) rejected bc03d4a with three low defects and no high or critical one; QA-CN-D4, the reason for the option 6-A waiver, is resolved by its own account. Under S5 the slice went to the owner, and this is the owner's decision.
- qa/mg-customer-test-clone-neutral/receipt.json is that receipt, unchanged: its verdict stays `rejected`. charter's gate records an acceptance only from an accepted receipt, so charter/.dispatch/mg-customer-test-clone-neutral.json is not marked accepted and `charter land-check` refuses this merge. The acceptance lives in this file and in charter/STATE.md.
- The frozen bytes were verified before the merge: `charter receipt --verify-tree` matched manifest 2b5d21a6980961414ec4a0fd07d3774db454cfb6b35b6e40c96512005961b34a at bc03d4a.

## Obligations carried (low, next bounded slice that touches src/customer-test.ts or src/cli.ts)
- QA-CN-D5: src/cli.ts:480 reports ENOENT for a missing `--focus` directory before the absolute-path refusal of a relative `--consumer` (exit 2, no clone, no child).
- QA-CN-D6: the ABLATOR repair-2 receipt counts one rejection since the last accepted commit; there were two.
- QA-CN-D7: the same receipt calls clone-reflog.patch and clone-neutral-silent.patch byte-identical to main; both are new in this slice.
- Q2 gap (QA attempt 3 review, line 30): with resolve(consumer) removed from the needles the five spelling tests stay green; a direct assertion for that spelling is owed.
- Also owed from the ABLATOR: a named test driving a no-op `reflog expire` that expects exit 2 naming .git/logs/HEAD.

## Scope
This decision lands this one slice. It changes no stop rule and no other slice's budget.
