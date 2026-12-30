# workflow-core 0.41.0: no false questions about files, red and the environment

## Interview

Why: In the words of the user: "Важливо стабільність та ефективність плагіна" (the stability and the efficiency of the plugin are important).

Approach: Two releases, defects first. 0.41.0 has the defects and the files with no change. 0.42.0 has the test changes and the lessons.

- Q: How do we split the work into releases? — A: Two: defects first.
- Q: Where does the copy for `red` get the built packages, so that it does not see the new code? — A: Save `dist` at the time of `red`.
- Q: Who decides that a new test of this run can change with no question? — A: The script, then the reviewer. This is for 0.42.0.
- Q: The implementer says that a planned file needs no change. When does the run go on with no question? — A: For any file. The reviewer checks the reason.
- Q: How do we see on sceno that 0.41.0 works? — A: 10 runs without these failures.
- Q: Does the cycle of tests and code stay by items? — A: Yes, by items.

## Units, repos and files

Unit `app`, repo `.` (root `/Users/oleksandrbilyi/Projects/claude-plugins`), on the new branch `workflow-core-0.41.0` from `main`:

- `plugins/workflow-core/tests/v0410-fixes.test.mjs` (new)
- `plugins/workflow-core/tests/v0341-fixes.test.mjs`
- `plugins/workflow-core/scripts/agent-hook.mjs`
- `plugins/workflow-core/scripts/lib/failures.mjs`
- `plugins/workflow-core/scripts/lib/git.mjs`
- `plugins/workflow-core/scripts/lib/items.mjs`
- `plugins/workflow-core/scripts/lib/next-actions.mjs`
- `plugins/workflow-core/scripts/lib/next-close.mjs`
- `plugins/workflow-core/scripts/lib/next-review.mjs`
- `plugins/workflow-core/scripts/lib/next.mjs`
- `plugins/workflow-core/scripts/lib/plan.mjs`
- `plugins/workflow-core/scripts/lib/red.mjs`
- `plugins/workflow-core/scripts/lib/replay.mjs`
- `plugins/workflow-core/scripts/lib/report.mjs`
- `plugins/workflow-core/scripts/lib/result.mjs`
- `plugins/workflow-core/scripts/lib/runstate.mjs`
- `plugins/workflow-core/agents/implementer.md`
- `plugins/workflow-core/agents/reviewer.md`
- `plugins/workflow-core/templates/prompts/planner-item.md`
- `plugins/workflow-core/docs/reference.md`
- `plugins/workflow-core/docs/design.md`
- `plugins/workflow-core/CHANGELOG.md`
- `plugins/workflow-core/.claude-plugin/plugin.json`
- `.claude-plugin/marketplace.json`

## Causes that the code shows

- Moved file: `changedSince` runs `git diff --name-only` with rename detection, so the old path is not in the list.
- Repeated question: `decide` stores nothing for `keep`. `afterTester` then finds the same files again.
- False `passes without the code`: `withCopy` links each `node_modules` folder of the real tree. Its workspace links lead to the real packages and their new `dist`. `earlierWork` uses the same copy.
- Sandbox failures: no pattern in `failures.mjs` matches `EMFILE` or `connect EPERM`. In `red`, such a failure can also count as a good red result.
- "cannot make a worktree": the cause is not known, because `git()` discards the error text. A note in sceno says that one rerun with the sandbox off gave the same answer. The sceno repo uses the sha256 object format. That is a lead, not a cause.
- Planner usage: `keepPlannerUsage` and `recordUsage` save the total of the whole transcript each time.
- Item files: `itemText` writes only the Expect text. `stepLines` drops nested lines. `valueOf` cuts the first and the last backtick of a line.

## No-code option

none. `checks.sandbox: false` avoids the sandbox failures, but each project must set it. No config changes the other defects.

## Reference implementation

- Item state that later passes read: `offered` and `replanStart` in `plugins/workflow-core/scripts/lib/next.mjs`.
- Report line that the script parses: `Stop:` in `plugins/workflow-core/scripts/lib/result.mjs`.
- Environment tag: `dependencyError` in `plugins/workflow-core/scripts/lib/failures.mjs`.
- Release tests: `plugins/workflow-core/tests/v0400-fixes.test.mjs`.

## Items

### I1 — Moved, kept and unchanged files

Goal: a planned file that moved, that the user kept, or that needs no change gives no needless question and no round.
Files: `plugins/workflow-core/tests/v0410-fixes.test.mjs` (new), `plugins/workflow-core/scripts/lib/replay.mjs`, `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-actions.mjs`, `plugins/workflow-core/scripts/lib/result.mjs`, `plugins/workflow-core/scripts/lib/runstate.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/scripts/lib/report.mjs`, `plugins/workflow-core/agents/implementer.md`, `plugins/workflow-core/agents/reviewer.md`
Uses: the plan file docs/plans/workflow-core-0.41-plan.md for the full text of the criteria
Criteria: A1, A2, A3, A4
Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0410-fixes.test.mjs
Out of scope: runs with no items, which have no check of the step files

- S1 Add the tests A1 to A4 with the helpers of the existing tests. Files: `plugins/workflow-core/tests/v0410-fixes.test.mjs`
- S2 Add `--no-renames` to the diff of `changedSince`, so that a moved file gives its old and its new path. Files: `plugins/workflow-core/scripts/lib/replay.mjs`
- S3 Read each report line `No change: <path> — <reason>` in `parseImplementer`, with or without backticks around the path. Outside the stage `tests`, `recordResult` merges these entries by path into `noChange` of the item record. Name the line in the expected tail of the implementer. `setItem` deletes `noChange`. Files: `plugins/workflow-core/scripts/lib/result.mjs`, `plugins/workflow-core/scripts/lib/runstate.mjs`
- S4 In `afterTester`, keep only the `noChange` entries whose path is still missing in the diff. An entry of the implementer counts only when the file exists. Before the question about files that do not exist, save them as `goneFiles` of the run. `decide` always deletes `goneFiles`. For `keep`, it first adds each path to `noChange` with `kept: true` and the words of the user, then calls `proceed`. Thus no agent starts. Add to the text of the "Steps not done" round how to report a file that needs no change. Correct the meaning of `keep` in `MEANS`. Files: `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-actions.mjs`
- S5 Add the `noChange` entries of the item to the facts of the reviewer prompt, each with its reason. Add the section "Files with no change" to the report, from all items. Files: `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/scripts/lib/report.mjs`
- S6 Tell the implementer to use the `No change:` line, and not `Stop: plan change`, for a planned file that needs no change. Tell the reviewer to check each reason: a step that is not done is a blocking `plan` finding. Files: `plugins/workflow-core/agents/implementer.md`, `plugins/workflow-core/agents/reviewer.md`

### I2 — Saved builds for the copy

Goal: a test in the copy sees the built workspace packages of that moment, not the new ones.
Files: `plugins/workflow-core/tests/v0410-fixes.test.mjs`, `plugins/workflow-core/scripts/lib/replay.mjs`, `plugins/workflow-core/scripts/lib/runstate.mjs`, `plugins/workflow-core/scripts/lib/red.mjs`, `plugins/workflow-core/scripts/lib/next-close.mjs`
Uses: the plan file docs/plans/workflow-core-0.41-plan.md for the full text of the criteria
Criteria: A5, A6, A7, A8
Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0410-fixes.test.mjs
Out of scope: the copies of the parser reference and of the test reference in the checks

- S7 Add the tests A5 to A8. Use a small workspace: `node_modules/@x/contracts` is a relative link to a package with an ignored `dist`. Run the tests of A6 and A7 with a real `node --test` command. Files: `plugins/workflow-core/tests/v0410-fixes.test.mjs`
- S8 Add `saveBuilds(repo, dest)`. It finds the workspace packages that the `node_modules` folders link to: the real path is in the repo and outside `node_modules`. It skips names that start with a dot. It copies each ignored folder of these packages to `dest` with `COPYFILE_FICLONE`, without `node_modules`. It copies no single ignored files, so an `.env` file stays out. If a copy fails, it deletes `dest`. Files: `plugins/workflow-core/scripts/lib/replay.mjs`
- S9 Give `withCopy` an optional `builds` folder. If the folder exists, make a real folder in the copy for each `node_modules` folder (and scope folder) with a workspace link. Link each workspace package to its place in the copy, and each other entry to the real one. Then copy the saved builds into the copy. Without the folder, `withCopy` works as today. Files: `plugins/workflow-core/scripts/lib/replay.mjs`
- S10 Save the builds of each repo together with the snapshots `preflight`, `items/<id>` and `replan` in `snapshotRepos`, not with `review`. Add a helper for the folder `builds/<name>/<repo key>` in the state dir, with `root` for the key `.`. `clearRun` deletes all builds. Files: `plugins/workflow-core/scripts/lib/runstate.mjs`
- S11 In `runRed`, save the builds as `red` with the red snapshot. `replayCheck` gives them to the copy. `earlierWork` gives each of its two copies the builds of its own commit: the item start or the replan, and the start of the run. Files: `plugins/workflow-core/scripts/lib/red.mjs`
- S12 Delete the builds of the run in `showReport`, for each result. Files: `plugins/workflow-core/scripts/lib/next-close.mjs`

### I3 — Environment failures

Goal: a failure of the sandbox or of git starts no round, and does not look like a wrong test.
Files: `plugins/workflow-core/tests/v0410-fixes.test.mjs`, `plugins/workflow-core/tests/v0341-fixes.test.mjs`, `plugins/workflow-core/scripts/lib/failures.mjs`, `plugins/workflow-core/scripts/lib/red.mjs`, `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/git.mjs`, `plugins/workflow-core/scripts/lib/replay.mjs`
Uses: the plan file docs/plans/workflow-core-0.41-plan.md for the full text of the criteria
Criteria: A9, A10, A11, A12
Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0410-fixes.test.mjs
Out of scope: ECONNREFUSED and the other patterns that give pre-existing today

- S13 Add the tests A9 to A12. For A11 and A12, put a `git` stub first on the PATH. It fails for the chosen subcommand and calls the real git for all others. Files: `plugins/workflow-core/tests/v0410-fixes.test.mjs`
- S14 Add `sandboxError(text)` for `EMFILE: too many open files` and `connect EPERM <address>`. `dependencyError` also returns its reason, so that specs and checks without a parser get the tag `environment`, also for a touched spec. Files: `plugins/workflow-core/scripts/lib/failures.mjs`
- S15 In `runItems`, return `environment` when a test failed and its output or the output of the batched run matches `sandboxError`. Files: `plugins/workflow-core/scripts/lib/red.mjs`
- S16 In `redGate`, ask with the kind `environment` when `red` has the status `environment`. Then "continue" turns the sandbox off, as for the checks. Change the first sentence of the environment question to "Some checks did not run: the environment stopped them.", and correct the assertion of the old test. Files: `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/tests/v0341-fixes.test.mjs`
- S17 Add `gitTry`, which returns the output or the error text of git, and build `git` on it. When `git worktree add` fails, `withCopy` cleans the folder. It then writes the files of the commit with `read-tree` in a temporary index and `checkout-index --prefix`. If this fails too, the error has both texts of git. Files: `plugins/workflow-core/scripts/lib/git.mjs`, `plugins/workflow-core/scripts/lib/replay.mjs`
- S18 When the copy cannot run and a test file changed, mark the result of `red` as `unchecked`. `redQuestion` then says that the script could not check the changed tests, with the reason. For the status `test-changed`, its first line has the reason of `red`. The choices and their effects stay. Files: `plugins/workflow-core/scripts/lib/red.mjs`, `plugins/workflow-core/scripts/lib/next.mjs`

### I4 — Planner usage and item files

Goal: a run counts only its own planner work, and an item file has all that the plan says about the item.
Files: `plugins/workflow-core/tests/v0410-fixes.test.mjs`, `plugins/workflow-core/scripts/agent-hook.mjs`, `plugins/workflow-core/scripts/lib/runstate.mjs`, `plugins/workflow-core/scripts/lib/plan.mjs`, `plugins/workflow-core/scripts/lib/items.mjs`, `plugins/workflow-core/templates/prompts/planner-item.md`
Uses: the plan file docs/plans/workflow-core-0.41-plan.md for the full text of the criteria
Criteria: A13, A14, A15
Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0410-fixes.test.mjs
Out of scope: the usage of the implementers and the reviewers, whose names belong to one run

- S19 Add the tests A13 to A15. Files: `plugins/workflow-core/tests/v0410-fixes.test.mjs`
- S20 Keep the file `planner-counted.json` in the state dir: transcript path to the totals that a run already counted. A missing or broken file counts as empty. `keepPlannerUsage` saves the total minus the counted part, with the transcript path and the total. `startRun` takes that usage and sets the counted total. In an open run, `recordUsage` adds the new part to the entry of the planner, and sets the counted total. A new planner has another transcript, so it counts from zero. Files: `plugins/workflow-core/scripts/agent-hook.mjs`, `plugins/workflow-core/scripts/lib/runstate.mjs`
- S21 In `plan.mjs`, add one helper that removes backticks only when one pair holds the whole value. Use it in `valueOf` and `checkOf`. `stepLines` keeps the nested lines of a step in `more`, up to the next line with no indent. `criteria` does the same. Paths in `more` do not count as step files. Files: `plugins/workflow-core/scripts/lib/plan.mjs`
- S22 `itemText` writes the text of each criterion on an indented `Criterion:` line below its Expect line, with "(manual)" when it applies. It also writes the nested lines of criteria and steps. Tell the planner of a replan to keep these lines. Files: `plugins/workflow-core/scripts/lib/items.mjs`, `plugins/workflow-core/templates/prompts/planner-item.md`

### I5 — Metrics and release

Goal: the metrics can show if the release works, and the version is 0.41.0.
Files: `plugins/workflow-core/tests/v0410-fixes.test.mjs`, `plugins/workflow-core/scripts/lib/runstate.mjs`, `plugins/workflow-core/docs/reference.md`, `plugins/workflow-core/docs/design.md`, `plugins/workflow-core/CHANGELOG.md`, `plugins/workflow-core/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`
Uses: the plan file docs/plans/workflow-core-0.41-plan.md for the full text of the criteria
Criteria: A16, A17, A18
Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0410-fixes.test.mjs
Out of scope: old metrics lines, which have no questions

- S23 Add the tests A16 to A18. Files: `plugins/workflow-core/tests/v0410-fixes.test.mjs`
- S24 `recordMetrics` adds `asks`: the kind and the first line of each `ask` event. `metrics` shows the number of questions by kind, and the number of questions that repeat in one run. Files: `plugins/workflow-core/scripts/lib/runstate.mjs`
- S25 Update the docs: the saved builds and the limits of the replay, the environment patterns, the `No change:` line, `keep`, the state files and the metrics. Remove the limit about sibling workspace packages. Files: `plugins/workflow-core/docs/reference.md`, `plugins/workflow-core/docs/design.md`
- S26 Set the version 0.41.0 in both JSON files. Add `## 0.41.0 - 2026-12-30` as the first heading of the changelog, with an entry for each change. Files: `plugins/workflow-core/CHANGELOG.md`, `plugins/workflow-core/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`

## Acceptance criteria

- A1 A step names `old.ts` and `new.ts`, and the implementer moves the file with the same content. `next` starts the reviewers, with no question and no round.
- A2 A step names a file that does not exist, and the user answers `keep`. `next` starts the reviewers, and no implementer starts. After a fix round of the review, the question does not come back.
- A3 The report has `No change: src/keep.js — the generator gives the same file`, and the file exists. `next` starts the reviewers with no question and no round. The reviewer prompt and the final report have the path and the reason. This stays true after a fix round whose report has no such line.
- A4 A `No change:` line for a file that does not exist does not stop the question. An existing file with no line gets the "Steps not done" round, and its text names `No change:`.
- A5 `dist` of the linked package gives 1 when `saveBuilds` runs, and 2 later. A test in the copy with these builds reads 1. A third-party package still loads there. Without builds, the copy links as today.
- A6 After `red`, the implementer changes a test file and rebuilds the contract package. The test depends only on that package. `red` prints `RED: green`, with no question.
- A7 I1 rebuilds the package, and this makes a criterion of I2 true. `red` of I2 accepts it with the note "an earlier step".
- A8 The builds have no `.env` file and no `node_modules`. After the report action and after `state clear`, the state dir has no builds.
- A9 A touched spec that fails with `connect EPERM 127.0.0.1:5433`, and a lint check that fails with `EMFILE: too many open files, watch`, get the tag `environment`. `next` asks, and the round does not change. `ECONNREFUSED` keeps its tag of today.
- A10 In the stage `tests`, each new test fails with `connect EPERM`. `red` prints `RED: environment` and saves no red state. The question has the kind `environment`, and "continue" prints the `SANDBOX:` line.
- A11 `git worktree add` fails. The copy still has the files of the commit, and a changed test that is good gives `RED: green`.
- A12 `git worktree add` and `git checkout-index` both fail, and a test file changed. The question has the error text of git and "could not check the changed tests". It does not say that the tests do not fail as the plan expects. `accept` accepts the changed tests, and the run goes on.
- A13 One planner makes two plans in one session. The second run has only the tokens and the seconds after the start of the first run.
- A14 The same planner works again while the run is open. The run then has its first part plus the new part, and the next run does not count that part again.
- A15 The item file has the full text of each criterion, the nested lines of a step and the whole line "Uses: `a`, `b`". `itemsOf` reads the same checks, steps and command from that file.
- A16 A run with a `plan` question two times and one `red` question has three entries in `asks`. `metrics` shows `plan: 2`, `red: 1` and one repeated question.
- A17 `reference.md` names the saved builds, `EMFILE`, `No change:` and `planner-counted.json`. It has no text that the copy sees the current code of a sibling package.
- A18 The changelog has the heading `0.41.0 - 2026-12-30`, and its entry names the saved builds.
- A19 (manual) After the install, 10 runs on sceno have no repeated question and no question about a file with no change. They have no false `passes without the code` through `dist`, and no round for a sandbox failure. Use `metrics` and the saved reports.

## Tests first

Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0410-fixes.test.mjs

- A1 Expect: a moved file gives no question
- A2 Expect: a kept file is not asked again
- A3 Expect: a file with no change goes to the reviewer
- A4 Expect: the round names the No change line
- A5 Expect: the copy has the saved builds
- A6 Expect: a rebuilt package does not change the red copy
- A7 Expect: red accepts the rebuilt package of an earlier item
- A8 Expect: the saved builds have only build folders
- A9 Expect: a sandbox failure is environment
- A10 Expect: red reports a sandbox failure as environment
- A11 Expect: the copy works without a worktree
- A12 Expect: the question has the error of git
- A13 Expect: the second run counts only the new planner work
- A14 Expect: a replan adds only the new planner work
- A15 Expect: the item file has the full text
- A16 Expect: the metrics count the questions
- A17 Expect: the reference describes 0.41.0
- A18 Expect: version 0.41.0

## Reuse map

- For S1, S7, S13, S19, S23: `plugins/workflow-core/tests/next-helpers.mjs` — `begin`, `itemImpl`, `answer`, `decide`, `text` — drive a run. `plugins/workflow-core/tests/helpers.mjs` — `createProject`, `results`, `runOf` — projects and state.
- For S3: `plugins/workflow-core/scripts/lib/result.mjs` — `parseImplementer` — the pattern of the `Stop:` line.
- For S4: `plugins/workflow-core/scripts/lib/plan.mjs` — `pathExists`. `plugins/workflow-core/scripts/lib/step-files.mjs` — `missingStepFiles` — no change in it.
- For S5: `plugins/workflow-core/scripts/lib/next-review.mjs` — `renderFacts`. `plugins/workflow-core/scripts/lib/report.mjs` — `section`, `bullets`.
- For S8, S9: `plugins/workflow-core/scripts/lib/git.mjs` — `gitList` — the ignored folders. No existing helper reads workspace links: `workspacePackages` reads only package names.
- For S10, S11: `plugins/workflow-core/scripts/lib/runstate.mjs` — `snapshotRepos`, `projectState`.
- For S14, S15: `plugins/workflow-core/scripts/lib/failures.mjs` — `dependencyError` — the place of the new patterns.
- For S17: `plugins/workflow-core/scripts/lib/replay.mjs` — `withTempIndex` — the temporary index.
- For S18: `plugins/workflow-core/scripts/lib/red.mjs` — `stop` in `replayCheck`.
- For S20: `plugins/workflow-core/scripts/lib/usage.mjs` — `agentUsage` — the totals, with no change. `plugins/workflow-core/scripts/lib/runstate.mjs` — `takePlannerUsage`.
- For S21, S22: `plugins/workflow-core/scripts/lib/plan.mjs` — `criteria`, `stepLines`.
- For S24: `plugins/workflow-core/scripts/lib/runstate.mjs` — `summarizeMetrics`, `renderMetrics`.
- For S2, S6, S12, S16, S25, S26: none found, each one edits existing text or one call.

## Structure

- `plugins/workflow-core/tests/v0410-fixes.test.mjs` (new): the tests of this release only.
- No new module in `scripts/lib`. The builds belong to `replay.mjs`, which already makes the copy.
- New state: `noChange` in the item record, `goneFiles` in the run, `planner-counted.json` and the folder `builds` in the state dir.

## Out of scope

- 0.42.0, test changes. The user decided: the script, then the reviewer. No question comes when the test is new in this run, its assertion lines are the same, and it still fails without the code. The reviewer gets the diff. A changed expectation or an older test still goes to the user. In sceno, at least 8 of 24 such stops changed an expectation.
- 0.42.0, lessons. Lessons over the cap of 30 are kept until the user decides. A lesson can have a role, for example only for the planner. A lesson with no role goes to all agents, as today. Still open: where the refused lessons wait, and the exact format of the role.
- Do not change `plugins/workflow-core/scripts/lib/lessons.mjs`, `plugins/workflow-core/agents/curator.md` and `plugins/workflow-core/templates/prompts/curator-learn.md`.
- A mode for a user who is away, the findings of the spec stage and of the docs, and prettier for the spec files.
- A question to add a file to the plan. It still goes to the user.
- An integration suite that skips itself with no database. It gives "no test ran", as today.
- The parser reference and the test reference of the checks. Their copies still link the real packages.
- The files of the sceno project, and its lessons.

## Size estimate

About 900 changed lines: 500 of tests, 330 of code and 70 of text.

## Tests

- New: `plugins/workflow-core/tests/v0410-fixes.test.mjs` (A1 to A18).
- Changed: one assertion in `plugins/workflow-core/tests/v0341-fixes.test.mjs`, for the new first sentence of the environment question.
- Look at the tests of `replay`, `red`, `items`, `run-ease`, `runstate`, `failures`, `v0331-fixes`, `v0340-fixes` and `v0390-fixes` when they fail. Change an assertion only when this plan changes that behavior.
- Checks of the unit `app`: `format`, `test`, `plugin-validate`.

## Decisions

- The plan has items, also with one unit. Each item leaves the repo green.
- A `No change:` line counts only for a file that exists. A planned file that was never made still goes to the user.
- After `keep` at the question about missing files, the run goes on with no agent. The words of the user go to the reviewer as the reason.
- The saved builds replace my first idea to build in the copy. The builds are what the tests saw at that moment, also when they were old.
- The builds use disk space while the run is open. On APFS, the copies share their blocks.
- The version test of `close-report.test.mjs` already compares the three versions.
- No `claude.ai` session link in commits or in the PR.

Open questions:

- Why does `git worktree add` fail in sceno? After this release, the question shows the error text of git.
- Do the saved builds work in the real pnpm workspace of sceno? The tests use a small workspace. A19 shows the answer.

## Execution

<!-- prose-ignore -->

Mode: full
Kind: feature
Plan file: docs/plans/workflow-core-0.41-plan.md

Continue with `workflow-core:feature-workflow`: step 0, then step 2 (`state start`), then run `wc.mjs next` and do its action, again and again, until `ACTION: report`.
