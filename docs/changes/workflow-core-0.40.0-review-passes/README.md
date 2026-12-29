# workflow-core 0.40.0: fewer fix rounds

## What changed

- The first review pass gets the diff between two snapshot commits. A later pass gets only the diff of the fix, with the findings and the decisions of the user. Only the reviewers that the fix concerns run again.
- The run offers the fix of should-fix findings one time for each item.
- The reviewer prompt has the lessons of the unit and a severity rule. A wrong result that a user can reach, lost data or a security hole is blocking.
- `red` accepts a test that passes early when an earlier step of the run made it true. A failing `(holds)` test gets one free try, then the ask `holds`.
- The plan check reports more wrong `Command:` and `Files:` paths.
- A `UserPromptSubmit` hook (`scripts/prompt-hook.mjs`) names the workflow skill in plan mode.

The full list is in the 0.40.0 entry of [the changelog](../../../plugins/workflow-core/CHANGELOG.md).

## Why

In the planner repo, the median run took 6 rounds, and the worst run took 33. The goal is a median of 3 or fewer, with no run over 10, and the run must still find and fix blocking bugs.

## Follow-up (not in this change)

- After about 10 planner runs, compare `wc.mjs metrics` with these numbers. Nobody measured the result yet.
- Check by hand that a first prompt in native plan mode loads the skill (criterion A26 of the release plan). The plan did not see a live `UserPromptSubmit` payload with `permission_mode`.

## Links

- Decision: [adr/0001-narrow-later-review-passes.md](adr/0001-narrow-later-review-passes.md)
- Plans: [release](../../plans/workflow-core-0.40-plan.md), [review fixes](../../plans/workflow-core-0.40-fixes-plan.md)
