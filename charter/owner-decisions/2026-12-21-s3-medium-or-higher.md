# Owner decision 2026-12-21: S3 counts only confirmed defects of severity medium or higher

## Owner's words
PO-NEON's owner ruling Q6-A (Packet 5 §15, Option 15-C, ratified by the owner on 2026-12-21; PO-NEON decisions.jsonl id MISTER-CLEAN-Q6-A-OPTION-15A-AND-15C), fleet-wide: stop rule S3 applies only to confirmed defects of severity medium or higher. ABLATOR test-gap suggestions and low-only diagnostic findings never count as S3 collisions.

## What this changes
- S3 in charter/STOP-RULES.md reads "Two findings in the same feature from two different reviewers". From 2026-12-21 a finding counts toward S3 only when it is a confirmed defect of severity medium, high or critical. An ABLATOR test gap and a low defect are recorded as obligations and never cut a feature.
- Raised by mg-atlas-repin-20261220-3: the PM's DONE amendment 2 and QA attempt 2 both counted ABLATOR test gaps toward S3. The cut already made stays (the money checks are the linked slice mg-atlas-money-checks); this ruling applies to every judgement made after it.

## Scope
Every slice in this repository, and the fleet. S1, S2 and S4 to S7 are unchanged.
