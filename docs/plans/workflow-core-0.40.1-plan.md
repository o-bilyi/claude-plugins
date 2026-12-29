# workflow-core 0.40.1: the spec names the test that proved the criterion

## Interview

Why: The spec must show the correct test, because the planner reads it. The fix works when the new test fails first and then passes, and all entries in `docs/specs/app.md` point to their own tests.
Approach: Search the test file of the `Command:` line first, then the lines that this run added to the touched test files.

- Q: What is the scope of the repair? — A: Everything: S40 to S45, the 13 wrong `From:` lines, the 14 missing entries and S39.
- Q: How does the script find the test of a criterion? — A: The file from the plan first, then the new lines.
- Q: How does S39 come back? — A: With a shorter text: the changelog has the heading `## 0.39.0 - 2026-12-18`.
- Q: Is the version 0.40.1? — A: Yes. The test A25 and the entry S50 are corrected too.

## Units, repos and files

Unit `app`, repo `.`, branch `workflow-core-spec-pointers`.

- `plugins/workflow-core/tests/v0401-fixes.test.mjs` (new)
- `plugins/workflow-core/tests/v0400-fixes.test.mjs`
- `plugins/workflow-core/scripts/lib/spec.mjs`
- `plugins/workflow-core/scripts/lib/coverage.mjs`
- `plugins/workflow-core/scripts/lib/next-close.mjs`
- `docs/specs/app.md`
- `plugins/workflow-core/.claude-plugin/plugin.json`
- `.claude-plugin/marketplace.json`
- `plugins/workflow-core/CHANGELOG.md`
- `plugins/workflow-core/docs/reference.md`
- `plugins/workflow-core/docs/design.md`

## No-code option

None. No config value changes the choice of the test.

## Reference implementation

`plugins/workflow-core/scripts/lib/coverage.mjs`: `coverage` has the same problem with the IDs of old plans. It reads only the added lines of a touched test file.

## Root cause

Cause: `testOf` returns the first match for the criterion ID in all touched test files, in the order of the file names. It ignores the file of the `Command:` line, and it accepts a `test(` call inside a string.
Evidence: plugins/workflow-core/scripts/lib/spec.mjs:67

- Each release uses the IDs A1, A2 and so on again. The run 288658b3 also touched `close-report.test.mjs` and `v0390-fixes.test.mjs`, which come before `v0400-fixes.test.mjs`.
- Wrong pointers: A1, A2 and A9 to A12 matched `close-report.test.mjs`. This gave S40 to S45. For A1 and A2, the match was a fixture string.
- Wrong `From:` lines: A3 to A8 and A13 to A20 matched `v0390-fixes.test.mjs`. `specDelta` then took them for changes of S22 to S27 and S32 to S39. The script wrote the 13 `From:` lines, and the 14 criteria got no entry.
- S39: the curator proposed `replace S39 -> A25`, because the text of S39 was not true any more.
- A replay of `specDelta` on the old spec confirms this. With only `v0400-fixes.test.mjs`, it gives 25 new criteria and no changed entry.

## Steps

- S1 Add the tests A31 to A37 in the new file. Put the Expect text in each assertion. Import `next-close.mjs` as a namespace, and assert that `testsOf` is a function, so that A36 fails with an assertion and not with a load error. In the test A25, keep the title. Assert only that the changelog has the heading `## 0.40.0 - 2026-12-29`, and that this entry names the URL path rule. Find the entry by its heading, not by its position. Change no product code.
  Files: `plugins/workflow-core/tests/v0401-fixes.test.mjs` (new), `plugins/workflow-core/tests/v0400-fixes.test.mjs`
- S2 In `addedText`, add the parameter `reference = 'HEAD'`, use it in the `git diff` call, and export the function. The call in `coverage` stays as it is.
  Files: `plugins/workflow-core/scripts/lib/coverage.mjs`
- S3 Change `testOf` to `testOf(sources, id)`. `sources` is an ordered list of `{ file, text }`, and the first match wins. The function reads no files. Change `TEST_LINE` so that no quote or backtick comes before the `test(`, `it(` or `describe(` call on the line. Correct the comment.
  Files: `plugins/workflow-core/scripts/lib/spec.mjs`
- S4 Move the search of `specState` to an exported function `testsOf(model, planText, run)`, which returns the `found` list. `specState` calls it. For each criterion that is not manual, take the unit and the command of its item, else those of the Tests first part. Give `testOf` these sources, in this order:
  1. The added lines of each test file that the command names.
  2. The full text of these files.
  3. The added lines of the touched test files in `run.red.files`.
     Read the named files with `isTestFile` from the words of the command, without quotes. Resolve them from the unit folder. Skip a path that is not an existing file, or that is outside the repo. The added lines are the diff against `run.reference` of the repo, or against `HEAD` when it has no snapshot. A criterion with no match gets no entry, as today.
     Files: `plugins/workflow-core/scripts/lib/next-close.mjs`
- S5 Repair the spec file as the part "Spec repair" says. Change no other entry.
  Files: `docs/specs/app.md`
- S6 Set the version 0.40.1 in both JSON files. Add the changelog entry `## 0.40.1 - 2026-12-29` with a `### Fixed` list: the spec stage uses the test file of the command, then the added lines, and ignores a test call inside a string.
  Files: `plugins/workflow-core/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `plugins/workflow-core/CHANGELOG.md`
- S7 Add one or two sentences on the choice of the test: in the reference, to the bullet on the living spec; in the design doc, to the paragraph "Close stages".
  Files: `plugins/workflow-core/docs/reference.md`, `plugins/workflow-core/docs/design.md`

No project skill applies.

## Spec repair

All tests of the first and the fourth list are in `plugins/workflow-core/tests/v0400-fixes.test.mjs`. Copy each title exactly from that file.

New `Test:` line, with the same text and `Run:` line:

- S40: "A1: the next review has the decision of the user on a wrong finding"
- S41: "A2: the first pass of an item has a diff between two commits"
- S42: "A9: the reviewer prompt has the lessons of the unit"
- S43: "A10: the curator prompt has the lesson text and what the plugin handles"
- S44: "A11: a free red problem adds no signal"
- S45: "A12: red accepts a criterion that an earlier item made true"

Remove the `From:` line: S22, S23, S24, S25, S26, S27, S32, S33, S34, S35, S36, S37, S38.

New text. Keep the old text on a `From:` line, as the script does for a reworded entry:

- S39, between S38 and S40: "The changelog has the heading `## 0.39.0 - 2026-12-18`." Its test is "A20: 0.39.0" in `plugins/workflow-core/tests/v0390-fixes.test.mjs`. Its run line is `Run: 00fd3f28, 2026-12-18`. The old text is in `git show 553da66:docs/specs/app.md`.
- S50: "The changelog has the heading `## 0.40.0 - 2026-12-29`. Its entry names the URL path rule." The test and the run stay.

New entries after S54. The text is the criterion text from `docs/plans/workflow-core-0.40-plan.md`. The run line is `Run: 288658b3, 2026-12-29`:

- S55, criterion A3: "A3: the second pass has only the diff of the fix"
- S56, criterion A4: "A4: a later pass starts only the reviewers that the fix concerns"
- S57, criterion A5: "A5: the fix of should-fix findings is offered one time for each item"
- S58, criterion A6: "A6: the report keeps the skipped and the open should-fix findings"
- S59, criterion A7: "A7: each reviewer prompt has the severity rule"
- S60, criterion A8: "A8: a skipped script duplicate does not block again"
- S61, criterion A13: "A13: red accepts a criterion that a done step of a replanned item made true"
- S62, criterion A14: "A14: red refuses code from the run start and from the tests stage"
- S63, criterion A15: "A15: a failing (holds) test asks after one free try"
- S64, criterion A16: "A16: the answer at the holds ask decides"
- S65, criterion A17: "A17: the load error text names the stub, and the agents have the rules"
- S66, criterion A18: "A18: the plan check refuses a command path of the unit folder"
- S67, criterion A19: "A19: the plan check refuses a bare file name of a file in a folder"
- S68, criterion A20: "A20: the report asks to correct the plan text of a replanned item"

## Acceptance criteria

- A31 The command names `new.test.mjs`. The run also changes `a-old.test.mjs`, which has an older test with the ID A1. The spec entry of A1 names the test in `new.test.mjs`.
- A32 The spec has the entry S1 for the older A1 test of `a-old.test.mjs`. After the run of A31, the block of S1 is the same as before, with no `From:` line. The new criterion has its own entry, and no `curator-spec` starts.
- A33 The test file has the fixture line `"test('A1 fixture', () => {});",` before the real test "A1 one fails". The spec entry names "A1 one fails".
- A34 The command names no test file. The run adds a line without an ID to `a-old.test.mjs`, which has an older A1 test, and adds the new file `new.test.mjs`. The entry names the test in `new.test.mjs`.
- A35 The command names a file that has an older A1 test from before the run. The run adds a second A1 test below it. The entry names the second test.
- A36 The unit `web` is in the folder `apps/web`. The item I2 has this unit and its own command, with a test path from the unit folder. `testsOf` gives the criterion of I2 the test in that file, with a path from the repo root. The criterion of I1 gets the test of the I1 command.
- A37 The changelog has the heading `## 0.40.1 - 2026-12-29`, and its entry names the spec stage.
- A38 (manual) `docs/specs/app.md` agrees with each line of the part "Spec repair". The IDs S1 to S68 are there with no gap, and each entry names a test that exists and checks its text.
- A39 (manual) The reference and the design doc describe the order of S4.

## Tests first

Unit: app
Command: `node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0401-fixes.test.mjs`

- A31 Expect: the entry names the test file of the command
- A32 Expect: the old entry with the same ID does not change
- A33 Expect: a test call inside a string is not a test
- A34 Expect: the entry names a test that the run added
- A35 Expect: the added test comes before the older test
- A36 Expect: each criterion uses the command of its item
- A37 Expect: the changelog has version 0.40.1

## Reuse map

- S1: `plugins/workflow-core/tests/helpers.mjs` — `createProject`, `RUNNER`, `plan`, `results`, `wc`, `writeFile`, `modelOf`, `cleanup` — the projects, with the older test file in the first commit. `plugins/workflow-core/tests/next-helpers.mjs` — `CONFIG`, `RED`, `impl`, `nx`, `result`, `finishCode`, `answer`, `cleanFor`, `names`, `text` — the run.
- S1: `plugins/workflow-core/tests/spec.test.mjs` — `toClose`, `PLAN`, `entry`, `spec`, `blockOf` — the pattern to copy: they are local to that file. `plugins/workflow-core/tests/v0400-fixes.test.mjs` — `realI2`, `must` — the pattern for a project with its own files and for the assertions.
- S2: `plugins/workflow-core/scripts/lib/coverage.mjs` — `addedText` — the added lines, or the whole text of a new file.
- S3: `plugins/workflow-core/scripts/lib/spec.mjs` — `testOf`, `LITERAL` — the title match stays.
- S4: `plugins/workflow-core/scripts/lib/items.mjs` — `itemsOf` — the unit and command of an item. `plugins/workflow-core/scripts/lib/plan.mjs` — `criteria`, `testsFirst`. `plugins/workflow-core/scripts/lib/red.mjs` — `pathOf`, `unitOf`. `plugins/workflow-core/scripts/lib/coverage.mjs` — `isTestFile`, `addedText`.
- S5, S6, S7: none found.

## Structure

- `plugins/workflow-core/tests/v0401-fixes.test.mjs` (new): the tests of this release only.
- `testsOf` goes in `next-close.mjs`, not in `spec.mjs`. `report.mjs` imports `spec.mjs`, so an import of `red.mjs` there makes an import cycle.

## Out of scope

- The spec file of a run with items in two units: all entries still go to the file of the Tests first unit.
- A fixture inside a template string of more than one line: its lines can still look like a test. The order of S4 makes this less probable.
- A command with no test file, when the run changes the title of an older test with the same ID: the entry can still name the older test.
- A replanned item whose new command or criteria are only in its item file, and not in the plan.
- The spec files of other projects, for example the wrong S1 of the unit `api` in sceno.
- The curator prompt, and new unique IDs for criteria.
- The commit, the push and the PR.
- Do not change `plugins/workflow-core/evals/results/**`.

## Size estimate

About 340 changed lines: 180 of tests, 50 of code, 95 of the spec file and 15 of text.

## Tests

- New: A31 to A37. Changed: only A25 in `plugins/workflow-core/tests/v0400-fixes.test.mjs`.
- `plugins/workflow-core/tests/spec.test.mjs` and `plugins/workflow-core/tests/close-report.test.mjs` pass with no change. The test A12 of the second file checks that the three versions are equal.
- Checks of the unit `app`: `format`, `test`, `plugin-validate`.

## Decisions

- Full mode: the plan changes more than three files.
- The new criteria start at A31. The installed 0.40.0 runs the spec stage of this run and still has the bug. No test file has these IDs now, so it finds only the new tests.
- An entry that is missing is better than an entry with a wrong test. So the script does not search the old lines of a touched file that the command does not name.
- S5 repairs the spec by hand before the spec stage of this run. That stage then adds entries after S68.

## Open questions

None.

## Execution

Mode: full
Kind: bug
Plan file: docs/plans/workflow-core-0.40.1-plan.md
Continue with `workflow-core:feature-workflow`: step 0, then step 2 (`state start`), then run `wc.mjs next` and do its action, again and again, until `ACTION: report`.
