# Decision 2026-11-28: Owner Clearance #3 — Final Bounded Repair Cycle 2 + QA Attempt 3 Waiver (`mg-planning-scope-2` & `mg-planning-normative-prose-2`)

- **Date:** 2026-11-28
- **Authority:** Owner Clearance #3 (drafted by Advocate, ratified verbatim by Owner on 2026-11-28; conveyed via PO-NEON Ruling 06).
- **Target Branch:** `release/7.5.x` (`main` untouched at `c2b8fa4f`).
- **Rule Scoped:** One-time waiver of `charter/STOP-RULES.md` `S1` (1 repair cycle cap) and `S5` (stop after 2nd QA rejection) — `charter/STOP-RULES.md` itself is NOT modified.

## Authorized Scope (Strictly Bounded — Final Attempt)
1. **`mg-planning-scope-2` (PR #106, from `8e6b8dae`):**
   - Close the full structural-preflight-before-`FilePort`-I/O class across `src/closeout/bundle.ts:213-353` (auditing every structural check in `validatePlanning` while preserving intended `rootsDisagree` behavior) + regression tests in `src/closeout/bundle.test.ts` (zero added comments).
2. **`mg-planning-normative-prose-2` (PR #107, from `3222a403`):**
   - Add the in-column over-indented opener fixture to Proof 6 in `src/closeout/planning.test.ts` (zero runtime edits to `src/closeout/planning-analysis/policy.ts`) so DONE Proof 6 Mutant B kills `0/1/0`.
3. **Mandatory Gates:**
   - Trial-backed distinct-session `LLM-ABLATOR` receipt (`>=3` named failed deletion/consolidation trials before any `NO-OP`).
   - Fresh cross-family `GPT-6.2-Sol` QA Attempt 3 (final attempt).
   - Centralized `niwaki-PM` Linux gate + hosted CI `verify` GREEN + installed `7.5.1` self-judge (`c88f2c73` and `d225c034`).
   - Record real `charter/COST.jsonl` rows on landing.
4. **Hard Stop:** If either PR #106 or PR #107 fails QA Attempt 3, HARD STOP immediately on the failing slice with zero further edits.
