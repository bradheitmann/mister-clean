# DONE: mg-mcp-prompt-default-audit (both MCP prompts default to read-only AUDIT)
Slice: part (b) of the owner's decision charter/owner-decisions/2026-12-21-rc1r2-split-option-a.md (OWNER STEERING ORDER #2, relayed by PO-NEON). src/server.ts registers two MCP prompts, `mister_clean_closeout` (line 459) and `mister_clean_orchestration_goal` (line 489). The `mode` argument of each defaults to "CLOSE", the mutating mode, so a client that omits `mode` is told to close the repository. This was part (1) of the parked mg-rc1r2-safe-defaults (PR #119, closed), whose QA attempts 1 to 3 each confirmed the AUDIT default and its mutant. Here it ships alone. The evidence-directory part is the separate slice mg-action-evidence-commit-last.

What changes:
- src/server.ts: in the argsSchema of `mister_clean_closeout` and of `mister_clean_orchestration_goal`, `mode` defaults to "AUDIT". The enum, titles, descriptions and prompt texts are unchanged. Nothing else in the file changes.
- src/server.test.ts: tests whose titles start with "prompt default:", each calling the prompt through the MCP client as the existing prompt tests do:
  - `mister_clean_closeout` called without `mode` returns text containing "in AUDIT mode" and not "in CLOSE mode";
  - `mister_clean_orchestration_goal` called without `mode` returns text containing "in `AUDIT` mode" and not "in `CLOSE` mode";
  - for each prompt and each of the five modes given explicitly, the text names that mode: "in <MODE> mode" for the first prompt, "in `<MODE>` mode" for the second. That is ten tests, or one test per prompt that checks all five and names the failing mode.
- src/server.mutants/prompt-default-close.patch: a patch to src/server.ts that restores "CLOSE" as both defaults.
- Generated outputs that the build regenerates from these sources (bin/mister-clean.js, MANIFEST.sha256, src/generated-materials.ts), when they change.
- Nothing else.

Base: main b568c5a (Charter pinned to e93d71af88f39659f23b10916b86f8d32945e357). Repair cycles: 1. QA attempts: 2. Review families: 3. The seats follow the owner's condition of 2026-12-15 and Owner Facts #13, #19 and #25:
- DEV: opencode on the Z.ai Coding Plan, glm-5.4 at variant high.
- ABLATOR: agy gemini-4-neon at effort high, with `--settings '{"useG1Credits":false}'`. The ablator works blind.
- QA: Codex gpt-6.3-astra at xhigh through teamclaude --no-mitm.

Each seat runs in a labelled block in Window 1 of MODELS-EVALS-CLINIC, which no seat renames. Each seat's identity and level are read from its own session log. Worktree: ~/open_protocols/mister-clean-reference/worktrees/mcp-prompt-default-audit. Stop rule S3 counts only confirmed defects of medium or higher.

Shell:
- Every reopen and mutant runs from the root of a checkout of the frozen head as `nice -n 15 bash --noprofile --norc -e -o pipefail -c '<command>'`. `~/.local/share/mise/installs/bun/1.4.0/bin` comes first on PATH, and `pnpm install --frozen-lockfile --ignore-scripts` and `bun run build:materials` run first.
- `V` stands for `MISTER_CLEAN_SOURCE_DEVELOPMENT=1 node ./node_modules/vitest/vitest.mjs run --allowOnly=false --no-file-parallelism --maxWorkers=1 --testTimeout=120000`.
- A source mutant is applied with `git apply` to a scratch copy of the frozen head and never committed.

Proofs (each re-openable before acceptance):
1. Both MCP prompts default to AUDIT.
   - reopen: `V src/server.test.ts -t "prompt default:"` runs at least four tests, all passing, among them both omitted-mode tests.
   - mutant: apply src/server.mutants/prompt-default-close.patch. `V src/server.test.ts -t "prompt default:"` then fails both omitted-mode tests (RED), and each explicit-mode test still passes.
2. Every explicit mode is still rendered as given, and the server suite passes whole.
   - reopen: `V src/server.test.ts` passes, with every test in the file executed (the existing prompt tests included).
   - mutant: in a scratch copy, change src/server.ts so that the closeout prompt ignores an explicit `mode` and always renders AUDIT. The explicit-mode tests of `mister_clean_closeout` fail (RED).
3. The ablation was run on the candidate and its result is recorded.
   - reopen: ~/.local/share/agent-private/mister-clean/mcp-prompt-default-audit/ablator/RECEIPT.md names the frozen head, and has one row per exact edit with only the commands that ran on that edit, each with its exit code and count. Its header row count equals its table's row count. The seat evidence beside it shows the agy session on gemini-4-neon.
   - mutant: n/a (recorded review).
4. Nothing else changes, and the whole candidate passes the clean CI capsule.
   - reopen, each exits 0: `pnpm run ci:check`; `pnpm run audit:public`; `V src/closeout/inspection.test.ts -t "keeps the prospective public source tree free of private identifiers"`, with 1 passed.
   - reopen: `git diff --name-only b568c5a <frozen head>` lists only the files named under "What changes", this DONE list, its dispatch record, and any freeze or reopen record.
   - mutant: n/a (regression set).
5. Hosted CI `verify` is green on the tip that holds the freeze record.
   - reopen: `gh run view -R bradheitmann/mister-clean <run id> --json headSha,jobs` shows `headSha` equal to the pushed tip and `verify` concluded `success`. The non-required `charter` job may be red as NOT CHECKED.
   - mutant: n/a (hosted observation).
   - QA is dispatched only after this holds.

Out of scope (recorded obligations): the CLI `prepare` fallback to CLOSE (src/cli.ts:280 and 292); the evidence-directory redesign (mg-action-evidence-commit-last).

Amendment 1 (2026-12-22, a seat change only; not a repair cycle, and no proof is added or removed): the DEV seat, opencode zai-coding-plan glm-5.4 high, stopped mid-slice on the Z.ai Coding Plan's weekly quota (HTTP 429 provider.quota, reset 2026-12-23 02:37:30). PO-NEON's fleet quota guardrail then forbade new Z.ai lanes until the reset. Before the stop, DEV committed 983a852 (tests), edc76ba (the AUDIT default) and 40d49ba (the regenerated manifest), and left src/server.mutants/prompt-default-close.patch uncommitted.

DEV continues on Factory Droid with kimi-k3.1-pro at reasoning effort high (settings ~/.local/share/agent-private/po-neon/contracts/droid-kimi-k3.1-pro.json, a prepaid seat under Owner Fact #13). The continuing seat checks the inherited commits against this DONE list, finishes the remaining work, and runs every proof. The author models are glm-5.4 and kimi-k3.1-pro, two families. The ABLATOR (gemini-4-neon) and QA (gpt-6.3-astra) are each of a third and fourth family, so every pair of seats stays cross-family.

Amendment 2 (2026-12-22, repair cycle 1 of 1, after QA attempt 1). This amendment holds wherever it differs from the text above, and no proof is added or removed.

QA attempt 1 accepted 87aca5d on every proof. Its style verdict under the pinned rubric (6324c7fd, required for acceptance by Charter e93d71af) was revise, 0.808 (97/120) with no gate failed. Its no answers:
- C19.3: the test's mode list is a hand-written second copy of the server's enum, and a mode can be dropped from it with no test failing.
- C11.2: the new helper exists, but two earlier prompt tests still repeat the request and text extraction.
- C35.1 to C35.3: the helper reads only the first prompt message without saying so. A second message would pass unseen, and the test names claim "never CLOSE".
- C38.2: the commit that changes the default does not record why CLOSE was the default or what stays uncertain.

The repair, within the same files:
- src/server.ts declares the five prompt modes once, as an exported constant that both prompts' `z.enum` use. The two defaults stay "AUDIT". Nothing else in the file changes.
- src/server.test.ts imports that constant for its explicit-mode tests, so the test list is derived from the server rather than copied. Every prompt test in the file, the two earlier ones included, reads text through one helper. The helper asserts that the prompt returns exactly one text message, and fails naming what it got otherwise. The omitted-mode test titles state what they check ("reads in AUDIT mode, not in CLOSE mode").
- src/server.mutants/prompt-default-close.patch is regenerated so that it applies to the repaired head and still restores "CLOSE" as both defaults.
- The commit that carries the repair has a body. It records the earlier CLOSE default as the mutating mode chosen when the prompts were introduced, the AUDIT default as the read-only one, and the remaining uncertainty: templates/orchestration-goal.md still speaks of mutating work and is out of scope.
- Generated outputs that the build regenerates (bin/mister-clean.js, MANIFEST.sha256, src/generated-materials.ts), when they change.

Proofs 1, 2 and 4 read as above, on the repaired head. QA attempt 2 judges both the proofs and a charter.style-verdict/1, which must pass for acceptance, written to qa2/style.json. QA attempt 2 is the last attempt before stop rule S5, and it is dispatched only after hosted CI `verify` is green on the exact tip that holds the new freeze record.
