# Owner decision 2026-12-22: mg-action-evidence-commit-last commits at finish and publishes evidence by an atomic symlink (1a and 2a)

## Owner's words
PO-NEON's OWNER RULING B.5, ratified by the owner on 2026-12-21 (23:48 MT), on the design gate of mg-action-evidence-commit-last:
- 1a approved: commit report, manifest and bundle at finish. Begin stops rewriting them, so nothing is persisted early.
- 2a approved: publish action-evidence/<id> through an atomic relative symlink at the final commit point, so nothing is visible before every fallible step has succeeded.
Record the ruling, amend the DONE list as needed, and proceed to the code phase.

## What this changes
- beginAction writes only the action lock and the action's evidence. Report, manifest and bundle stay byte-identical through begin, on success and on failure. Between begin and finish, the lock and the action's lifecycle record are what show an action in progress; the manifest no longer carries a "planned" row for it.
- finishAction records the action and its result in its one terminal transaction, deriving begin's coordination projection from the lifecycle record.
- action-evidence/<id> is a relative symlink to a private sibling directory in the same evidence home. The symlink is created last, and its creation refuses any existing occupant.
- No record field changes. Readers that expected a planned row right after begin change with this slice, and the slice's tests say so.

## Why
The design note (agent-private/mister-clean/action-evidence-commit-last/dev/DESIGN.md, reviewed by the PM on 2026-12-22) showed that on the base, beginAction's transaction checks the new bundle against evidence at its final path and can still fail afterwards, that finishAction requires the planned row, and that three files plus a directory have no atomic commit. Without these two changes the guarantee in charter/owner-decisions/2026-12-21-rc1r2-split-option-a.md part (c) cannot hold.

## Scope
mg-action-evidence-commit-last. finishAction's own failure paths stay a recorded obligation for a later slice. No stop rule changes.
