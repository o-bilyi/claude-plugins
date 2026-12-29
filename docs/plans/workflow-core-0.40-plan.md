# workflow-core 0.40.0: fewer fix rounds, better lessons, stronger red and plan checks

## Interview

Why: Fewer fix rounds without losing real bugs. The median in planner must drop from 6 rounds to 3 or fewer. No run goes over 10. The run still finds and fixes blocking bugs. The user agreed to this goal: "yes, agree".

Approach: A: Script and prompts. The script saves the code at each review pass, so later passes get only the diff of the fix. `next` offers to fix should-fix findings one time per item. All parts ship in one release, 0.40.0.

- Q: A test is marked `(holds)`, so it must pass before the code, but it fails. What must `red` do? — A: Ask me. The implementer gets one free try, then `next` stops and asks the user.
- Q: Which reviewers run again after a fix? — A: Only those that the fix concerns. The general reviewer always runs. A project reviewer runs when the fix changes files in its paths, or when the fix was for its own finding.
- Q: How strict must the new checks of `Command:` and `Files:` in a plan be? — A: Block only certain mistakes. The other rules are text for the planner.
- Q: Which approach do you want for the review loop? — A: A: Script and prompts.

## What the plugin covers today

- A criterion that an earlier step satisfies fails `red`. Today: not covered. Plan: S6: the script proves it with two copies.
- A `(holds)` mark on a criterion that needs new code. Today: fails, and uses rounds. Plan: S7: one free try, then an ask.
- A load error in `red`. Today: found, with 2 free tries. The text does not say what to do. Plan: S8: the text names the stub.
- The name filter matches no test. Today: found, with 2 free tries. For jest and vitest, the filter is not used. Plan: S8, S10: no signal, and a planner rule.
- Paths of `Command:` relative to the unit. Today: not covered. Plan: S9: the plan check fails.
- Criterion IDs repeat across test files. Today: jest and vitest read only the touched test files. Plan: S10: a planner rule.
- `Files:` with a bare file name. Today: not covered. Plan: S9: the plan check fails.
- `Files:` with files that the item does not change. Today: a missing file asks (0.39.0). An unchanged file uses a round. Plan: S10: a planner rule.
- The plan text after a plan change. Today: not covered. Plan: S11: the report lists it as work to do.
- `git diff <sha>` shows an untracked file as deleted. Today: not covered. Plan: S2: a diff between two snapshots.

## Units, repos and files

Unit `app`, repo `.` (root `/Users/oleksandrbilyi/Projects/claude-plugins`):

- `plugins/workflow-core/tests/v0400-fixes.test.mjs` (new)
- `plugins/workflow-core/scripts/prompt-hook.mjs` (new)
- `plugins/workflow-core/hooks/hooks.json`
- `plugins/workflow-core/scripts/lib/next-review.mjs`
- `plugins/workflow-core/scripts/lib/next-actions.mjs`
- `plugins/workflow-core/scripts/lib/next-close.mjs`
- `plugins/workflow-core/scripts/lib/next.mjs`
- `plugins/workflow-core/scripts/lib/runstate.mjs`
- `plugins/workflow-core/scripts/lib/scope.mjs`
- `plugins/workflow-core/scripts/lib/red.mjs`
- `plugins/workflow-core/scripts/lib/plan.mjs`
- `plugins/workflow-core/scripts/lib/report.mjs`
- `plugins/workflow-core/scripts/lib/usage.mjs`
- `plugins/workflow-core/scripts/lib/spec.mjs`
- `plugins/workflow-core/templates/prompts/reviewer.md`
- `plugins/workflow-core/templates/prompts/curator-learn.md`
- `plugins/workflow-core/agents/reviewer.md`
- `plugins/workflow-core/agents/curator.md`
- `plugins/workflow-core/agents/planner.md`
- `plugins/workflow-core/agents/implementer.md`
- `plugins/workflow-core/docs/design.md`
- `plugins/workflow-core/docs/reference.md`
- `plugins/workflow-core/CHANGELOG.md`
- `plugins/workflow-core/.claude-plugin/plugin.json`
- `.claude-plugin/marketplace.json`
- `plugins/workflow-core/tests/v0390-fixes.test.mjs`
- `plugins/workflow-core/tests/close-report.test.mjs`

Part 0 is done and not committed: the URL path rule in `plugins/workflow-core/scripts/lib/plan.mjs`, its test in `plugins/workflow-core/tests/v0390-fixes.test.mjs`, and `.claude/workflow-lessons.md`. Keep these changes.

## No-code option

none. A lower `process.maxRounds` ends a run earlier, but it does not stop repeated findings.

## Reference implementation

- Snapshots: the item start in `startItem` of `plugins/workflow-core/scripts/lib/runstate.mjs`.
- A check in a copy: `runCopy` in `plugins/workflow-core/scripts/lib/red.mjs`.
- Hook: `plugins/workflow-core/scripts/plan-hook.mjs`.
- Release tests: `plugins/workflow-core/tests/v0390-fixes.test.mjs`.

## Steps

- S1 Add the tests of A1 to A25 and the stubs that they import. Name each test `A<n>: …`. For A12 to A14, use a real `node --test` command, because the stub runner cannot tell two copies apart.
  Files: `plugins/workflow-core/tests/v0400-fixes.test.mjs`
- S2 Review diff. In `startReview`, make a snapshot of each repo with the ref `review`, and keep it in `run.reviewed` as `{ item, commits }`. `reviewRead` prints `git -C <repo> diff <from> <to>` with two commits. On the first pass, `<from>` is the item start, or `run.reference` in a run with no items. On a later pass of the same item, `<from>` is the snapshot of the last pass. Then the prompt says: review only the fix and what it affects. If a snapshot is missing, print the text of today. Add `review` and `replan` to `SNAPSHOT_REFS`.
  Files: `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/scripts/lib/runstate.mjs`
- S3 Finding states. In `recordReview`, mark an older finding of the item as `replaced` only when it is blocking or has `sent: true`. The other should-fix findings stay open. Add `openFindings(run)` in `next-review.mjs`: the should-fix findings of the item that are not replaced. It replaces `lastFindings`. On a later pass, the reviewer prompt lists the findings that went to the fix, and the open findings. The reviewer checks each fix, reports a finding that is not fixed again, and does not repeat an open one. Give each line its pass number, because the IDs start again in each pass.
  Files: `plugins/workflow-core/scripts/lib/runstate.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/templates/prompts/reviewer.md`
- S4 Decisions and one offer. In `decide`, for the asks `item`, `finding`, `review` and `round`, add `{ item, kind, text, words }` to `run.decisions`. `text` has the lines of the findings; for `finding`, it has the reason and the line of each finding that the reason names. The reviewer prompt lists the decisions of the item with the words of the user. A reviewer can report such a finding again only with new evidence, and must name it. In `afterReview`, leave out a script duplicate whose summary is in a `finding` decision. In `itemDone`, ask only when the item record has no `offered`, then set it. `fix` sends all open findings and marks them `sent`. After the offer, open findings add an event, and the next item starts. In the report, each should-fix line has its pass number.
  Files: `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/scripts/lib/report.mjs`, `plugins/workflow-core/templates/prompts/reviewer.md`
- S5 Reviewers of a later pass, and the severity rule. `matchedReviewers` takes the list of files. In `reviewerBlocks`, first give the names to all matched agents, so that a name is stable. On a later pass, keep the general reviewer. Also keep each agent whose paths match a file of the fix, or whose finding went to the fix. Write this rule in the prompt and in `reviewer.md`. A wrong result that a user can reach, lost data or a security hole is blocking, never should-fix. In `reviewer.md`, use the diff command of the prompt first. Before reporting a deleted file, check `git status` and the working copy.
  Files: `plugins/workflow-core/scripts/lib/scope.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/templates/prompts/reviewer.md`, `plugins/workflow-core/agents/reviewer.md`
- S6 Earlier work in `red`. In the stage `tests`, an `Expect:` test can pass before the code. Then run it in two copies with the current test files. The first copy is the item start, or for a replanned item the snapshot that `startReplan` makes and keeps as `replanStart`. The second copy is `run.reference`. If the test passes in the first and fails in the second, accept it with the note `holds: an earlier step of this run made it true`. Keep its ID in `run.red.holds`. In all other cases, the problem of today stays. The later `red` calls and `criteriaHold` treat these IDs as `(holds)`.
  Files: `plugins/workflow-core/scripts/lib/red.mjs`, `plugins/workflow-core/scripts/lib/next.mjs`
- S7 A `(holds)` test that fails. In `redGate` at the stage `tests`, look at the failed criteria that are not free. If all of them are `(holds)`, send one message with no round, and set `run.holdsTried`. The message says: fix the test when its setup is wrong, else report. The next time, ask with the new kind `holds`. `continue` means that the mark is wrong. The IDs go to `run.notHolds`. Then `red` treats them as new tests that must fail with no load error. `keep` means that the mark is right: the words go to the implementer. `stop` ends the run. `startItem` for a new item and `setItem` clear both fields.
  Files: `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-actions.mjs`, `plugins/workflow-core/scripts/lib/red.mjs`, `plugins/workflow-core/scripts/lib/runstate.mjs`
- S8 Red texts and signals. The load error text adds: `add a stub with the real exports, or import an existing entry point`. A failed `red` call adds a `test` signal only for the problems that are not free.
  Files: `plugins/workflow-core/scripts/lib/red.mjs`
- S9 Plan check. Read each `Command:` line with its unit. Add a problem for `pnpm --dir` or `pnpm -C`. Add a problem for a path that starts with the unit folder, when it does not exist from inside the unit. On a `Files:` line, add a problem for a bare name when a tracked file in a folder has that name. Skip a name with a "(new)" mark, and a file at the project root or a repo root. The text tells the planner to write the full path.
  Files: `plugins/workflow-core/scripts/lib/plan.mjs`
- S10 Planner and implementer rules. In `planner.md`: `Files:` lists only files that the item changes, with full paths and without files that were dirty before. `Command:` runs in the unit folder, names the test file, and matches the planned test title. Mark `(holds)` only when the current code passes the test, and trace each criterion against the earlier items. In `implementer.md`: before `red`, make a stub with the real exports for each new module. If a `(holds)` test fails and its setup is right, report it.
  Files: `plugins/workflow-core/agents/planner.md`, `plugins/workflow-core/agents/implementer.md`
- S11 Plan text after a replan. When an item has `replanned`, `showReport` adds one line to the work after the report. The line says: correct the plan file for these items, with its known limits and counts.
  Files: `plugins/workflow-core/scripts/lib/next-close.mjs`
- S12 Lessons. Move `lessonLines` from `next.mjs` to `next-actions.mjs`, and add its lines to the reviewer prompt. The `curator-learn` prompt has the text of all lessons, not only the count. It also lists what the plugin handles alone. These are load errors, no test ran, a criterion that passes early, a wrong `(holds)` mark, and wrong `Command:` or `Files:` paths. The curator proposes nothing for these, and no lesson that repeats another one.
  Files: `plugins/workflow-core/scripts/lib/next-actions.mjs`, `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`, `plugins/workflow-core/scripts/lib/next-close.mjs`, `plugins/workflow-core/templates/prompts/reviewer.md`, `plugins/workflow-core/templates/prompts/curator-learn.md`, `plugins/workflow-core/agents/curator.md`
- S13 Small bugs. `agentUsage` skips the `attachment` entries of the type `queued_command`: Claude Code writes them again with old times. `estimateOf` reads only the part with the title "Size estimate". `renderSpec` writes a blank line after each `### S` heading.
  Files: `plugins/workflow-core/scripts/lib/usage.mjs`, `plugins/workflow-core/scripts/lib/report.mjs`, `plugins/workflow-core/scripts/lib/spec.mjs`
- S14 Plan mode. Add `prompt-hook.mjs` (new) on `UserPromptSubmit`. In a project with a config, with `permission_mode` equal to `plan`, it prints `additionalContext` one time for each session. The text names the skill `workflow-core:feature-workflow` and the plan template, for a prompt that asks for a change. The session ID goes to the file `plan-hint` in the state dir. A payload with no `permission_mode` gives no output.
  Files: `plugins/workflow-core/scripts/prompt-hook.mjs`, `plugins/workflow-core/hooks/hooks.json`
- S15 Release. Update the review, red, lessons, hooks and asks texts in the docs. Set the version 0.40.0 in both JSON files. Add `## 0.40.0 - 2026-12-29` as the first changelog heading, with an entry for Part 0. The test A20 of 0.39.0 checks only that the changelog still has its heading. The test A12 of `close-report.test.mjs` checks only that the three versions are equal.
  Files: `plugins/workflow-core/docs/design.md`, `plugins/workflow-core/docs/reference.md`, `plugins/workflow-core/CHANGELOG.md`, `plugins/workflow-core/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `plugins/workflow-core/tests/v0390-fixes.test.mjs`, `plugins/workflow-core/tests/close-report.test.mjs`

## Acceptance criteria

- A1 The implementer ends with `Stop: wrong finding — reviewer B1 — …`, and the user answers "continue" with "skip it, by design". The next reviewer prompt has the line of B1, the words "skip it, by design" and the words "new evidence".
- A2 On the first pass of an item, the prompt has `git -C <repo> diff <from> <to>` with two commits. That diff shows a new untracked file as added. A file that was untracked before the item is not shown as deleted.
- A3 On the second pass of the item, `<from>` is the `<to>` of the first pass. The prompt says to review only the fix, and lists the findings that went to the fix with their pass number. The first pass of the next item starts from its item start.
- A4 The config has the reviewer `acme:style` with the path `a.ts`. A fix that changes only `b.ts` starts only `reviewer`. A fix that changes `a.ts` starts both. If `acme:style` had a finding that went to the fix, both start.
- A5 The user answers `fix` at the item ask, and the second pass gives a new should-fix finding. `next` starts I2 with no ask, and the events name the finding count.
- A6 The report lists a should-fix finding that the user skipped, and one that a later pass left open. It does not list a finding that went to the fix and did not come back.
- A7 The prompt of `reviewer` and the prompt of `acme:style` both have the rule with "lost data" and "never should-fix".
- A8 The user skips the finding `script D1`. The next pass with the same duplicate has no blocking finding.
- A9 The lessons file has lines for `[all]`, `[app]` and `[web]`. The reviewer prompt of a run in the unit `app` has the first two, and not the third.
- A10 The `curator-learn` prompt has the text of each lesson, and the list of what the plugin handles.
- A11 A `red` call with only load errors or "no test ran" adds no signal. A call with a test that passes early, and that no earlier step explains, adds one `test` signal.
- A12 I1 makes a criterion of I2 true. `red` of I2 accepts it with the note "an earlier step", and the final `red` is green.
- A13 A replanned item has a done step that makes a criterion true. `red` accepts it with the same note.
- A14 A test that also passes on the code from the run start gives `not-red`. A test that passes only because of code from the stage `tests` also gives `not-red`.
- A15 A `(holds)` test fails with an assertion. The first time, `next` sends a message, and the round does not change. The second time, `next` asks with the kind `holds`, and the question names the criterion.
- A16 At that ask, `continue` makes `red` accept the failing test, and the implementer gets the message to write the code. `keep` sends the words of the user to the implementer.
- A17 The load error text of `red` has "add a stub with the real exports". `planner.md` and `implementer.md` have the rules of S10.
- A18 For the unit `web` in `apps/web`, the plan check fails on `pnpm --dir apps/web test {id}` and on the path `apps/web/tests/a.test.ts` in a command. The path `tests/a.test.ts` passes.
- A19 The bare name `_layout.tsx` on a `Files:` line fails when the tracked file is `app/_layout.tsx`. A bare name at the project root passes, and a bare name marked "(new)" passes.
- A20 The report action of a run with a replanned I2 tells the main session to correct the plan file for I2. A run with no replan has no such line.
- A21 A transcript has a `queued_command` attachment with an old time after the first prompt. `agentUsage` gives the active seconds of the two turns, and not a negative number.
- A22 The Interview has "After the size estimate grew to 1,400 lines, the user split 3b" and the next line has "3b". With a Size estimate part of "About 1,165 handwritten lines", `estimateOf` gives 1165.
- A23 `writeSpec` writes a blank line after each `### S1` heading. `parseSpec` reads the same entries again, also from a file with no blank line.
- A24 The hook gets a prompt with `permission_mode: "plan"`. It prints a context with `workflow-core:feature-workflow`. The second prompt of the same session, another mode, no mode and a project with no config give no output.
- A25 `plugin.json`, `marketplace.json` and the first changelog heading have the version 0.40.0. The changelog names the URL path rule.
- A26 (manual) After the install, a first prompt in native plan mode loads the skill before the plan is written.

## Tests first

Unit: app
Command: node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0400-fixes.test.mjs

- A1 Expect: the reviewer prompt has the decision of the user
- A2 Expect: the first pass has a diff between two commits
- A3 Expect: the second pass has only the diff of the fix
- A4 Expect: only the reviewers of the fix start
- A5 Expect: the fix is offered one time for each item
- A6 Expect: the report keeps the open should-fix findings
- A7 Expect: each reviewer prompt has the severity rule
- A8 Expect: a skipped duplicate does not block again
- A9 Expect: the reviewer prompt has the lessons of the unit
- A10 Expect: the curator prompt has the lesson text
- A11 Expect: a free red problem adds no signal
- A12 Expect: red accepts the work of an earlier item
- A13 Expect: red accepts the done steps of a replanned item
- A14 Expect: red refuses code from the tests stage
- A15 Expect: a failing holds test asks after one free try
- A16 Expect: the answer at the holds ask decides
- A17 Expect: add a stub with the real exports
- A18 Expect: the plan check refuses a command path of the unit folder
- A19 Expect: the plan check refuses a bare file name
- A20 Expect: the report asks to correct the plan text
- A21 Expect: a queued command does not change the active time
- A22 Expect: the estimate comes from its own part
- A23 Expect: a blank line follows the spec heading
- A24 Expect: the hook names the skill in plan mode
- A25 Expect: version 0.40.0

## Reuse map

- S1: `plugins/workflow-core/tests/helpers.mjs` — `createProject`, `createWorkspace`, `runScript`, `patchRun` — projects and script runs. `plugins/workflow-core/tests/next-helpers.mjs` — `begin`, `toItemAsk`, `toI2`, `answer`, `decide`, `text` — drive a run to a stage.
- S2: `plugins/workflow-core/scripts/lib/replay.mjs` — `snapshotTree` — the commit of each pass. `plugins/workflow-core/scripts/lib/runstate.mjs` — `snapshotRef` — the ref.
- S3: `plugins/workflow-core/scripts/lib/next-review.mjs` — `findingLines` — the lines of the findings.
- S4: `plugins/workflow-core/scripts/lib/next-actions.mjs` — `itemRecord`, `ask`; `plugins/workflow-core/scripts/lib/runstate.mjs` — `addEvent`.
- S5: `plugins/workflow-core/scripts/lib/replay.mjs` — `changedSince` — the files of the fix. `plugins/workflow-core/scripts/lib/scope.mjs` — `matchedReviewers` — the path match.
- S6: `plugins/workflow-core/scripts/lib/red.mjs` — `runCopy`, `noTest` — the test in a copy. `plugins/workflow-core/scripts/lib/replay.mjs` — `snapshotTree` — the replan snapshot.
- S7: `plugins/workflow-core/scripts/lib/next-actions.mjs` — `sendMessage`, `ask`, `VALID`, `MEANS_OF` — the free message and the new ask. The count follows `freeTries` in `redGate`.
- S8: `plugins/workflow-core/scripts/lib/lessons.mjs` — `addSignal`; the `free` field of a criterion in `runRed`.
- S9: `plugins/workflow-core/scripts/lib/plan.mjs` — `testsFirst`, `itemsOf`, `pathsOn`, `marked`; `plugins/workflow-core/scripts/lib/git.mjs` — `gitList` — the tracked files.
- S11: `plugins/workflow-core/scripts/lib/next-close.mjs` — the `todo` text of `showReport`.
- S12: `plugins/workflow-core/scripts/lib/lessons.mjs` — `lessonsFor`, `readLessons`.
- S13: `plugins/workflow-core/scripts/lib/plan.mjs` — `parts` — find the Size estimate part.
- S14: `plugins/workflow-core/scripts/plan-hook.mjs` — its structure and imports; `plugins/workflow-core/scripts/lib/plan.mjs` — `PLAN_TEMPLATE`.
- S10, S15: none found.

## Structure

- `plugins/workflow-core/scripts/prompt-hook.mjs` (new): the plan mode hint only.
- `plugins/workflow-core/tests/v0400-fixes.test.mjs` (new): the tests of this release only.
- No new module in `scripts/lib`. The new state is in `run.json`: `reviewed`, `decisions`, `holdsTried`, `notHolds`, `offered` and `replanStart`.

## Out of scope

- Changes to the lessons files of the planner, sceno and trimble-app repos. Delete those lessons after the install, in each project.
- A fix offer for the last item. As today, its should-fix findings go to the report.
- A match between old and new findings by the script. An open finding that a later fix solves by accident stays in the report.
- Old metrics lines: their `agentSeconds` stay wrong.
- The spec links an entry to the first test file that has its criterion ID. In sceno, the entry S1 of the unit `api` names a test of the web app, so this is wrong when IDs repeat. This needs its own plan.
- A lower default of `process.maxRounds`.
- Do not change `plugins/workflow-core/skills/feature-workflow/SKILL.md`.
- Do not change `plugins/workflow-core/evals/results/**`.

## Size estimate

About 1,100 changed lines: 600 of tests, 380 of code and 120 of text.

## Tests

- New: `plugins/workflow-core/tests/v0400-fixes.test.mjs` (A1 to A25).
- Part 0 has its test already: "a URL path is not a file, except on a Files: line" in `plugins/workflow-core/tests/v0390-fixes.test.mjs`.
- Look at these when they fail: `plugins/workflow-core/tests/items-run.test.mjs`, `plugins/workflow-core/tests/runstate.test.mjs`, `plugins/workflow-core/tests/lessons.test.mjs`, `plugins/workflow-core/tests/spec.test.mjs`, `plugins/workflow-core/tests/red.test.mjs`, `plugins/workflow-core/tests/v0332-fixes.test.mjs`. Change an assertion only when this plan changes that behavior.
- Checks of the unit `app`: `format`, `test`, `plugin-validate`.

## Decisions

- One release and no items: the plan changes one unit.
- The preflight will show the 3 dirty files of Part 0. They are part of the task.
- `red` needs two copies to accept an early pass. One copy of the run start is not enough: it would also accept code that the implementer wrote in the stage `tests`.
- The goal of the user needs real runs. After about 10 planner runs, compare `wc.mjs metrics` with today: median 6 rounds, worst 33.

Open questions:

- Does the `UserPromptSubmit` payload have `permission_mode` in the installed Claude Code? The hook docs of Anthropic's `plugin-dev` plugin list it as a common field, but no live payload was seen. Without it, the hook prints nothing, and A26 shows this.

## Execution

<!-- prose-ignore -->

Mode: full
Kind: feature
Plan file: docs/plans/workflow-core-0.40-plan.md

Continue with `workflow-core:feature-workflow`: step 0, then step 2 (`state start`), then run `wc.mjs next` and do its action, again and again, until `ACTION: report`.
