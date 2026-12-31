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

### S39 The changelog has the heading `## 0.39.0 - 2026-12-18`.

Test: plugins/workflow-core/tests/v0390-fixes.test.mjs › "A20: 0.39.0"
Run: 00fd3f28, 2026-12-18
From: "`plugin.json`, `marketplace.json` and the first changelog heading have the version 0.39.0."

### S40 The implementer ends with `Stop: wrong finding — reviewer B1 — …`, and the user answers "continue" with "skip it, by design". The next reviewer prompt has the line of B1, the words "skip it, by design" and the words "new evidence".

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A1: the next review has the decision of the user on a wrong finding"
Run: 288658b3, 2026-12-29

### S41 On the first pass of an item, the prompt has `git -C <repo> diff <from> <to>` with two commits. That diff shows a new untracked file as added. A file that was untracked before the item is not shown as deleted.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A2: the first pass of an item has a diff between two commits"
Run: 288658b3, 2026-12-29

### S42 The lessons file has lines for `[all]`, `[app]` and `[web]`. The reviewer prompt of a run in the unit `app` has the first two, and not the third.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A9: the reviewer prompt has the lessons of the unit"
Run: 288658b3, 2026-12-29

### S43 The `curator-learn` prompt has the text of each lesson, and the list of what the plugin handles.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A10: the curator prompt has the lesson text and what the plugin handles"
Run: 288658b3, 2026-12-29

### S44 A `red` call with only load errors or "no test ran" adds no signal. A call with a test that passes early, and that no earlier step explains, adds one `test` signal.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A11: a free red problem adds no signal"
Run: 288658b3, 2026-12-29

### S45 I1 makes a criterion of I2 true. `red` of I2 accepts it with the note "an earlier step", and the final `red` is green.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A12: red accepts a criterion that an earlier item made true"
Run: 288658b3, 2026-12-29

### S46 A transcript has a `queued_command` attachment with an old time after the first prompt. `agentUsage` gives the active seconds of the two turns, and not a negative number.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A21: a queued command does not change the active time"
Run: 288658b3, 2026-12-29

### S47 The Interview has "After the size estimate grew to 1,400 lines, the user split 3b" and the next line has "3b". With a Size estimate part of "About 1,165 handwritten lines", `estimateOf` gives 1165.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A22: the estimate comes from the Size estimate part"
Run: 288658b3, 2026-12-29

### S48 `writeSpec` writes a blank line after each `### S1` heading. `parseSpec` reads the same entries again, also from a file with no blank line.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A23: a blank line follows each spec heading"
Run: 288658b3, 2026-12-29

### S49 The hook gets a prompt with `permission_mode: "plan"`. It prints a context with `workflow-core:feature-workflow`. The second prompt of the same session, another mode, no mode and a project with no config give no output.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A24: the hook names the skill in plan mode, one time for each session"
Run: 288658b3, 2026-12-29

### S50 The changelog has the heading `## 0.40.0 - 2026-12-29`. Its entry names the URL path rule.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A25: 0.40.0"
Run: 288658b3, 2026-12-29
From: "`plugin.json`, `marketplace.json` and the first changelog heading have the version 0.40.0. The changelog names the URL path rule."

### S51 The run has no items. The file `old.txt` is new before the run, and the user answers the preflight question with "yes, part of the task". The first `reviewer` prompt names `old.txt` and has these words. The `git show` command of the prompt lists `old.txt`. In a run with no dirty files, the prompt has no such block.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A26: the first pass names the dirty files of the task"
Run: 03c60a95, 2026-12-29

### S52 The user answers "continue" at a `finding` question. The next `reviewer` prompt has "The user skipped these findings". In a second run, the user answers "continue" with "go on" at a `review` question. The next `reviewer` prompt has "The user sent these findings to the fix", and not the skip text.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A27: the prompt tells a skip from a fix"
Run: 03c60a95, 2026-12-29

### S53 In a unit with `dir: '.'`, the plan check accepts `pnpm -C tools/x test {id}`. In the unit `web` in `apps/web`, it accepts `pnpm -C ../shared test {id}`. It refuses `pnpm --dir apps/web test {id}`, `pnpm --dir=apps/web test {id}` and `pnpm -C ./apps/web test {id}`.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A28: the plan check refuses only the unit folder"
Run: 03c60a95, 2026-12-29

### S54 A quick run has the reviewer `acme:style` with the path `a.ts`. The first pass changes `a.ts` and starts only `reviewer`. The fix changes only `b.ts` and `c.ts`, so the run has four files and changes to full mode. The second pass starts `reviewer` and `style`. The diff of `style` starts from `run.reference`. The diff of `reviewer` starts from the last commit of the first pass.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A29: the pass that changes the mode starts each matched reviewer"
Run: 03c60a95, 2026-12-29

### S55 On the second pass of the item, `<from>` is the `<to>` of the first pass. The prompt says to review only the fix, and lists the findings that went to the fix with their pass number. The first pass of the next item starts from its item start.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A3: the second pass has only the diff of the fix"
Run: 288658b3, 2026-12-29

### S56 The config has the reviewer `acme:style` with the path `a.ts`. A fix that changes only `b.ts` starts only `reviewer`. A fix that changes `a.ts` starts both. If `acme:style` had a finding that went to the fix, both start.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A4: a later pass starts only the reviewers that the fix concerns"
Run: 288658b3, 2026-12-29

### S57 The user answers `fix` at the item ask, and the second pass gives a new should-fix finding. `next` starts I2 with no ask, and the events name the finding count.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A5: the fix of should-fix findings is offered one time for each item"
Run: 288658b3, 2026-12-29

### S58 The report lists a should-fix finding that the user skipped, and one that a later pass left open. It does not list a finding that went to the fix and did not come back.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A6: the report keeps the skipped and the open should-fix findings"
Run: 288658b3, 2026-12-29

### S59 The prompt of `reviewer` and the prompt of `acme:style` both have the rule with "lost data" and "never should-fix".

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A7: each reviewer prompt has the severity rule"
Run: 288658b3, 2026-12-29

### S60 The user skips the finding `script D1`. The next pass with the same duplicate has no blocking finding.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A8: a skipped script duplicate does not block again"
Run: 288658b3, 2026-12-29

### S61 A replanned item has a done step that makes a criterion true. `red` accepts it with the same note.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A13: red accepts a criterion that a done step of a replanned item made true"
Run: 288658b3, 2026-12-29

### S62 A test that also passes on the code from the run start gives `not-red`. A test that passes only because of code from the stage `tests` also gives `not-red`.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A14: red refuses code from the run start and from the tests stage"
Run: 288658b3, 2026-12-29

### S63 A `(holds)` test fails with an assertion. The first time, `next` sends a message, and the round does not change. The second time, `next` asks with the kind `holds`, and the question names the criterion.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A15: a failing (holds) test asks after one free try"
Run: 288658b3, 2026-12-29

### S64 At that ask, `continue` makes `red` accept the failing test, and the implementer gets the message to write the code. `keep` sends the words of the user to the implementer.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A16: the answer at the holds ask decides"
Run: 288658b3, 2026-12-29

### S65 The load error text of `red` has "add a stub with the real exports". `planner.md` and `implementer.md` have the rules of S10.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A17: the load error text names the stub, and the agents have the rules"
Run: 288658b3, 2026-12-29

### S66 For the unit `web` in `apps/web`, the plan check fails on `pnpm --dir apps/web test {id}` and on the path `apps/web/tests/a.test.ts` in a command. The path `tests/a.test.ts` passes.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A18: the plan check refuses a command path of the unit folder"
Run: 288658b3, 2026-12-29

### S67 The bare name `_layout.tsx` on a `Files:` line fails when the tracked file is `app/_layout.tsx`. A bare name at the project root passes, and a bare name marked "(new)" passes.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A19: the plan check refuses a bare file name of a file in a folder"
Run: 288658b3, 2026-12-29

### S68 The report action of a run with a replanned I2 tells the main session to correct the plan file for I2. A run with no replan has no such line.

Test: plugins/workflow-core/tests/v0400-fixes.test.mjs › "A20: the report asks to correct the plan text of a replanned item"
Run: 288658b3, 2026-12-29

### S69 A step names `old.ts` and `new.ts`, and the implementer moves the file with the same content. `next` starts the reviewers, with no question and no round.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A1: a moved file gives no question and no round"
Run: d7de5cc7, 2026-12-30

### S70 A step names a file that does not exist, and the user answers `keep`. `next` starts the reviewers, and no implementer starts. After a fix round of the review, the question does not come back.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A2: after keep, a missing file starts no implementer and is not asked again"
Run: d7de5cc7, 2026-12-30

### S71 The report has `No change: src/keep.js — the generator gives the same file`, and the file exists. `next` starts the reviewers with no question and no round. The reviewer prompt and the final report have the path and the reason. This stays true after a fix round whose report has no such line.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A3: a file with a No change line goes to the reviewer and to the report"
Run: d7de5cc7, 2026-12-30

### S72 A `No change:` line for a file that does not exist does not stop the question. An existing file with no line gets the "Steps not done" round, and its text names `No change:`.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A4: only a No change line for a file that exists stops the round"
Run: d7de5cc7, 2026-12-30

### S73 `dist` of the linked package gives 1 when `saveBuilds` runs, and 2 later. A test in the copy with these builds reads 1. A third-party package still loads there. Without builds, the copy links as today.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A5: a test in the copy reads the saved builds"
Run: d7de5cc7, 2026-12-30

### S74 After `red`, the implementer adds a comment to a test file and rebuilds the contract package. The test depends only on that package. `red` prints `RED: green`, with no question.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A6: a rebuilt package does not change the red copy"
Run: d7de5cc7, 2026-12-30
From: "After `red`, the implementer changes a test file and rebuilds the contract package. The test depends only on that package. `red` prints `RED: green`, with no question."

### S75 I1 rebuilds the package, and this makes a criterion of I2 true. `red` of I2 accepts it with the note "an earlier step".

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A7: red accepts a criterion that the rebuilt package of an earlier item made true"
Run: d7de5cc7, 2026-12-30

### S76 The builds have no `.env` file and no `node_modules`. After the report action and after `state clear`, the state dir has no builds.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A8: the saved builds have only build folders, and they go at the end of the run"
Run: d7de5cc7, 2026-12-30

### S77 A touched spec that fails with `connect EPERM 127.0.0.1:5433`, and a lint check that fails with `EMFILE: too many open files, watch`, get the tag `environment`. `next` asks, and the round does not change. `ECONNREFUSED` keeps its tag of today.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A9: a sandbox failure of a touched spec and of a lint check is environment"
Run: d7de5cc7, 2026-12-30

### S78 In the stage `tests`, each new test fails with `connect EPERM`. `red` prints `RED: environment` and saves no red state. The question has the kind `environment`, and "continue" prints the `SANDBOX:` line.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A10: red reports tests that fail in the sandbox as environment, and continue turns it off"
Run: d7de5cc7, 2026-12-30

### S79 `git worktree add` fails. The copy still has the files of the commit, and a changed test that is good gives `RED: green`.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A11: when git cannot add a worktree, the copy has the files of the commit"
Run: d7de5cc7, 2026-12-30

### S80 `git worktree add` and `git checkout-index` both fail, and a test file changed. The question has the error text of git and "could not check the changed tests". It does not say that the tests do not fail as the plan expects. `accept` accepts the changed tests, and the run goes on.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A12: when the copy cannot run, the question has the error of git"
Run: d7de5cc7, 2026-12-30

### S81 One planner makes two plans in one session. The second run has only the tokens and the seconds after the start of the first run.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A13: two plans of one planner count only their own work"
Run: d7de5cc7, 2026-12-30

### S82 The same planner works again while the run is open. The run then has its first part plus the new part, and the next run does not count that part again.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A14: a planner that works in an open run adds only its new work"
Run: d7de5cc7, 2026-12-30

### S83 The item file has the full text of each criterion, the nested lines of a step and the whole line "Uses: `a`, `b`". `itemsOf` reads the same checks, steps and command from that file.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A15: the item file has the whole text of its criteria and steps"
Run: d7de5cc7, 2026-12-30

### S84 A run with the same `plan` question two times and one `red` question has three entries in `asks`. `metrics` shows `plan: 2`, `red: 1` and one repeated question.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A16: the metrics count the questions of each kind and the repeated ones"
Run: d7de5cc7, 2026-12-30
From: "A run with a `plan` question two times and one `red` question has three entries in `asks`. `metrics` shows `plan: 2`, `red: 1` and one repeated question."

### S85 `reference.md` names the saved builds, `EMFILE`, `No change:` and `planner-counted.json`. It has no text that the copy sees the current code of a sibling package.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A17: the reference has the saved builds and no limit on sibling packages"
Run: d7de5cc7, 2026-12-30

### S86 The changelog has the heading `0.41.0 - 2026-12-30`, and its entry names the saved builds.

Test: plugins/workflow-core/tests/v0410-fixes.test.mjs › "A18: the changelog has version 0.41.0 and names the saved builds"
Run: d7de5cc7, 2026-12-30

### S87 After `red`, only the setup of a test of this run changes, and the test still fails without the code. `next` starts the reviewers with no question. The reviewer prompt has the path of the test and the diff command.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A1: a changed setup of a test of this run goes to the reviewer with no question"
Run: 291634b6, 2026-12-31

### S88 The expected value of an assertion changes, on one line or inside a call of many lines. The test still fails without the code. `red` prints `RED: test-changed` and `NEXT: ask`, with the file, the old assertion and the diff.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A2: a changed expected value asks, on one line and inside a call of many lines"
Run: 291634b6, 2026-12-31

### S89 A test file is older than the run. After `red`, a setup line of its old test changes. `red` asks and names the old line. A changed import line alone gives no question.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A3: a changed setup line of an older test asks; a changed import line does not"
Run: 291634b6, 2026-12-31

### S90 Each of these changes gives no question: a new test, one more assertion, and an assertion with other line breaks. A test that moves to another test file of the command gives no question too.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A4: a new test, one more assertion, other line breaks and a moved test give no question"
Run: 291634b6, 2026-12-31

### S91 A changed test that only throws an `Error`, with no assertion call, gives a question. A changed helper file with no test gives no question, and the reviewer prompt names it.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A5: a changed test with only a throw asks; a changed helper file goes to the reviewer"
Run: 291634b6, 2026-12-31

### S92 The user accepts a changed expectation, and the run goes on. A later change of the setup gives no question. A second changed expectation gives a question again.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A6: an accepted expectation is the base of the next comparison"
Run: 291634b6, 2026-12-31

### S93 The implementer reports `Stop: wrong test`, and the user answers `continue`. The implementer then changes the expectation. No second question comes, and the reviewer prompt has the reason and the words of the user.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A7: after the user agrees to a wrong test, its change brings no second question"
Run: 291634b6, 2026-12-31

### S94 At the question about a changed expectation, `continue` with the words "keep the old value" starts an implementer. Its prompt has these words and the diff.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A8: continue at a changed expectation starts an implementer with the words and the diff"
Run: 291634b6, 2026-12-31

### S95 The lessons file has `[app, planner]`, `[all, reviewer]`, `[app]` and `[app, other]`. The implementer gets the last two. The reviewer gets the last three. Lessons of another unit stay out.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A9: a lesson of the file goes to the agents of its roles"
Run: 291634b6, 2026-12-31

### S96 The curator proposes `lesson [app, planner]: Read the config first`. The question shows the tag, and the approved line is `- [app, planner] Read the config first (<run id>)`. The script drops an op with `[app, tester]` and adds an event.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A10: the curator proposes a lesson with a role, and the file gets the tag"
Run: 291634b6, 2026-12-31

### S97 `agents/planner.md` tells the planner to ignore lessons for other roles. The prompt of the curator has the grammar with the three roles.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A11: the planner and the curator know the roles"
Run: 291634b6, 2026-12-31

### S98 The lessons file has 30 lessons, and the curator proposes one more. No question comes. The new lesson is in the waiting file with the run ID, and the lessons file is the same. The report names the lesson, the number of lessons that wait and `/workflow-core:learn`.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A12: a lesson over the cap goes to the waiting file with no question"
Run: 291634b6, 2026-12-31

### S99 The file has 29 lessons, and the curator proposes two. The question has only the first one, and the second one waits. The same lesson in a later run does not make a second line.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A13: the question has the lesson that fits, and only the one over the cap waits"
Run: 291634b6, 2026-12-31

### S100 An untracked waiting file gives no preflight question, and the scope report does not list it as outside the plan. The curator prompt has the lessons that wait. The prompts of the implementer and the reviewer do not have them.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A14: the waiting file is no question, and only the curator gets its lessons"
Run: 291634b6, 2026-12-31

### S101 The skill `learn` names the waiting file. It says to merge, replace, give a role or delete, and to remove only the lines that the user decided on.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A15: the learn skill decides on each lesson that waits"
Run: 291634b6, 2026-12-31

### S102 A run has two `test` questions with different reasons, and one question two times. `metrics` shows one repeated question. An old metrics line with no `repeatedAsks` still counts by the old rule.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A16: different questions of one kind are not repeated ones"
Run: 291634b6, 2026-12-31

### S103 In a run with no items, the report has a `No change:` line for a file that exists. The reviewer prompt and the final report have the path and the reason. A file that the run changed later is not in the list.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A17: a run with no items reports a file with no change until the run changes it"
Run: 291634b6, 2026-12-31

### S104 A check fails with the reason "a sandbox rule hides the file, or the install is broken". The first `continue` prints no `SANDBOX:` line and runs the checks again. After the same failure, the second `continue` prints it.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A18: the first continue after a load failure in a dependency keeps the sandbox"
Run: 291634b6, 2026-12-31

### S105 A check fails with `connect EPERM 127.0.0.1:5433`. The first `continue` prints the `SANDBOX:` line, as today.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A19: the first continue after a sandbox error turns the sandbox off"
Run: 291634b6, 2026-12-31

### S106 `docs/reference.md` names the waiting file, the tag with a role, the comparison of the assertions and `repeatedAsks`. It does not say that a question repeats when its kind and first line are the same.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A20: the reference describes the comparison, the role and the lessons that wait"
Run: 291634b6, 2026-12-31

### S107 The changelog has the heading `0.42.0 - 2026-12-31`, and its entry names the lessons that wait. The two JSON files have the version of the newest entry.

Test: plugins/workflow-core/tests/v0420-fixes.test.mjs › "A21: the changelog has 0.42.0, and both manifests have its newest version"
Run: 291634b6, 2026-12-31
