# workflow-core 0.39.0: fixes from the trimble-app runs

## Interview

Why: The trimble-app runs of today lost time on the same problems. The plan from plan mode needed a retrofit, and each run asked about the sandbox again. Success: a new run in plan mode needs no retrofit. A run with the checks outside the sandbox asks no sandbox question again.

Approach: Part 1 A: a `PreToolUse` hook on `ExitPlanMode` runs the plan check and denies one time. Part 2 A: with `checks.sandbox: false`, the main session runs each `next` call outside the sandbox. All 5 parts of the work list ship in 0.39.0.

Q: Move the race of user changes, the test folder and the spec text to 0.40.0? — A: No, do all parts in 0.39.0.

Q: With `checks.sandbox: false`, where does the implementer run its own `red` call? — A: In the sandbox. If `red` cannot load, the implementer reports it, and `next` runs `red` outside.

Q: With no `checks.sandbox` key, what does the environment ask do? — A: It offers to run `next` outside for the run. Then it prints the config line; the main session writes it after a yes.

Q: When does the `ExitPlanMode` hook check the plan? — A: Only with a config. It denies a plan one time; a second call with the same plan passes.

Q: Which agents count in the `Agents:` line? — A: All subagents that stop while the run is open, keyed by the agent ID. The line shows the tokens, the output tokens and the time.

Q: A step file is not in the diff and does not exist on disk. What does `next` do? — A: It asks the `plan` question, with no fix round. A file that exists and has no change still uses a round.

Q: What must the Size estimate part have? — A: A number with the word "lines".

Q: How does the report show the pre-existing failures? — A: The `Tests:` point names the checks with their counts.

Q: The user asks for a change while a planner or an implementer runs. What does the main session do? — A: It saves the change with `state request -` and does not send it to the agent.

Q: How does the review show a new test file in a folder with no tests? — A: As a fact in the reviewer prompt. The reviewer judges it.

Q: Where does the text about the unit spec file go? — A: In the spec ask and in the README.

## Units, repos and files

Unit `app`, repo `.` (root `/Users/oleksandrbilyi/Projects/claude-plugins`):

- `plugins/workflow-core/scripts/plan-hook.mjs` (new)
- `plugins/workflow-core/templates/plan.md` (new)
- `plugins/workflow-core/scripts/lib/test-folders.mjs` (new)
- `plugins/workflow-core/tests/v0390-fixes.test.mjs` (new)
- `plugins/workflow-core/hooks/hooks.json`
- `plugins/workflow-core/scripts/lib/plan.mjs`
- `plugins/workflow-core/scripts/lib/report.mjs`
- `plugins/workflow-core/scripts/lib/config.mjs`
- `plugins/workflow-core/scripts/lib/next.mjs`
- `plugins/workflow-core/scripts/lib/next-review.mjs`
- `plugins/workflow-core/scripts/lib/next-close.mjs`
- `plugins/workflow-core/scripts/lib/summary.mjs`
- `plugins/workflow-core/scripts/agent-hook.mjs`
- `plugins/workflow-core/scripts/wc.mjs`
- `plugins/workflow-core/commands/init.md`
- `plugins/workflow-core/skills/feature-workflow/SKILL.md`
- `plugins/workflow-core/templates/prompts/reviewer.md`
- `plugins/workflow-core/README.md`
- `plugins/workflow-core/docs/reference.md`
- `plugins/workflow-core/CHANGELOG.md`
- `plugins/workflow-core/.claude-plugin/plugin.json`
- `.claude-plugin/marketplace.json`

## No-code option

none. Claude Code has no setting that loads a skill in plan mode. The sandbox has no rule that the script can read. The other parts are script defects.

## Reference implementation

- Hook: `plugins/workflow-core/scripts/agent-hook.mjs`. The new `plan-hook.mjs` copies its structure: read stdin, `findRoot`, `loadConfig`, return with no output when there is no config, print one `hookSpecificOutput` JSON.
- Review fact: `duplicates` in `plugins/workflow-core/scripts/lib/duplicates.mjs` and its line in `renderFacts` of `plugins/workflow-core/scripts/lib/next-review.mjs`.
- Release tests: `plugins/workflow-core/tests/v0370-fixes.test.mjs` (names `A1: …`, `createProject`, `runScript`, `wc` of `plugins/workflow-core/tests/helpers.mjs`, `begin`/`impl`/`review` of `plugins/workflow-core/tests/next-helpers.mjs`).

## Steps

- S1 Add the tests of A1 to A20 and the stubs that they import. Name each test `A<n>: …`.
  Files: `plugins/workflow-core/tests/v0390-fixes.test.mjs`
- S2 Plan check. In `checkPlan`, remove the backtick spans from a line before the test for the "new" or "create" marker. Then a file name with `create` marks no other path. Require `<number> lines` in the Size estimate part. Export `pathExists`. In `renderPlanCheck`, add the path of the new template `plugins/workflow-core/templates/plan.md` to the `NEXT:` line. In `report.mjs`, `estimateOf` takes the number before "lines", else the first number.
  Files: `plugins/workflow-core/scripts/lib/plan.mjs`, `plugins/workflow-core/scripts/lib/report.mjs`
- S3 Plan mode. Add `templates/plan.md` (new): the parts that `checkPlan` reads, with a short placeholder in each. Add `scripts/plan-hook.mjs` (new): on `PreToolUse` of `ExitPlanMode`, run `checkPlan` on `tool_input.plan`. If the plan fails and its sha1 is not the last denied sha1 in the state dir, save the sha1 and deny. The reason lists the problems, names `workflow-core:feature-workflow`, the template path, and says that a second call passes. Register the hook in `hooks.json`.
  Files: `plugins/workflow-core/templates/plan.md`, `plugins/workflow-core/scripts/plan-hook.mjs`, `plugins/workflow-core/hooks/hooks.json`
- S4 Config. Add the optional object `checks` with the boolean `sandbox` to `normalizeConfig`, with the error `checks.sandbox must be a boolean`.
  Files: `plugins/workflow-core/scripts/lib/config.mjs`
- S5 Sandbox in `next`. The sandbox is off for the run when `config.checks.sandbox` is `false` or `run.sandboxOff` is true. Then the first output of the run has a `SANDBOX:` line. The line says: run every `next` outside the sandbox, and tell the user one time. Set `run.sandboxNoted`, so that later outputs have no such line. In `sandboxNotes`, tell the implementer to run `red` in the sandbox. If `red` cannot load, the implementer reports it, and `next` runs `red` outside. At the `environment` ask of a run with no key, "continue" sets `run.sandboxOff`. The next output prints the `"checks": { "sandbox": false }` line, to add to `.claude/workflow.config.json` only after the user agrees.
  Files: `plugins/workflow-core/scripts/lib/next.mjs`
- S6 Setup. In `doctor`, check for a config with no `checks.sandbox` key and an `env` signal in the last metrics line. Then print one line that asks the user one time about the sandbox, with the reason. In `init.md`, add one question with that reason; write the key only after a yes.
  Files: `plugins/workflow-core/scripts/wc.mjs`, `plugins/workflow-core/commands/init.md`
- S7 Step files. In `afterTester`, split the missing step files with `pathExists`. If one does not exist, `ask` the `plan` question with the paths, and use no round. The other missing files go to `round` as today.
  Files: `plugins/workflow-core/scripts/lib/next.mjs`
- S8 Agent usage. In `recordUsage`, record each subagent that stops while the run is open. Its key is the meta name, else the awaited outer name, else `<agent type>-<agent_id>`. In the report point, write `Agents: <tokens> tokens (<output> output) in <time>.`
  Files: `plugins/workflow-core/scripts/agent-hook.mjs`, `plugins/workflow-core/scripts/lib/report.mjs`
- S9 Pre-existing counts. In `summarize`, count the pre-existing failures for each `<unit> <check>` in `preExistingBy`, and keep it in `testerResult`. The `Tests:` point adds ` (<unit> <check>: <n>, …)` after the pre-existing count. Export `failureLines`.
  Files: `plugins/workflow-core/scripts/lib/summary.mjs`, `plugins/workflow-core/scripts/lib/report.mjs`
- S10 Grouped environment ask. The `environment` ask of `afterTester` uses `failureLines` on the environment failures, not one line for each failure.
  Files: `plugins/workflow-core/scripts/lib/next.mjs`
- S11 Criteria that hold. If each criterion of the item is `(holds)`, `afterTests` and `implementerPrompt` say that the criteria hold before the change. They do not say that the tests fail as they must.
  Files: `plugins/workflow-core/scripts/lib/next.mjs`
- S12 Test folder fact. Add `newTestFolders(model, changed, reference)` in `test-folders.mjs` (new). It gives each changed test file in a folder with no tracked test file at the run reference. For each file, it also gives the test folders of its unit. Add it to `facts` in `reviewerBlocks` and a line to `renderFacts`. The reviewer prompt asks the reviewer to judge such a file.
  Files: `plugins/workflow-core/scripts/lib/test-folders.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/templates/prompts/reviewer.md`
- S13 Spec text. The spec ask starts with one sentence about the spec file of the unit. The file lists the behaviors that the tests of past runs prove, one entry for each criterion. The README has the same sentence.
  Files: `plugins/workflow-core/scripts/lib/next-close.mjs`, `plugins/workflow-core/README.md`
- S14 Skill rules. In step 2: if `state start` lists missing parts, do not write Interview lines yourself; ask the user for each line. In step 3: while an agent runs, save a change of the user with `state request -`, and tell the user. Do not send it to the agent, and do not edit files. At a `SANDBOX:` line, run each `next` with the sandbox off.
  Files: `plugins/workflow-core/skills/feature-workflow/SKILL.md`
- S15 Release. Document `checks.sandbox`, the plan hook and the test folder fact. Bump the version to 0.39.0 in `plugin.json` and `marketplace.json`, and add `## 0.39.0 - 2026-12-18` as the first heading of the changelog.
  Files: `plugins/workflow-core/docs/reference.md`, `plugins/workflow-core/README.md`, `plugins/workflow-core/CHANGELOG.md`, `plugins/workflow-core/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`

## Acceptance criteria

- A1 In a project with a config, the hook gets `ExitPlanMode` with a plan that has no `## Execution` part. It prints `permissionDecision: "deny"`. The reason has `no \`## Execution\` part`, `workflow-core:feature-workflow`and`templates/plan.md`.
- A2 A second call with the same plan text gives no output. The hook denies a changed plan that fails again. A plan that passes gives no output. A project with no config gives no output.
- A3 `templates/plan.md` has the headings `Interview`, `Steps`, `Acceptance criteria`, `Tests first`, `Reuse map`, `Out of scope`, `Size estimate` and `Execution`. `renderPlanCheck` of a failed plan has the template path on its `NEXT:` line.
- A4 A config with `"checks": { "sandbox": false }` loads, and `get checks.sandbox` prints `false`. `"checks": { "sandbox": "no" }` exits 2 with `checks.sandbox must be a boolean`.
- A5 With `checks.sandbox: false`, the first `next` output of a run has a `SANDBOX:` line, and the second output has none. The implementer prompt after an environment failure of `red` has no "with the sandbox off".
- A6 With no key, the user answers "continue" to an `environment` ask. `run.sandboxOff` is true, and the next output has `"checks": { "sandbox": false }` and the word "agrees".
- A7 With no key and an `env` signal in the last metrics line, `doctor` prints `no checks.sandbox key`. With the key set, it prints no such line. `commands/init.md` has the sandbox question and its reason.
- A8 A plan line ``Files: `src/missing.js`, `db/20261217-create-x.js` `` with no file on disk gives the problem `` `src/missing.js` does not exist ``. A line with "(new)" outside the backticks still marks its paths as new.
- A9 An item with a step file `src/gone.js` that does not exist and is not in the diff gives `ACTION: ask` with the `plan` kind. The question names `src/gone.js`, and the round of the item does not change.
- A10 (holds) An item with an existing step file that has no change gives a fix round with `Steps not done`, as in 0.38.0.
- A11 The run is open, and an agent with no meta name stops after its result. Its `SubagentStop` adds `run.agents["<type>-<agent_id>"]`. Two such agents give two keys, and the report total adds both.
- A12 The report point is `Agents: <tokens> tokens (<output> output) in <time>.` For example, 46000 tokens with 12000 output in 185 s give `Agents: 46k tokens (12k output) in 3m 05s.`
- A13 A Size estimate part `4` gives a problem with "lines". `about 300 changed lines` passes. `estimateOf` of `2 files, about 300 lines` gives 300.
- A14 A tester result with 397 pre-existing failures in the check `lint` of the unit `ui` gives a `Tests:` point with `397 pre-existing (ui lint: 397)`.
- A15 The tester gives 300 environment failures of one unit, check and reason. The `environment` ask has one grouped line with `300 specs`, and the output has fewer than 5000 characters.
- A16 An item whose criteria are all `(holds)` gives a message to write the code without "fail as they must". The `why` says that the criteria hold before the change.
- A17 A changed test file is in a folder with no tracked test file at the reference. Its unit has tests in another folder. The facts have a line with the file and that folder. A test file beside the existing tests gives no line.
- A18 The spec ask and `README.md` have the sentence that the spec file lists the behaviors that the tests of past runs prove. The STE prose check passes for the README part.
- A19 `skills/feature-workflow/SKILL.md` has the `state request` rule for a change while an agent runs, the rule against invented Interview lines, and the `SANDBOX:` rule. The STE prose check passes.
- A20 `plugin.json`, `marketplace.json` and the first changelog heading have the version 0.39.0.

## Tests first

Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0390-fixes.test.mjs

- A1 Expect: the hook denies a plan with missing parts
- A2 Expect: the hook passes the second call with the same plan
- A3 Expect: the template has all plan parts
- A4 Expect: checks.sandbox must be a boolean
- A5 Expect: the first next output has a SANDBOX line
- A6 Expect: continue sets sandboxOff and offers the config line
- A7 Expect: doctor prints no checks.sandbox key
- A8 Expect: does not exist
- A9 Expect: a step file that does not exist asks the plan question
- A10 (holds)
- A11 Expect: the hook records the usage of an agent after its result
- A12 Expect: the Agents point has the output tokens
- A13 Expect: the Size estimate part needs a line count
- A14 Expect: the Tests point names the checks of the pre-existing failures
- A15 Expect: the environment ask has one grouped line
- A16 Expect: the message does not say that the tests fail
- A17 Expect: the facts name the new test folder
- A18 Expect: the spec ask explains the spec file
- A19 Expect: the skill has the request rule
- A20 Expect: 0.39.0

## Reuse map

- S1: `plugins/workflow-core/tests/helpers.mjs` — `createProject`, `runScript`, `wc`, `cleanup` — temp projects and script runs. `plugins/workflow-core/tests/next-helpers.mjs` — `begin`, `impl`, `review` — drive a run to a stage.
- S2: `plugins/workflow-core/scripts/lib/plan.mjs` — `parts`, `findPart`, `pathExists` — read the parts and check paths. No new helper.
- S3: `plugins/workflow-core/scripts/lib/config.mjs` — `findRoot`, `loadConfig`; `plugins/workflow-core/scripts/lib/model.mjs` — `buildModel`; `plugins/workflow-core/scripts/lib/runstate.mjs` — `projectState`; `plugins/workflow-core/scripts/lib/stdin.mjs` — `readStdin`; `plugins/workflow-core/scripts/lib/plan.mjs` — `checkPlan`. `node:crypto` — `createHash` — the sha1 of the plan.
- S4: `plugins/workflow-core/scripts/lib/config.mjs` — `check`, `isObject`, `isBoolean`, `compact` — as `validateProcess` does.
- S5: `plugins/workflow-core/scripts/lib/next-actions.mjs` — `show`, `ask`; `plugins/workflow-core/scripts/lib/runstate.mjs` — `writeRun`.
- S6: `plugins/workflow-core/scripts/lib/runstate.mjs` — `readMetrics`, `metricsFile` — read the last metrics line and its signals.
- S7: `plugins/workflow-core/scripts/lib/step-files.mjs` — `missingStepFiles`; `plugins/workflow-core/scripts/lib/plan.mjs` — `pathExists`; `plugins/workflow-core/scripts/lib/next-actions.mjs` — `ask` with kind `plan`, so that `decide` starts the replan.
- S8: `plugins/workflow-core/scripts/lib/usage.mjs` — `agentUsage`; `plugins/workflow-core/scripts/lib/agent-hook.mjs` — `metaName`, `agentName`; `plugins/workflow-core/scripts/lib/report.mjs` — `thousands`, `duration`.
- S9: `plugins/workflow-core/scripts/lib/summary.mjs` — `summarize`, `testerResult`.
- S10: `plugins/workflow-core/scripts/lib/summary.mjs` — `failureLines`, `groupLine` — the grouping of `renderReport`.
- S11: `plugins/workflow-core/scripts/lib/next-actions.mjs` — `currentItem`; `plugins/workflow-core/scripts/lib/plan.mjs` — `testsFirst`, `checkOf`.
- S12: `plugins/workflow-core/scripts/lib/coverage.mjs` — `isTestFile`; `plugins/workflow-core/scripts/lib/git.mjs` — `gitList` with `ls-tree -r --name-only <reference>`. S12 adds a new file because no helper lists the tracked test folders at a reference.
- S13, S14, S15: none found.

## Structure

- `scripts/plan-hook.mjs` (new): the `ExitPlanMode` hook only.
- `scripts/lib/test-folders.mjs` (new): the new test folder fact only.
- `templates/plan.md` (new): the plan template, for the hook and for `renderPlanCheck`.

## Out of scope

- Hooks for other tools in plan mode, and a skill load by the hook.
- A `config set` command: the main session writes `checks.sandbox` after a yes.
- The detection of the sandbox by the script.
- Step files that changed before the start of the item (dirty files).
- A block or a move of a test file by the script.
- Do not change `plugins/workflow-core/evals/results/**`.

## Size estimate

About 800 changed lines: about 450 lines of tests, 300 lines of code and 50 lines of text.

## Tests

- New: `plugins/workflow-core/tests/v0390-fixes.test.mjs` (A1 to A20).
- Change when they break: `plugins/workflow-core/tests/stop-hook-removed.test.mjs` (A11 lists the hooks), `plugins/workflow-core/tests/next.test.mjs` (environment ask text), `plugins/workflow-core/tests/close-report.test.mjs` (the `Agents:` and `Tests:` points).
- Checks of unit `app`: `format`, `test`, `plugin-validate`.

## Decisions

- All 5 parts of the work list ship in 0.39.0.
- Part 1: the `ExitPlanMode` hook, one deny for each plan text, only with a config.
- Part 2: `checks.sandbox: false` makes the main session run `next` outside the sandbox. Agent commands, also `red` of the implementer, stay in the sandbox.
- With no key: one environment ask per run, then the offer of the config line.
- All subagents of an open run count in the usage.

Open questions:

- Does `ExitPlanMode` give the plan in `tool_input.plan` in the Claude Code version of the user? The implementer checks a recent transcript before S3.

## Execution

<!-- prose-ignore -->

Mode: full
Kind: feature
Plan file: docs/plans/workflow-core-0.39-plan.md

Continue with `workflow-core:feature-workflow`: step 0, then step 2 (`state start`), then run `wc.mjs next` and do its action, again and again, until `ACTION: report`.
