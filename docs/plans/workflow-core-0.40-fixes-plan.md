# workflow-core 0.40.0: fix the review findings F1 to F4

## Interview

Why: Reviewers must not miss real problems; the four new tests and the full test suite pass.

## Units, repos and files

Unit `app`, repo `.`, branch `workflow-core-0.40.0`.

- `plugins/workflow-core/scripts/lib/next-review.mjs`
- `plugins/workflow-core/scripts/lib/next.mjs`
- `plugins/workflow-core/scripts/lib/plan.mjs`
- `plugins/workflow-core/tests/v0400-fixes.test.mjs`
- `plugins/workflow-core/CHANGELOG.md`
- `plugins/workflow-core/docs/reference.md`
- `plugins/workflow-core/docs/design.md`

## No-code option

None. No config value changes these behaviors.

## Reference implementation

`plugins/workflow-core/scripts/lib/next-review.mjs`: `reviewRead` and `decisionLines` already build these parts of the reviewer prompt.

## Root cause

Cause: The review loop loses information that the reviewers need, and one plan check is too broad.
Evidence: plugins/workflow-core/scripts/lib/next-review.mjs:89, plugins/workflow-core/scripts/lib/next.mjs:783, plugins/workflow-core/scripts/lib/plan.mjs:264, plugins/workflow-core/scripts/lib/next-review.mjs:145

- F1: the first pass of a run without items starts from `run.reference`. That snapshot already has the changes of the dirty files.
- F2: the entry in `run.decisions` has no `choice`, so `decisionLines` cannot print it.
- F3: the `pnpm` check comes before the `own.dir === '.'` skip, and it does not read the target of the option.
- F4: `reviewerBlocks` keeps only the reviewers of the fix on a later pass. It does not check if the mode changed in that pass.

## Steps

- S1 Add the tests A26, A27, A28 and A29 before the test A25. Use the local helpers of the file. Put the Expect text in each assertion with `must`. Change no product code.
  Files: `plugins/workflow-core/tests/v0400-fixes.test.mjs`
- S2 F1. In `decide`, keep the words of a `preflight` answer in `run.dirtyWords`. In `reviewRead`, add a block on the first pass of a run without items, when `run.dirty` is not empty. The block has these parts:
  1. The names in `run.dirty`, with the text that the diff above does not have their earlier changes.
  2. The words of the user on these files.
  3. The rule: review these changes too, unless the words of the user exclude them.
  4. For each repo, `git -C <repo> show <sha>` with the sha of `run.reference`. The parent of that snapshot is `HEAD` at the preflight, so the command also shows new files. Leave out a repo with no sha.
     Files: `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`
- S3 F2. In `decide`, add `choice` to the entry of `run.decisions`. In `decisionLines`, print one line before "The words of the user:". For `continue` at a `finding` or `item` question, print "The user skipped these findings." For all other entries, print "The user sent these findings to the fix. Report each one again when the fix did not solve it." Keep the format of the other lines.
  Files: `plugins/workflow-core/scripts/lib/next.mjs`, `plugins/workflow-core/scripts/lib/next-review.mjs`
- S4 F3. In `checkPlan`, move the `pnpm` check after the `own.dir === '.'` skip. Read the target of `--dir` or `-C`, after a space or `=`, without quotes and without a `./` at the start. Report the command only when the target is equal to `own.dir` and does not exist from inside the unit. The token loop below already reports a target that starts with the unit folder and a slash. Name the option and the unit folder in the message.
  Files: `plugins/workflow-core/scripts/lib/plan.mjs`
- S5 F4. In `reviewCommits`, also return the commits of a first pass: the item start, else `run.reference`. In `reviewerBlocks`, find the pass that changes the mode: `found.quickExceeded` is set and `commits.later` is true. In that pass, keep all matched reviewers. Give each project reviewer the first-pass text of `reviewRead`, with the diff from the first commits. The general reviewer keeps the later-pass text. Later passes keep the rule of today.
  Files: `plugins/workflow-core/scripts/lib/next-review.mjs`
- S6 Correct the texts of the changed behavior. Change only these sentences:
  1. In the 0.40.0 entry of the changelog, correct the lines about the review pass and about the `Command:` lines.
  2. In the reference, correct the `Command:` sentence about `pnpm`, and the bullet "The first review pass of an item".
  3. In the design doc, correct the sentence "A later pass gets only the diff of the fix".
     Files: `plugins/workflow-core/CHANGELOG.md`, `plugins/workflow-core/docs/reference.md`, `plugins/workflow-core/docs/design.md`

No project skill applies.

## Acceptance criteria

- A26 The run has no items. The file `old.txt` is new before the run, and the user answers the preflight question with "yes, part of the task". The first `reviewer` prompt names `old.txt` and has these words. The `git show` command of the prompt lists `old.txt`. In a run with no dirty files, the prompt has no such block.
- A27 The user answers "continue" at a `finding` question. The next `reviewer` prompt has "The user skipped these findings". In a second run, the user answers "continue" with "go on" at a `review` question. The next `reviewer` prompt has "The user sent these findings to the fix", and not the skip text.
- A28 In a unit with `dir: '.'`, the plan check accepts `pnpm -C tools/x test {id}`. In the unit `web` in `apps/web`, it accepts `pnpm -C ../shared test {id}`. It refuses `pnpm --dir apps/web test {id}`, `pnpm --dir=apps/web test {id}` and `pnpm -C ./apps/web test {id}`.
- A29 A quick run has the reviewer `acme:style` with the path `a.ts`. The first pass changes `a.ts` and starts only `reviewer`. The fix changes only `b.ts` and `c.ts`, so the run has four files and changes to full mode. The second pass starts `reviewer` and `style`. The diff of `style` starts from `run.reference`. The diff of `reviewer` starts from the last commit of the first pass.
- A30 (manual) The changelog, the reference and the design doc describe the behavior of A26 to A29, and no other text in them changed.

## Tests first

Unit: app
Command: `node --test --test-name-pattern '^{id}\b' plugins/workflow-core/tests/v0400-fixes.test.mjs`

- A26 Expect: the first pass names the dirty files of the task
- A27 Expect: the prompt tells a skip from a fix
- A28 Expect: the plan check refuses only the unit folder
- A29 Expect: the pass that changes the mode starts each matched reviewer

## Reuse map

- S1: `plugins/workflow-core/tests/v0400-fixes.test.mjs` — `must`, `reviewerPrompts`, `onlyGeneral`, `BLOCKING`, `check`, `DIFF` — the assertions, the prompts and the plan check. The test A18 shows the project with the unit `web`.
- S1: `plugins/workflow-core/tests/next-helpers.mjs` — `begin`, `toReview`, `answer`, `decide`, `nx`, `result`, `impl`, `MANY_ROUNDS`, `FEW_ROUNDS` — the run. Import `FEW_ROUNDS` for the `review` question of A27.
- S1: `plugins/workflow-core/tests/helpers.mjs` — `plan` — the quick bug plan of A29: `plan({ mode: 'quick', kind: 'bug', extra })`. Its `extra` has a Root cause part with `Cause:` and `Evidence:`.
- S2: `plugins/workflow-core/scripts/lib/next.mjs` — `runPreflight` — it already saves `run.dirty` and `run.reference`.
- S3: `plugins/workflow-core/scripts/lib/next-review.mjs` — `decisionLines` — it prints the new line.
- S4: `plugins/workflow-core/scripts/lib/plan.mjs` — `checkPlan` — the token loop shows the `existsSync` check to copy.
- S5: `plugins/workflow-core/scripts/lib/next-review.mjs` — `reviewCommits`, `reviewRead`, `matched` — the commits, the text and the reviewers.
- S6: none found.

## Structure

No new file. The dirty-files block can be one small function beside `reviewRead`, because no existing function builds this text.

## Tests

- New: A26 to A29. The tests A1 to A25 stay as they are and pass. A1, A4, A6 and A18 cover the same code.
- Checks of the unit `app`: format, the full test suite and plugin-validate.

## Decisions

- The version stays 0.40.0, and the changelog has no new entry.
- The changed line in `plugins/workflow-core/README.md` is part of the task. It is done, so no step changes it. At the preflight question, answer that the file is part of the task.
- F1 applies only to runs without items. The user did not correct this assumption.
- The reviewer judges from the words of the user if the dirty files are part of the task. The script does not interpret these words.
- The run will change to full mode at the review, because it touches more than three files with tests and docs. The config has no project reviewers, so no extra agent starts.

## Open questions

None.

## Out of scope

- The changes from before the run in a run with items.
- Other `pnpm` options, such as `--filter`.
- New text in `plugins/workflow-core/templates/prompts/reviewer.md` and `plugins/workflow-core/agents/reviewer.md`.
- The version in `plugins/workflow-core/.claude-plugin/plugin.json`.
- The commit, the push and the PR.

## Size estimate

About 170 lines: 45 lines of code, 115 lines of tests and 10 lines of docs.

## Execution

Mode: quick
Kind: bug
Plan file: docs/plans/workflow-core-0.40-fixes-plan.md
Continue with `workflow-core:feature-workflow`: step 0, then step 2 (`state start`), then run `wc.mjs next` and do its action, again and again, until `ACTION: report`.
