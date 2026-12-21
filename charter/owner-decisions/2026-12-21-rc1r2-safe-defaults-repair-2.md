# Owner decision 2026-12-21: mg-rc1r2-safe-defaults gets one more repair cycle and QA attempt 3

## Owner's words
Owner Overnight Approval item 2 (owner direct 2026-12-21 04:58 MT, advocate-drafted, owner-ratified; PO-NEON decisions.jsonl id overnight-rc2-advance-approvals-20261221, commit 2d1b1bc): "At most 1 additional bounded repair cycle (Attempt 3 max) on Track 1, Track 3 (holden-mcp), or Track 5b (mister-clean) with strict Option 15-C (zero waivers on Medium/High)". PO-NEON applied it to this slice on 2026-12-21 after QA attempt 2; this file is the agent transcription.

## What this waives
- Stop rule S5 for this one slice: QA attempt 2 rejected 408be8c (QA-SD-D2 and QA-SD-D3, high: the late-failure cleanup can still recursively delete a directory another writer put at action-evidence/<id>, at two timings around its identity reads). This decision allows repair cycle 2 and QA attempt 3. There is no attempt 4: a third rejection, or any open medium or higher defect, ends the slice for the owner.
- Nothing else: S3 still counts confirmed defects of medium or higher only (2026-12-21-s3-medium-or-higher.md); no medium or high defect may be waived.

## Direction for the repair (PO-NEON)
The failure path never recursively deletes action-evidence/<id>. Incomplete work lives in a unique per-call staging directory; action-evidence/<id> holds the published evidence only after the last fallible step; any removal of the evidence directory is a non-recursive rmdir that succeeds only when it is empty. A normal late failure must still clean up, and both QA attempt 2 replacement timings (qa2/preservation.patch) must keep the other writer's bytes.
