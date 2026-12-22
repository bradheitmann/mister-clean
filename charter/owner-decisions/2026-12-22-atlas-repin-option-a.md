# Owner decision 2026-12-22: close PR #120 and re-pin model-atlas without a README reader (option a)

## Owner's words
PO-NEON's OWNER RULING B.5, ratified by the owner on 2026-12-21 (23:48 MT): for PR #120 (mg-atlas-repin-20261221-2, frozen head 78d89e1), option A is approved. Record the owner decision, close PR #120 with a pointer to it, and dispatch a pure mg-atlas-repin-20261221-4 against the landed model-atlas 6d7f4ed (sha256 d46184ab5d580ce348e0cc176924aea7638eff42c0be931e3a2517b373a6e33c) with no README reader. Queue a separate derive-don't-parse README pin-lines slice that carries QA-AT-D1 to D10 as regression inputs.

## What this changes
- mg-atlas-repin-20261221-2 closes as STOPPED_CLEAN_S5 (STATE UPDATED 14). Its branch stays on origin at c276ffd as history. It is not merged.
- mg-atlas-repin-20261221-4 moves the model-atlas customer test to export 2026.12.21-4 (model-atlas main 6d7f4ed, file exports/model-atlas.export-2026.12.21-4.json). It is a re-pin only. The README's pin lines are edited by hand, and no test reads the README.
- A later slice makes the README's pin lines derived from registry-join.json rather than parsed from Markdown. It carries QA-AT-D1 to D10 of mg-atlas-repin-20261221-2 as regression inputs, and that slice's ABLATOR r2 gaps G1 to G16 as obligations.
- Each new slice runs the full charter process and is a fresh slice under S1 and S5.

## Scope
mg-atlas-repin-20261221-2 and its two successors. No stop rule changes.
