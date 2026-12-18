# Spec: app

### S1 A repo has `main`, and `qa` with 2 commits that are not in `main`. The config sets `prTarget: qa`. Branch `feat` forks from `qa` and commits `f.ts`. `touched --since-base` gives only `f.ts`, not the 2 `qa` files. `mergeBase(repo)` gives the fork point of `feat` from `qa`.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A1 since-base gives only the files of the branch since prTarget"
Run: e74fea6a, 2026-12-16

### S2 (holds): The same repo with no `prTarget` diffs against the base branch, as today.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A2 a repo with no prTarget diffs against the base branch"
Run: e74fea6a, 2026-12-16

### S3 `buildModel` sets `sinceBase` to `prTarget` when it is set, and to `baseBranch` when it is not. `units` prints `since-base qa` on the repo line.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A3 the repo has a sinceBase field equal to prTarget"
Run: e74fea6a, 2026-12-16

### S4 In the repo of A1, a `qa` commit before the fork of `feat` has the docs skip trailer. `branchSkip` gives null, because the commit is not in `feat` since `qa`.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A4 branchSkip ignores a trailer of prTarget before the fork"
Run: e74fea6a, 2026-12-16

### S5 With `prTarget: nope` and no `nope` ref, `doctor` prints `PR target nope not found`. With no `prTarget`, `doctor` prints no PR target problem.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A5 doctor reports the missing PR target"
Run: e74fea6a, 2026-12-16

### S6 `dependencyError` on the Jest `aws-sdk` block (Cannot find module './credentials' from 'node_modules/s3/node_modules/aws-sdk/lib/core.js', bare `Require stack:` lines) gives `environment: aws-sdk cannot load ./credentials ...`.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A6 the Jest aws-sdk block is an environment failure"
Run: e74fea6a, 2026-12-16

### S7 `dependencyError` on the Jest okta block gives `environment: @okta/okta-sdk-nodejs cannot load ../models/APIServiceIntegrationInstanceSecret ...`. `tagFailures` tags its spec `environment`, also when the spec imports a touched file.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A7 the Jest okta block is an environment failure of @okta/okta-sdk-nodejs"
Run: e74fea6a, 2026-12-16

### S8 (holds): The Vitest and ESLint format `Require stack:` then `- /abs/node_modules/prop-types/factoryWithTypeCheckers.js` still gives `prop-types`.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A8 the Vitest and ESLint Require stack format still gives prop-types"
Run: e74fea6a, 2026-12-16

### S9 Vitest output with headers ` FAIL  a.test.tsx [ a.test.tsx ]`, ` FAIL  b.test.tsx [ b.test.tsx ]` and ` FAIL  c.test.tsx [ c.test.tsx ]`, then one `Error: Cannot find module './lib/ReactPropTypesSecret'` block. `tagFailures` tags all 3 specs `environment` with the `prop-types` reason.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A9 each Vitest header spec takes the shared error block"
Run: e74fea6a, 2026-12-16

### S10 `renderReport` with 35 `environment` failures of unit `ui`, check `test` and the same reason gives one failure line. It has `35 specs`, the reason, 3 spec names and `and 32 more`. `testerResult(summary).failures` still has 35 items.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A10 35 failures with the same reason give one line"
Run: e74fea6a, 2026-12-16

### S11 `renderReport` with 2 `caused` failures with the same reason gives 2 lines. 1 `unsure` failure gives the line of today.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A11 caused failures keep one line each"
Run: e74fea6a, 2026-12-16

### S12 A valid `REVIEW: CLEAN` report at the `SubagentHandback` hook of an awaited reviewer prints `permissionDecision: "allow"` and `updatedInput`. Its `message` has `REVIEW: CLEAN`, ends with `Full report: <path>`, and has 4 lines or fewer. The other keys of `tool_input` stay.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A1: a valid report is allowed with a short updatedInput message"
Run: 555a980e, 2026-12-17

### S13 The file at that path holds the full report, word for word. A second report of the same agent goes to a new file, and the first file stays.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A2: the report file holds the full report; a second report goes to a new file"
Run: 555a980e, 2026-12-17

### S14 The summary of an implementer report with 3 steps, a `Stop: plan change — x` line and 2 uncertainties has `3 steps`, the `Stop:` line and `2 uncertainties`. The summary of a `REVIEW: BLOCKING (1)` report with B1 and F1 has `B1` and `F1`.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A3: the summary has the counts, the Stop line and the finding IDs"
Run: 555a980e, 2026-12-17

### S15 The hook denies a bad report as before, and writes no file to the reports folder (new). A planner hand-back gives no output.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A4: a bad report is denied with no file; a planner hand-back gives no output"
Run: 555a980e, 2026-12-17

### S16 `wc.mjs result reviewer -` with a valid report prints `Recorded the result of reviewer. Full report: <path>`, and the file exists.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A5: result prints the report path, and the file exists"
Run: 555a980e, 2026-12-17

### S17 `wc.mjs cost <fixture>/main.jsonl --json` gives the rows `main` and `x1-name` (the `name` of the meta file). It counts a repeated `message.id` once. Weighted = input + 1.25 × cache write + 0.1 × cache read + 5 × output. The shares add up to 100.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A6: rows for main and the named subagent, weighted and shares"
Run: 555a980e, 2026-12-17

### S18 `wc.mjs cost` without a file, with `HOME` set to a temp dir, reads the newest `.jsonl` of the project dir. `wc.mjs cost missing.jsonl` exits 2. Both work without `.claude/workflow.config.json`.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A7: without a file it reads the newest transcript of the project; a missing file exits 2"
Run: 555a980e, 2026-12-17

### S19 `skills/feature-workflow/SKILL.md` has the rule that the main session does not read code or the `Full report` file, and gives requests to `workflow-core:reviewer` or the planner. `skills/docs/SKILL.md` starts `workflow-core:documenter` when `get docs` exits 1. The STE prose test passes for both.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A8: the skills have the rules, and the prose is STE"
Run: 555a980e, 2026-12-17

### S20 In a project with a config, the hook gets `ExitPlanMode` with a plan that has no `## Execution` part. It prints `permissionDecision: "deny"`. The reason has `no \`## Execution\` part`, `workflow-core:feature-workflow`and`templates/plan.md`.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A1: the hook denies a plan with missing parts"
Run: 00fd3f28, 2026-12-18

### S21 A second call with the same plan text gives no output. The hook denies a changed plan that fails again. A plan that passes gives no output. A project with no config gives no output.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A2: the hook passes the second call with the same plan"
Run: 00fd3f28, 2026-12-18

### S22 `templates/plan.md` has the headings `Interview`, `Steps`, `Acceptance criteria`, `Tests first`, `Reuse map`, `Out of scope`, `Size estimate` and `Execution`. `renderPlanCheck` of a failed plan has the template path on its `NEXT:` line.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A3: the template has all plan parts"
Run: 00fd3f28, 2026-12-18

### S23 A config with `"checks": { "sandbox": false }` loads, and `get checks.sandbox` prints `false`. `"checks": { "sandbox": "no" }` exits 2 with `checks.sandbox must be a boolean`.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A4: checks.sandbox must be a boolean"
Run: 00fd3f28, 2026-12-18

### S24 With `checks.sandbox: false`, the first `next` output of a run has a `SANDBOX:` line, and the second output has none. The implementer prompt after an environment failure of `red` has no "with the sandbox off".

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A5: the first next output has a SANDBOX line, and the second has none"
Run: 00fd3f28, 2026-12-18

### S25 With no key, the user answers "continue" to an `environment` ask. `run.sandboxOff` is true, and the next output has `"checks": { "sandbox": false }` and the word "agrees".

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A6: continue sets sandboxOff and offers the config line"
Run: 00fd3f28, 2026-12-18

### S26 With no key and an `env` signal in the last metrics line, `doctor` prints `no checks.sandbox key`. With the key set, it prints no such line. `commands/init.md` has the sandbox question and its reason.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A7: doctor prints no checks.sandbox key, init has the question"
Run: 00fd3f28, 2026-12-18

### S27 A plan line ``Files: `src/missing.js`, `db/20261217-create-x.js` `` with no file on disk gives the problem `` `src/missing.js` does not exist ``. A line with "(new)" outside the backticks still marks its paths as new.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A8: a missing path on a line with create in a file name does not exist"
Run: 00fd3f28, 2026-12-18

### S28 An item with a step file `src/gone.js` that does not exist and is not in the diff gives `ACTION: ask` with the `plan` kind. The question names `src/gone.js`, and the round of the item does not change.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A9: a step file that does not exist asks the plan question"
Run: 00fd3f28, 2026-12-18

### S29 (holds) An item with an existing step file that has no change gives a fix round with `Steps not done`, as in 0.38.0.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A10 (holds): an existing step file with no change gets a round: Steps not done"
Run: 00fd3f28, 2026-12-18

### S30 The run is open, and an agent with no meta name stops after its result. Its `SubagentStop` adds `run.agents["<type>-<agent_id>"]`. Two such agents give two keys, and the report total adds both.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A11: the hook records the usage of an agent after its result"
Run: 00fd3f28, 2026-12-18

### S31 The report point is `Agents: <tokens> tokens (<output> output) in <time>.` For example, 46000 tokens with 12000 output in 185 s give `Agents: 46k tokens (12k output) in 3m 05s.`

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A12: the Agents point has the output tokens"
Run: 00fd3f28, 2026-12-18

### S32 A Size estimate part `4` gives a problem with "lines". `about 300 changed lines` passes. `estimateOf` of `2 files, about 300 lines` gives 300.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A13: the Size estimate part needs a line count"
Run: 00fd3f28, 2026-12-18

### S33 A tester result with 397 pre-existing failures in the check `lint` of the unit `ui` gives a `Tests:` point with `397 pre-existing (ui lint: 397)`.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A14: the Tests point names the checks of the pre-existing failures"
Run: 00fd3f28, 2026-12-18

### S34 The tester gives 300 environment failures of one unit, check and reason. The `environment` ask has one grouped line with `300 specs`, and the output has fewer than 5000 characters.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A15: the environment ask has one grouped line"
Run: 00fd3f28, 2026-12-18

### S35 An item whose criteria are all `(holds)` gives a message to write the code without "fail as they must". The `why` says that the criteria hold before the change.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A16: the message does not say that the tests fail"
Run: 00fd3f28, 2026-12-18

### S36 A changed test file is in a folder with no tracked test file at the reference. Its unit has tests in another folder. The facts have a line with the file and that folder. A test file beside the existing tests gives no line.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A17: the facts name the new test folder"
Run: 00fd3f28, 2026-12-18

### S37 The spec ask and `README.md` have the sentence that the spec file lists the behaviors that the tests of past runs prove. The STE prose check passes for the README part.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A18: the spec ask explains the spec file"
Run: 00fd3f28, 2026-12-18

### S38 `skills/feature-workflow/SKILL.md` has the `state request` rule for a change while an agent runs, the rule against invented Interview lines, and the `SANDBOX:` rule. The STE prose check passes.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A19: the skill has the request rule"
Run: 00fd3f28, 2026-12-18

### S39 `plugin.json`, `marketplace.json` and the first changelog heading have the version 0.39.0.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A20: 0.39.0"
Run: 00fd3f28, 2026-12-18
