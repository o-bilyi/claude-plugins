# workflow-core 0.42.0: fewer questions about tests, and no lost lessons

## What changed

- After `red`, the script compares the assertions of a changed test. A changed expectation or an older test goes to the user, with the diff. A changed setup goes to the reviewer with no question.
- After the user agrees to a change of a test, the agreed change brings no second question. `continue` at the question about a changed expectation sends the change back to the implementer.
- The implementer corrects a wrong setup of a test of this run with no `Stop: wrong test`.
- A lesson can have roles, for example `[app, planner]`. Then only these agents use it.
- A lesson over the cap goes to `.claude/workflow-lessons-waiting.md` with no question. `/workflow-core:learn` decides on it with the user.
- A question counts as repeated only when its item, kind and text are the same, without durations.
- In a run with no items, the reviewer and the report get the `No change:` lines.
- At an environment question, `continue` turns the sandbox off only when the reason names the sandbox, or when the same failure comes back.

The full list is in the 0.42.0 entry of [the changelog](../../../plugins/workflow-core/CHANGELOG.md).

## Why

The user wants fewer questions, and all lessons must stay. Before 0.42.0, a wrong setup of a test always asked the user. A changed expectation passed with no question when the test still failed without the code. A lesson over the cap was only text in a question, so the run lost it.

The sandbox rule has a cost. When a sandbox rule hides a file, the reason does not name the sandbox. The user then gets one more question before the sandbox goes off.

## Follow-up (not in this change)

- After the install, check 10 runs on sceno (criterion A22 of the plan). The goal is no question about a test in which only the setup changed, and no lost lesson. Nobody measured the result yet.
- The script cannot tell an agreement from a refusal at a `Stop: wrong test` question, because both are `continue` with free words. The reviewer gets each answer with its reason. No test covers two such answers where one is a refusal.
- The filter of the `No change:` lines covers only `run.noChange`. The entries of an item (`items[].noChange`) can name a missing or changed file after `accept` or `stop`. Nobody ran this case.

## Links

- Decisions: [adr/0001-script-judges-changed-tests.md](adr/0001-script-judges-changed-tests.md), [adr/0002-lessons-wait-in-a-file.md](adr/0002-lessons-wait-in-a-file.md)
- Plan: [release](../../plans/workflow-core-0.42-plan.md)
