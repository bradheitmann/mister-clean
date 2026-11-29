# DONE: mg-release-7.5.3 (patch release: planning vocabulary, PlanGraph plan, and normative prose)

Slice: release Mister Clean 7.5.3 on `release/7.5.x` = `v7.5.2` + the 3 accepted planning slices already landed on `origin/release/7.5.x` (`mg-planning-vocabulary` `ca97431`, `mg-plangraph-plan` `c88f2c7`, `mg-planning-normative-prose-2` `4d495bc`) + Owner Ruling 08 record (`6a72c41`) + the `7.5.3` version bump and regenerated package artifacts, and nothing else. `main` (`c2b8fa4`) is untouched; old PR #106 (`mg-planning-scope-2`) is retired and deferred cleanly to `7.5.4` as a two-phase `bundle.ts` architectural split.

## Scope

Allowed edits:
- `package.json` (`version` `7.5.2` -> `7.5.3`)
- `SKILL.md` (front-matter `version` `7.5.2` -> `7.5.3`)
- `bin/mister-clean.js` (only if `bun run sync:cli` updates embedded version bytes)
- `MANIFEST.sha256` (regenerated deterministically under pinned `bun 1.4.0` across two identical `build:raw` builds)
- `charter/` dispatch, freeze, accept, `STATE.md`, and `COST.jsonl` records

Out of scope:
- Zero product source (`src/`) or test code edits; zero `main` changes; zero external publish/tag/npm push (owner-only publish boundary after landing on `origin/release/7.5.x`).

## Proofs (each re-openable before acceptance)

1. **Version surfaces and deterministic pinned-Bun rebuild (`7.5.3`):**
   - `package.json` `version` is `"7.5.3"`, `SKILL.md` front-matter `version` is `7.5.3`, and generated `src/generated-materials.ts` exports `PACKAGE_VERSION = "7.5.3"` (`src/skill-contract.test.ts` passes all unified version-surface assertions).
   - Two consecutive `bun run build:raw` runs under pinned `bun 1.4.0` produce byte-identical `bin/mister-clean.js` and `MANIFEST.sha256`, and `pnpm exec tsc --noEmit`, `bun run sync:cli:check`, `bun run manifest:package:check`, and `bun run audit:public` all exit `0`.
   - Reopen: `grep '"version": "7.5.3"' package.json; grep '^  version: 7.5.3$' SKILL.md; grep 'export const PACKAGE_VERSION = "7.5.3";' src/generated-materials.ts; bun run sync:cli:check; bun run manifest:package:check; bun run audit:public; pnpm exec tsc --noEmit; MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism src/skill-contract.test.ts`.
   - Mutant M1: temporarily revert `package.json` `version` to `7.5.2`; `skill-contract.test.ts` and `manifest:package:check` fail RED; restoring returns GREEN.

2. **Exact 3-slice release scope & zero unintended source drift:**
   - `git diff --name-only <dispatch>..HEAD` touches only `package.json`, `SKILL.md`, `MANIFEST.sha256`, and (if changed by `sync:cli`) `bin/mister-clean.js` — zero edits to `src/**`, `scripts/**`, or `.github/**`.
   - All 3 landed planning suites (`src/closeout/plangraph-plan.test.ts` and `src/closeout/planning.test.ts`, which cover planning vocabulary, PlanGraph plan, and normative prose) pass exit `0`.
   - Reopen: `git diff --name-only <dispatch>..HEAD` and `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism src/closeout/plangraph-plan.test.ts src/closeout/planning.test.ts`.
   - Mutant M2: temporarily revert `SKILL.md` `version` to `7.5.2`; `skill-contract.test.ts` and `manifest:package:check` fail RED; restoring returns GREEN.

3. **Hosted CI `verify` passes on the frozen head:**
   - GitHub Actions `verify` (clean capsule `ci:check`, ablation comparator self-test, campaign Rust/TS checks) completes `conclusion=success` on the frozen head commit of `release/mg-release-7.5.3`.
   - Reopen: `gh run view <run_id> -R bradheitmann/mister-clean --json headSha,status,conclusion,jobs`.
   - Mutant: n/a (external hosted CI verification cited by run ID and exact frozen head SHA).

4. **Installed `7.5.1` self-judge debt delta (`delta = 0`):**
   - Installed `~/.local/state/mister-clean-runtime/7.5.1/bin/mister-clean.js prepare --mode CLOSE` against the frozen head introduces zero new completion debt beyond baseline (`c88f2c73` / `d225c034` / `6a72c41`).
   - Reopen: recorded self-judge bundle & closeout report SHA-256 comparison (`delta=0`).
   - Mutant: n/a (baseline comparison).

5. **Charter governance & timeless `ABLATOR-ROLE-CONTRACT` verification:**
   - `charter check --strict` exits `0` on the frozen head, and the external 7-field ablation receipt conforms to `ABLATOR-ROLE-CONTRACT` (`sha256 4a94cd52`).
   - Reopen: `charter check --strict` and inspect the 7-field external ablation receipt (`<=60` lines, `0` PII).
   - Mutant M5: temporarily corrupt a line in `MANIFEST.sha256`; `manifest:package:check` fails RED; restoring returns GREEN.

After acceptance (OWNER PUBLISH BOUNDARY — NOT proofs): pushing tag `v7.5.3` on the release commit, creating the GitHub Release with the CI-verified archive, `npm publish`, and any forward-merge to `main` require explicit Owner authorization.
