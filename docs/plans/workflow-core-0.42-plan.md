# workflow-core 0.42.0: fewer questions about tests, and no lost lessons

## Interview

Why: The option that the user chose: "Менше питань, уроки цілі" (fewer questions, and all lessons stay). The sign of success is 10 runs on sceno. They have no question about a test in which only the setup changed, and no lost lesson.

Approach: The option that the user chose: "Порівнює рядки перевірок". The script finds the assertion calls with their values and compares them. A test can get new assertions. When the script finds no assertion, it asks the user.

- Q: Which of the points A, B and C go in 0.42.0? — A: All three: "Так, A, B і C входять у 0.42.0".
- Q: Where do the lessons over the cap of 30 wait? — A: In a separate file in the project. The script writes them there with no question, and the report shows the number. The user decides in `/workflow-core:learn`.
- Q: What is the format of the role of a lesson? — A: `- [app, planner] text`. A lesson can have more than one role. A lesson with no role goes to all agents.
- Q: Who judges a changed test? — A: The script first, then the reviewer, who gets the diff (decided before this release). A changed expectation or an older test still goes to the user.

## Units, repos and files

Unit `app`, repo `.` (root `/Users/oleksandrbilyi/Projects/claude-plugins`), on the new branch `workflow-core-0.42.0` from `main`:

- `plugins/workflow-core/tests/v0420-fixes.test.mjs` (new)
- `plugins/workflow-core/tests/v0390-fixes.test.mjs`
- `plugins/workflow-core/scripts/lib/test-change.mjs` (new)
- `plugins/workflow-core/scripts/lib/red.mjs`
- `plugins/workflow-core/scripts/lib/next.mjs`
- `plugins/workflow-core/scripts/lib/next-actions.mjs`
- `plugins/workflow-core/scripts/lib/next-review.mjs`
- `plugins/workflow-core/scripts/lib/next-close.mjs`
- `plugins/workflow-core/scripts/lib/lessons.mjs`
- `plugins/workflow-core/scripts/lib/preflight.mjs`
- `plugins/workflow-core/scripts/lib/report.mjs`
- `plugins/workflow-core/scripts/lib/result.mjs`
- `plugins/workflow-core/scripts/lib/runstate.mjs`
- `plugins/workflow-core/agents/planner.md`
- `plugins/workflow-core/agents/implementer.md`
- `plugins/workflow-core/agents/reviewer.md`
- `plugins/workflow-core/agents/curator.md`
- `plugins/workflow-core/templates/prompts/curator-learn.md`
- `plugins/workflow-core/skills/learn/SKILL.md`
- `plugins/workflow-core/README.md`
- `plugins/workflow-core/docs/reference.md`
- `plugins/workflow-core/docs/design.md`
- `plugins/workflow-core/CHANGELOG.md`
- `plugins/workflow-core/.claude-plugin/plugin.json`
- `.claude-plugin/marketplace.json`

## Causes that the code shows

- Test question: `plugins/workflow-core/agents/implementer.md` tells the implementer to stop for each wrong test, also when only its setup is wrong. `askStop` then always asks the user.
- Silent expectation change: `replayCheck` accepts each changed test that still fails without the code. It does not compare the expectations, and the reviewer gets no mark. This release closes that hole.
- Lost lessons: `validateLessons` returns the lessons over the cap only as text for the question. Nothing writes them to a file.
- A: `summarizeMetrics` compares only the kind and the first line. All `test` questions have the same first line.
- B: with no items, `recordResult` keeps the `No change:` lines in `run.results`. The reviewer and the report read only the item records.
- C: since 0.39.0, `decide` turns the sandbox off after each `environment` question when the config has no `checks.sandbox` key.

## No-code option

none. A text change for the implementer alone removes some questions, but then no script guards the expectations.

## Reference implementation

- A fact for the reviewer with its reason: `noChange` in `plugins/workflow-core/scripts/lib/next-review.mjs`.
- A stop with a diff in the green check: `stop` of `replayCheck` in `plugins/workflow-core/scripts/lib/red.mjs`.
- A project file that the close stage writes: `writeLessons` in `plugins/workflow-core/scripts/lib/lessons.mjs`.
- Release tests: `plugins/workflow-core/tests/v0410-fixes.test.mjs`.

## Items

### I1 — The script judges a changed test

Goal: a test with a changed setup goes to the reviewer, and a changed expectation or an older test goes to the user.
Files: `plugins/workflow-core/tests/v0420-fixes.test.mjs` (new), `plugins/workflow-core/scripts/lib/test-change.mjs` (new), `plugins/workflow-core/scripts/lib/red.mjs`, `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`
Uses: the plan file docs/plans/workflow-core-0.42-plan.md for the decisions
Criteria: A1, A2, A3, A4
Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0420-fixes.test.mjs
Out of scope: the stage `tests`, in which the implementer still writes the tests

- S1 Add the tests A1 to A4. Run real `node --test` files, as the tests of the replay do. Files: `plugins/workflow-core/tests/v0420-fixes.test.mjs`
- S2 Add `judgeTests({ start, before, now })`. Each argument is a list of `{ file, text }`. It returns null or `{ reason }`. Pure code, with no git. Files: `plugins/workflow-core/scripts/lib/test-change.mjs`
  - An assertion starts at a call or a keyword whose name starts with `assert`, `expect`, `should` or `must`. A call of `ok`, `t.Error` or `t.Fatal` counts too.
  - An assertion ends at its last closing bracket, when the next line does not start with a dot. Brackets inside strings do not count. If the brackets never close, the assertion goes to the end of the file.
  - Compare the assertions of all files together, as a multiset, without white space and trailing commas. Each assertion of `before` must be in `now`. `now` can have more assertions.
  - A line is old when it is in `start` and in `before`. Each old line must be in `now`, also as a multiset and without outer white space. Empty lines and import lines do not count.
- S3 In `replayCheck`, after the copy accepts the tests, call `judgeTests` for the changed test files. `before` is the red snapshot, `now` is the work tree with the added test files, and `start` is `run.reference`, else `HEAD`. A reason gives `test-changed` with the mark `judged` and the diff. With no reason, save the paths as `testChanges` in `run.red`. Files: `plugins/workflow-core/scripts/lib/red.mjs`
- S4 In `redQuestion`, a `judged` result has its own first line: "The implementer changed an expectation or an older test: <reason>." The question then offers to accept, to send back or to stop. Files: `plugins/workflow-core/scripts/lib/next.mjs`
- S5 Add the `testChanges` files to the facts of the reviewer prompt, with the command that shows their diff since the red snapshot. A later pass has the fact only when the fix changed one of these files. Files: `plugins/workflow-core/scripts/lib/next-review.mjs`

### I2 — The answer of the user holds

Goal: after the user agrees to a change, the same question does not come again, and a refusal reaches the implementer.
Files: `plugins/workflow-core/tests/v0420-fixes.test.mjs`, `plugins/workflow-core/scripts/lib/test-change.mjs`, `plugins/workflow-core/scripts/lib/red.mjs`, `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/scripts/lib/runstate.mjs`, `plugins/workflow-core/agents/implementer.md`, `plugins/workflow-core/agents/reviewer.md`
Uses: `judgeTests` and `testChanges` of I1
Criteria: A5, A6, A7, A8
Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0420-fixes.test.mjs
Out of scope: `accept` after "passes without the code", which works as today

- S6 Add the tests A5 to A8. Files: `plugins/workflow-core/tests/v0420-fixes.test.mjs`
- S7 In `judgeTests`, a changed file with test calls and no assertion in `before` gives a reason. A changed `.snap` file also gives a reason. A changed file with no test call and no assertion is a helper: its old lines do not count, and the reviewer gets it. Files: `plugins/workflow-core/scripts/lib/test-change.mjs`
- S8 When the user accepts a `judged` result, save a snapshot with the ref `agreed`, and its commit in `run.red.agreed`. From then on, it is the `before` of the comparison. The replay on the red snapshot stays on, and `accepted` stays unset. Add `agreed` to `SNAPSHOT_REFS`. Files: `plugins/workflow-core/scripts/lib/red.mjs`, `plugins/workflow-core/scripts/lib/runstate.mjs`
- S9 At `continue` for a `test` question after `red`, save the reason and the words of the user in `run.red.agreement`. The next check with a changed test file skips `judgeTests` one time and saves the `agreed` snapshot. The replay still runs. The reviewer fact has the reason and the words. Files: `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/red.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`
- S10 Give the question about a `judged` result the `resume` value of `ask`. Then `continue` starts an implementer with the reason, the diff and the words of the user. Files: `plugins/workflow-core/scripts/lib/next.mjs`
- S11 Tell the implementer to correct the setup of a test of this run and to report it, with no stop. `Stop: wrong test` is only for a changed expectation or an older test. Correct the same rule in the parts "Bug fix" and "Fix mode". Tell the reviewer to read the diff of each changed test. A test that no longer checks its criterion is a blocking `tests` finding. Files: `plugins/workflow-core/agents/implementer.md`, `plugins/workflow-core/agents/reviewer.md`

### I3 — A lesson with a role

Goal: a lesson can go only to the agents that need it.
Files: `plugins/workflow-core/tests/v0420-fixes.test.mjs`, `plugins/workflow-core/scripts/lib/lessons.mjs`, `plugins/workflow-core/scripts/lib/next-actions.mjs`, `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/scripts/lib/next-close.mjs`, `plugins/workflow-core/agents/planner.md`, `plugins/workflow-core/agents/curator.md`, `plugins/workflow-core/templates/prompts/curator-learn.md`
Uses: the plan file docs/plans/workflow-core-0.42-plan.md for the decisions
Criteria: A9, A10, A11
Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0420-fixes.test.mjs
Out of scope: a change of the cap, which counts all lessons of the file as today

- S12 Add the tests A9 to A11. Files: `plugins/workflow-core/tests/v0420-fixes.test.mjs`
- S13 Add `ROLES` (`planner`, `implementer`, `reviewer`) and one function that reads the tag of a lesson: the unit or `all`, then the roles. Use it in `parseLessonOps`, `validateLessons`, `writeLessons` and `lessonsFor`. An op with an unknown role is not valid. In the file, an unknown role does not count, so no lesson disappears. Files: `plugins/workflow-core/scripts/lib/lessons.mjs`
- S14 Give `lessonLines` the role of the agent: `implementer` or `reviewer`. Project reviewers have the role `reviewer`. Show and report the full tag of a lesson. Files: `plugins/workflow-core/scripts/lib/next-actions.mjs`, `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/scripts/lib/next-close.mjs`
- S15 Tell the planner to ignore a lesson with roles that do not include `planner`. Add the role to the grammar of the curator. It proposes a role only when the lesson helps only that agent. Files: `plugins/workflow-core/agents/planner.md`, `plugins/workflow-core/agents/curator.md`, `plugins/workflow-core/templates/prompts/curator-learn.md`

### I4 — Lessons that wait

Goal: a lesson over the cap waits in a file until the user decides.
Files: `plugins/workflow-core/tests/v0420-fixes.test.mjs`, `plugins/workflow-core/scripts/lib/lessons.mjs`, `plugins/workflow-core/scripts/lib/next-close.mjs`, `plugins/workflow-core/scripts/lib/preflight.mjs`, `plugins/workflow-core/scripts/lib/report.mjs`, `plugins/workflow-core/templates/prompts/curator-learn.md`, `plugins/workflow-core/skills/learn/SKILL.md`
Uses: the tag function of I3
Criteria: A12, A13, A14, A15
Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0420-fixes.test.mjs
Out of scope: a script that merges lessons, because the skill `learn` does it with the user

- S16 Add the tests A12 to A15. Files: `plugins/workflow-core/tests/v0420-fixes.test.mjs`
- S17 Add `WAITING_FILE` and make `validateLessons` return the refused lessons as ops. They count for the limit of 5 proposals. Add `writeWaiting`, which uses the line format of `writeLessons`. It skips a lesson that one of the two files has already. Files: `plugins/workflow-core/scripts/lib/lessons.mjs`
- S18 In `afterLearn`, write the refused lessons to the waiting file at once, and add the file to `run.closed.files`. Ask only when a lesson or a rule fits. Give the curator the lessons that wait. Files: `plugins/workflow-core/scripts/lib/next-close.mjs`, `plugins/workflow-core/templates/prompts/curator-learn.md`
- S19 The preflight does not ask about the waiting file, as for the lessons file. The report shows the new lessons that wait, and the number in the file with `/workflow-core:learn`. Files: `plugins/workflow-core/scripts/lib/preflight.mjs`, `plugins/workflow-core/scripts/lib/report.mjs`
- S20 In step 0 of the skill `learn`, read the waiting file. For each lesson, propose one action: merge it, replace an old lesson with it, give it a role, or delete it. After the user decides, remove its line from the waiting file. Keep the lines with no decision. Files: `plugins/workflow-core/skills/learn/SKILL.md`

### I5 — Metrics, unchanged files and the sandbox

Goal: the points A, B and C are correct.
Files: `plugins/workflow-core/tests/v0420-fixes.test.mjs`, `plugins/workflow-core/tests/v0390-fixes.test.mjs`, `plugins/workflow-core/scripts/lib/next-actions.mjs`, `plugins/workflow-core/scripts/lib/runstate.mjs`, `plugins/workflow-core/scripts/lib/result.mjs`, `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/scripts/lib/report.mjs`
Uses: the plan file docs/plans/workflow-core-0.42-plan.md for the decisions
Criteria: A16, A17, A18, A19
Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0420-fixes.test.mjs
Out of scope: a check of the step files in a run with no items

- S21 Add the tests A16 to A19. In the old test "A6: continue sets sandboxOff", let the checks fail again after the first `continue`. The second `continue` then turns the sandbox off. Files: `plugins/workflow-core/tests/v0420-fixes.test.mjs`, `plugins/workflow-core/tests/v0390-fixes.test.mjs`
- S22 `ask` adds a `key` to its event: a hash of the item, the kind and the full question, without durations such as `12ms`. `recordMetrics` counts the repeated keys as `repeatedAsks`. An event with no key uses its text. `summarizeMetrics` uses `repeatedAsks`, and the old rule for old entries. Files: `plugins/workflow-core/scripts/lib/next-actions.mjs`, `plugins/workflow-core/scripts/lib/runstate.mjs`
- S23 With no current item, `recordResult` adds the `No change:` entries to `run.noChange`, except in the stage `tests`. In a run with no items, `afterTester` keeps an entry only when the file exists and the run did not change it. The facts and the report also read `run.noChange`. Files: `plugins/workflow-core/scripts/lib/result.mjs`, `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/scripts/lib/report.mjs`
- S24 At `continue` for an `environment` question, turn the sandbox off when `sandboxError` matches the question. Also turn it off when an earlier question of the run has the same `key`. In other cases, run the checks again and leave the sandbox as it is. The question tells the user this rule. Files: `plugins/workflow-core/scripts/lib/next.mjs`

### I6 — Docs and release

Goal: the docs describe 0.42.0, and the version is 0.42.0.
Files: `plugins/workflow-core/tests/v0420-fixes.test.mjs`, `plugins/workflow-core/README.md`, `plugins/workflow-core/docs/reference.md`, `plugins/workflow-core/docs/design.md`, `plugins/workflow-core/CHANGELOG.md`, `plugins/workflow-core/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`
Uses: the changes of I1 to I5
Criteria: A20, A21
Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0420-fixes.test.mjs
Out of scope: the change docs, which `/workflow-core:docs` writes

- S25 Add the tests A20 and A21. Files: `plugins/workflow-core/tests/v0420-fixes.test.mjs`
- S26 Update each old description of these parts: a changed test, `accept` and `continue`, repeated questions, `No change:` and the sandbox. Add the role, the waiting file and the limits of the comparison. Files: `plugins/workflow-core/README.md`, `plugins/workflow-core/docs/reference.md`, `plugins/workflow-core/docs/design.md`
- S27 Set the version 0.42.0 in both JSON files. Add `## 0.42.0 - 2026-12-31` as the first release of the changelog, with an entry for each change. Files: `plugins/workflow-core/CHANGELOG.md`, `plugins/workflow-core/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`

## Acceptance criteria

- A1 After `red`, only the setup of a test of this run changes, and the test still fails without the code. `next` starts the reviewers with no question. The reviewer prompt has the path of the test and the diff command.
- A2 The expected value of an assertion changes, on one line or inside a call of many lines. The test still fails without the code. `red` prints `RED: test-changed` and `NEXT: ask`, with the file, the old assertion and the diff.
- A3 A test file is older than the run. After `red`, a setup line of its old test changes. `red` asks and names the old line. A changed import line alone gives no question.
- A4 Each of these changes gives no question: a new test, one more assertion, and an assertion with other line breaks. A test that moves to another test file of the command gives no question too.
- A5 A changed test that only throws an `Error`, with no assertion call, gives a question. A changed helper file with no test gives no question, and the reviewer prompt names it.
- A6 The user accepts a changed expectation, and the run goes on. A later change of the setup gives no question. A second changed expectation gives a question again.
- A7 The implementer reports `Stop: wrong test`, and the user answers `continue`. The implementer then changes the expectation. No second question comes, and the reviewer prompt has the reason and the words of the user.
- A8 At the question about a changed expectation, `continue` with the words "keep the old value" starts an implementer. Its prompt has these words and the diff.
- A9 The lessons file has `[app, planner]`, `[all, reviewer]`, `[app]` and `[app, other]`. The implementer gets the last two. The reviewer gets the last three. Lessons of another unit stay out.
- A10 The curator proposes `lesson [app, planner]: Read the config first`. The question shows the tag, and the approved line is `- [app, planner] Read the config first (<run id>)`. The script drops an op with `[app, tester]` and adds an event.
- A11 `agents/planner.md` tells the planner to ignore lessons for other roles. The prompt of the curator has the grammar with the three roles.
- A12 The lessons file has 30 lessons, and the curator proposes one more. No question comes. The new lesson is in the waiting file with the run ID, and the lessons file is the same. The report names the lesson, the number of lessons that wait and `/workflow-core:learn`.
- A13 The file has 29 lessons, and the curator proposes two. The question has only the first one, and the second one waits. The same lesson in a later run does not make a second line.
- A14 An untracked waiting file gives no preflight question, and the scope report does not list it as outside the plan. The curator prompt has the lessons that wait. The prompts of the implementer and the reviewer do not have them.
- A15 The skill `learn` names the waiting file. It says to merge, replace, give a role or delete, and to remove only the lines that the user decided on.
- A16 A run has two `test` questions with different reasons, and one question two times. `metrics` shows one repeated question. An old metrics line with no `repeatedAsks` still counts by the old rule.
- A17 In a run with no items, the report has a `No change:` line for a file that exists. The reviewer prompt and the final report have the path and the reason. A file that the run changed later is not in the list.
- A18 A check fails with the reason "a sandbox rule hides the file, or the install is broken". The first `continue` prints no `SANDBOX:` line and runs the checks again. After the same failure, the second `continue` prints it.
- A19 A check fails with `connect EPERM 127.0.0.1:5433`. The first `continue` prints the `SANDBOX:` line, as today.
- A20 `docs/reference.md` names the waiting file, the tag with a role, the comparison of the assertions and `repeatedAsks`. It does not say that a question repeats when its kind and first line are the same.
- A21 The changelog has the heading `0.42.0 - 2026-12-31`, and its entry names the lessons that wait. The two JSON files have the version 0.42.0.
- A22 (manual) After the install, 10 runs on sceno have no question about a test in which only the setup changed. Each lesson over the cap is in the waiting file. Use `metrics` and the saved reports.

## Tests first

Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0420-fixes.test.mjs

- A1 Expect: the reviewer gets the changed test
- A2 Expect: a changed expectation asks the user
- A3 Expect: a changed older test asks the user
- A4 (holds)
- A5 Expect: a test with no known assertion asks the user
- A6 Expect: the accepted expectation is the new base
- A7 Expect: the reviewer gets the agreement of the user
- A8 Expect: continue sends the test back
- A9 Expect: a lesson goes to its roles
- A10 Expect: the approved lesson has its role
- A11 Expect: the texts of the agents have the roles
- A12 Expect: a lesson over the cap waits with no question
- A13 Expect: only the lesson over the cap waits
- A14 Expect: the curator gets the lessons that wait
- A15 Expect: the learn skill decides on the lessons that wait
- A16 Expect: different questions do not repeat
- A17 Expect: a run with no items reports the unchanged file
- A18 Expect: a broken install does not turn the sandbox off
- A19 (holds)
- A20 Expect: the reference describes 0.42.0
- A21 Expect: version 0.42.0

## Reuse map

- For S1, S6, S12, S16, S21, S25: `plugins/workflow-core/tests/next-helpers.mjs` — `begin`, `toReview`, `answer`, `decide`, `text` — drive a run. `plugins/workflow-core/tests/helpers.mjs` — `createProject`, `patchRun`, `runOf`, `runScript` — projects and state.
- For S2: none found. `testOf` in `plugins/workflow-core/scripts/lib/spec.mjs` finds only test titles. No code reads assertions.
- For S3: `plugins/workflow-core/scripts/lib/red.mjs` — `stop`, `changedFiles`, `repoFiles`. `plugins/workflow-core/scripts/lib/git.mjs` — `git` — `git show` gives the old text of a file.
- For S5, S23: `plugins/workflow-core/scripts/lib/next-review.mjs` — `renderFacts`, `reviewCommits`.
- For S7: `plugins/workflow-core/scripts/lib/coverage.mjs` — `isTestFile` — already selects the files of the red state.
- For S8, S9: `plugins/workflow-core/scripts/lib/replay.mjs` — `snapshotTree`. `plugins/workflow-core/scripts/lib/runstate.mjs` — `snapshotRef`.
- For S10: `plugins/workflow-core/scripts/lib/next-actions.mjs` — `ask` — its `resume` value. `decide` already starts a round from it.
- For S13, S14, S17: `plugins/workflow-core/scripts/lib/lessons.mjs` — `readLessons`, `writeLessons`, `lessonsFor`.
- For S18: `plugins/workflow-core/scripts/lib/next-close.mjs` — `afterLearn`, `closeLearn`.
- For S19: `plugins/workflow-core/scripts/lib/report.mjs` — `lessonsText`.
- For S22: `node:crypto` — `createHash` — the hash of the question.
- For S23: `plugins/workflow-core/scripts/lib/runstate.mjs` — `addNoChange`. `plugins/workflow-core/scripts/lib/step-files.mjs` — `missingStepFiles` — finds the files that did not change. `plugins/workflow-core/scripts/lib/plan.mjs` — `fileExists`.
- For S24: `plugins/workflow-core/scripts/lib/failures.mjs` — `sandboxError`.
- For S4, S11, S15, S20, S26, S27: none found, each one edits existing text.

## Structure

- `plugins/workflow-core/scripts/lib/test-change.mjs` (new): compares the texts of tests. It has no git and no run state. `red.mjs` reads the files and calls it.
- `plugins/workflow-core/tests/v0420-fixes.test.mjs` (new): the tests of this release only.
- `.claude/workflow-lessons-waiting.md` (new): the script makes this file in a project when a lesson waits. This plan does not add it to the repo.
- New state: `testChanges`, `agreed` and `agreement` in `run.red`, `noChange` in the run, `key` in an `ask` event, `repeatedAsks` in the metrics.

## Out of scope

- A judge for the tests that change in the stage `tests`, before `red`. The plan and the reviewer cover them, as today.
- A run with no `red`, for example a quick feature run. There is no red state to compare with.
- A parser for the syntax of each language. It needs a new dependency.
- A higher cap, a cap for each role, and lessons for the curator or the documenter.
- The lessons that sceno already lost. The files of sceno do not change.
- `plugins/workflow-core/scripts/lib/replay.mjs`, `plugins/workflow-core/scripts/lib/failures.mjs` and `plugins/workflow-core/scripts/lib/summary.mjs` do not change.

## Size estimate

About 950 changed lines: 520 of tests, 330 of code and 100 of text.

## Tests

- New: `plugins/workflow-core/tests/v0420-fixes.test.mjs` (A1 to A21).
- Changed: the test "A6: continue sets sandboxOff" in `plugins/workflow-core/tests/v0390-fixes.test.mjs`.
- Look at the tests of `red`, `replay`, `lessons`, `close-report`, `next`, `runstate`, `v0341-fixes`, `v0400-fixes` and `v0410-fixes` when they fail. Their assertions must stay.
- Checks of the unit `app`: `format`, `test`, `plugin-validate`.

## Decisions

The decisions of the user are in the Interview part. The planner made the decisions below, and the user can change them at the approval of the plan:

- C, the sandbox. The text "a sandbox rule hides the file, or the install is broken" does not show the cause. So the first `continue` leaves the sandbox as it is. The sandbox goes off when the reason names it, or when the same failure comes back. The cost is one more question when a sandbox rule hides a file.
- One more assertion is not a changed expectation, because it makes the test stronger.
- "New in this run" counts by line. A new test in an old file is new. A changed line of an old test in that file goes to the user.
- A changed expectation also goes to the user when a reviewer asked for it. Today such a change passes with no question. This can add questions, and `metrics` shows them under `red`.
- A changed helper file with no test goes to the reviewer, also when it is older than the run.
- `continue` at a changed expectation sends the test back to the implementer. Today `continue` at a `red` question shows the same question again.
- The cap counts lessons with a role too. The 30 lessons and the 8000 characters stay.

Risks:

- The script does not see an expected value that is in a separate variable or in a helper. The reviewer gets the diff.
- The script knows a list of assertion names. A file with only other names gives a question, not a silent pass. In a file with both, the script does not see the other names, and the reviewer gets the diff.

Open questions: none.

## Execution

<!-- prose-ignore -->

Mode: full
Kind: feature
Plan file: docs/plans/workflow-core-0.42-plan.md

Continue with `workflow-core:feature-workflow`: step 0, then step 2 (`state start`), then run `wc.mjs next` and do its action, again and again, until `ACTION: report`.
