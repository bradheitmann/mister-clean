# State — mister-clean release/7.5.x — 2026-11-28 (clean restack base on release/7.5.x; main's STATE is the handoff for main)
- HEAD: d225c03490e9684f2e8fb32a9ca00366f8039f2b on branch release/7.5.x, recorded 2026-11-28T18:16:00Z
- Dirty files: none at d225c03.
- Last-green: see "Exact last-green command(s)" below.

QUEUED FOR 7.5.3 (owner 2026-11-27 + PO-NEON Ruling 01, Captain-approved & owner-ratified 2026-11-28):
- Restack directly onto clean `release/7.5.x` (`d225c034`, zero `scope` or `prose` residue, empty `src/closeout/bundle-runtime.ts` diff):
  1. `mg-planning-vocabulary`: last-word rule for state-like keys; `RETIRED` is archived (scope #3, #6).
  2. `mg-plangraph-plan`: structural plangraph plan recognition + resolved Proof 8 built-CLI capsule verification (scope #7b).
- Re-scope as two fresh bounded slices targeting `gpt-qa-3`'s 4 root causes (Hashimoto `#6` fix-the-class):
  3. Fresh `mg-planning-scope` (fail-closed canonical/lane unreadable discovery + preflight census root-set gate before live I/O).
  4. Fresh `mg-planning-normative-prose` (normalize/reject formatted & Unicode score-shaped structured review values + column-aware list-item fence ownership).
- Then `mg-release-7.5.3` and forward merge into `main`.

Proven (with the proof names):
- RELEASE LINE 7.5.x: mg-release-7.5.2 ACCEPTED (charter lifecycle from dispatch: DONE ea3efe07, frozen 1d06f2a manifest a9868bb8, cross-family receipt by CH/QA xiaomi/mimo-v2.6-flash, receipt --verify-tree matched, gate --accept). 7.5.2 = v7.5.1 + owner decision 2fb1d17 + c8b2663 (source_refs byte order) + 31ec5dd (runner findings byte order) + the version bump. Proof 3: installed 7.5.1 prepare exits 2 with "discovery.source_refs is not in canonical path order" on a mixed-case fixture; the candidate exits 0. Hosted CI verify passed (run 42153763715). The master-gate work on main (S0, S1, S1b) is NOT in this line.
- Judge census of main with the installed 7.4.0 (frozen clone, 2026-11-04): planning, github-actions, repository-boundaries and public-safety PASS; semantic debt went 3 → 1 today: SEM-STATE-8CF757A62803 and SEM-STATE-C6FB0796C5F5 retired by #73 (sealed segments); SEM-EXECUTABLE-CBB67799E249 is paid by an independent signed attestation on the release commit.
- SEM-EXECUTABLE attestation pipeline (frozen 24954d2): plan by the 7.4.0 judge, raw observations, independent judgment and Ed25519 signature by MC/QA with the Doppler-held key, `semantic verify` → attested_satisfied; one-character binding mutant → verification_debt. Evidence private; runbook kept with it.
- Merged today, each with DONE list first, mutants RED, second- or third-family QA on the exact tip and hosted CI green: #64 retirement rulings in bundles, #65 bounded intake, #66 language-policy audit, #68 customer-test pin, #69 retirement authority (red-team finding from PM-ODIN), #70 INTENT and COMMON-STANDARD ratified, #71 attestation trust in Doppler, #72 odin key incident record, #67 release scripts to strict TS, #73 sealed segments, #74 language-policy root debts, #75 attestation signer, #76 executable-surface native routes.
- Release 7.4.0 (a1f39ebb, tag v7.4.0, verified archive on the GitHub release).
- Release 7.5.0 (1471d57, tag v7.5.0, CI tag run verify green, verified archive and receipt on the GitHub release; installed at ~/.claude/skills/mister-clean, attest pass). 7.5.0 is the judge for 7.5.1.
- Installed 7.5.0 prepare (CLOSE) on the 7.5.1 commit a75da86: zero completion debts; all three native gates passed (node:.:ci-check under its declared 40-minute budget, both cargo gates); SEM-EXECUTABLE attested_satisfied (MC/QA signature, run sem-exec-20261105-4).
- Field-evals: the 2026-10-31 window; RC-001, RC-002 (see reports).
- Charter: pinned cf05eb5 (fleet pin) in CI (#80) and in the local hooks; SPEC unchanged.
- Branch claude/tender-galileo-fuwg10 (unreleased, no version bump): c8b2663 gate-source-ref-byte-order (discovery source refs in UTF-8 byte order) and runner-findings-byte-order (runner-safety findings in UTF-8 byte order; native-gates.ts has no localeCompare left); each RED on its base, GREEN after; focused native-gate vitest, tsc, generated:check and generated:postbuild:check green.
Not proven / known gaps:
- Slice Zero: `proven_on` is EMPTY. The owner-authorized final repair was rejected by MC/QA (charter/owner-decisions/2026-11-04-s5-slice-zero.md); redesign with the owner, starting from a written threat model of every field an adversary can flip. Work preserved at tag archive/feat/slice-zero-eval-case.
- Local full suite on this host: not a gate (charter/owner-decisions/2026-11-04-s6-evidence-is-hosted-ci.md). Three capsule tests fail locally because the host's pnpm 12 downloads pnpm 11.0.3 into each fresh capsule at the network's current speed (O-LOCAL-CAPSULE-1).
- Obligations for 7.6.0 (none is a judge debt on 7.5.0):
  - O-PUBSAFE-1: public-safety credential rules from PM-ODIN (secret/token assignment with the dotted-identifier exemption, bearer token, URI credential); odin replays its four probe lines.
  - O-RELEASE-CLOSURE-1: `deploy`, `pack:check`, `prepack` are reached by no workflow step.
  - O-CAPSULE-NOTES-1: 26 static script notes remain behind the opaque `ci:check` capsule (the detector does not read the capsule's internal matrix).
  - O-ATTEST-INSPECT-1: package `attest-inspect` with a test proving no secret byte reaches its output.
  - O-SUITE-LEASE-1 (full suites refuse to overlap), O-LOAD-1 (timing tests report contention), O-LOCAL-CAPSULE-1.
  - O-STD-TITLE-1: COMMON-STANDARD title at its next substantive revision.
  - Carried: O-GATE-SNAPSHOT-1, O-TMP-1, O-PS-PROV-2/3, O-GEN-MERGE-1, O-TOOLCHAIN-2, O-STD-1..5, O-PLAN-1, O-RET-2, O-PERF-2, O-CENSUS-1, O-ABL-1, O-R18-2, O-FE1-SCHEMA, O-DATA-1, O-CI-PIN-1.
  - O-GATE-SNAPSHOT-PERF-1: each gate snapshot spawns ~3 git processes per tracked file; ~2.7 min per gate on a 10,896-file repo; prepare on that repository (a private multi-workspace monorepo) ≈4.5–5 h.
Exact last-green command(s):
- on claude/tender-galileo-fuwg10: `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --testTimeout=120000 src/closeout/native-gate-runner-finding-order.test.ts src/closeout/native-gate-source-ref-order.test.ts src/closeout/native-gates.test.ts`: 29 passed
- hosted CI verify, dependency-audit and charter on the exact tips of #67, #69–#76 and on main 7080cde: success
- `node ~/.claude/skills/mister-clean/bin/mister-clean.js audit {planning,github-actions,repository-boundaries} . --json` on 7080cde: pass
- charter check --strict (charter cf05eb5) on this candidate: ok
Exact last-red command(s) and why:
- same vitest command on c8b2663 bytes for native-gate-runner-finding-order.test.ts: RED (localeCompare put alpha.test.ts before Zeta.test.ts); fixed on this branch.
- MC/QA final Slice Zero QA on 8e80c3c0: REJECTED (strict validation accepts a subject-role/outcome flip and an invalid second publisher citation).
- local `pnpm run test:node` under host load 50–130: timing failures (indeterminate under load; not a gate).
Next three bounded items (in order; for this release line):
1. Restack `mg-planning-vocabulary` and `mg-plangraph-plan` cleanly onto `release/7.5.x` (`d225c034`), surgical `LLM-ABLATOR`, Linux gate, cross-family QA delta, freeze, accept, merge.
2. Fresh bounded re-scopes of `mg-planning-scope` and `mg-planning-normative-prose` addressing `gpt-qa-3`'s 4 root causes by class.
3. `mg-release-7.5.3` and forward merge into `main`.
Open owner decisions:
- O1: 7.5.3 reaches the Macs through npm publish (the owner's login) or through lang-guard's bootstrap lock pinning the GitHub release archive by URL and sha256 (owner ruling).
- O2: remediation_status stays fail-closed unless the owner names it a supported field (mg-planning-vocabulary pins fail-closed).
- O3: plangraph node lifecycle vocabulary and node_type mapping, answered by installed planctl facts in `mg-plangraph-plan`.
