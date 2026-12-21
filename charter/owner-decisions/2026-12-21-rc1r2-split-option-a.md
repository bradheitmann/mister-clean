# Owner decision 2026-12-21: split the parked mg-rc1r2-safe-defaults (option a)

## Owner's words
PO-NEON's OWNER STEERING ORDER #2, ratified by the owner on 2026-12-21: keep PR #120 (mg-atlas-repin-20261221-2) moving to completion first, then execute the option A split of the parked PR #119 (mg-rc1r2-safe-defaults):
- (a) close PR #119's combined attempt cleanly;
- (b) ship the two-line MCP AUDIT prompt default alone as its own slice, already verified across three QA passes;
- (c) open a clean successor slice that redesigns beginAction's evidence visibility, so nothing appears at action-evidence/<id> until every fallible step has succeeded. This removes QA-SD-D1 to D7 as a class.

## What this changes
- mg-rc1r2-safe-defaults closes as STOPPED_CLEAN_S5 (STATE UPDATED 12). Its branch stays on origin at 713e8f0 as history. It is not merged, and its receipts stay in the PM's records.
- mg-mcp-prompt-default-audit carries part (1) of mg-rc1r2-safe-defaults alone: both MCP prompts default `mode` to AUDIT.
- mg-action-evidence-commit-last carries part (2) as a redesign. Its guarantees:
  - no failure path removes, moves, renames or rewrites anything at or under action-evidence/<id>;
  - making evidence visible there is the last step that can fail;
  - cleanup removes only the files the call recorded at write time;
  - the lock is released on every path.
  The design note is written and reviewed before any code. QA-SD-D1, D2, D3, D5, D6 and D7 become named regression tests.
- Each new slice runs the full charter process (DONE list, dispatch, three cross-family seats, freeze, hosted verify, QA) and is a fresh slice under S1 and S5.

## Scope
mg-rc1r2-safe-defaults and its two successor slices. No stop rule changes.
