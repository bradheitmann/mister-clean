# Customer tests

Tests this repository keeps against artifacts other repositories publish, in the `customer-test/1` format (`project/planning/BATTERY-RUNNER-PLAN.md`). Each test consumes a pinned, published artifact by version and sha256, never a live dependency on another repository, and carries fail-without mutants.

| Test | Focus | What this repository needs | Artifact |
|---|---|---|---|
| `model-atlas/registry-join` | the model-facts registry | Field-evaluation records cite registry records as `<id>@<export_version>` and agent cards bind a reasoning level: the export must keep its schema, give ref-safe unique record ids, and state each card's reasoning levels as a fact (a value or an explicit unknown). | `model-atlas.export/2` 2026.12.21-2 |

Run one: `bun customer-tests/model-atlas/registry-join.ts customer-tests/model-atlas/fixtures/model-atlas.export-2026.12.21-2.json <sha256>`.

The vendored export is redistributed here with its publisher's clearance (2026-11-01): its private-source entries are generic, hashed stubs by design.

Pin history: 2026.11.01-2 (2026-11-01) → 2026.11.02-3 (2026-11-02) → 2026.11.03-1 (2026-11-03; deepseek-flash re-identified as deepseek-v4.1-flash) → 2026.12.16-2 (2026-12-16; 2026.12.16-1 was an intermediate pin and is skipped) → 2026.12.20-3 (2026-12-20; schema `model-atlas.export/2`, which adds route tariff money; 2026.12.20-1 and 2026.12.20-2 were intermediate pins and are skipped) → 2026.12.21-2 (2026-12-21, current in the publisher's PINS.tsv; schema `model-atlas.export/2`, the same as 2026.12.20-3; a route's `is_free` derived from its price now carries kind assumed; 2026.12.21-1 was an intermediate pin and is skipped). The publisher cleared vendoring any version in its PINS.tsv byte for byte. The old fixture stays in `fixtures/` as history; only the manifest's pin is tested.
