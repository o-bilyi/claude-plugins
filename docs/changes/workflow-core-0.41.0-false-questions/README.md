# workflow-core 0.41.0: no false questions about files, red and the environment

## What changed

- A moved file gives no question about its old path. In an item run, the implementer can report a planned file with `No change: <path> — <reason>`, and the reviewer checks the reason. After `keep` at the question about missing files, the run goes on with no agent.
- `red` and the snapshots of a run keep the saved builds of the linked workspace packages. The copy of `red` uses them.
- A sandbox failure (`EMFILE: too many open files`, `connect EPERM`) gets the tag `environment`. It starts no fix round, and `red` does not count it as a good red result.
- When `git worktree add` fails, the copy still gets the files of the commit. When the copy cannot run, the question has the error of git.
- A run counts only its own planner usage. An item file has the full text of its criteria and the nested lines of its steps.
- The metrics keep the questions of each run.

The full list is in the 0.41.0 entry of [the changelog](../../../plugins/workflow-core/CHANGELOG.md).

## Why

The stability and the efficiency of the plugin are important to the user. Runs asked questions and started rounds that the change did not need. This release fixes these defects. The plan moves the test changes and the lessons to 0.42.0.

## Follow-up (not in this change)

- After the install, check 10 runs on sceno (criterion A19 of the plan). Use `wc.mjs metrics` and the saved reports. Nobody measured the result yet.
- We do not know why `git worktree add` fails in sceno. The question now shows the error text of git.
- The tests of the saved builds use a small workspace. Nobody tried them in the real pnpm workspace of sceno.

## Links

- Decision: [adr/0001-save-builds-for-the-red-copy.md](adr/0001-save-builds-for-the-red-copy.md)
- Plan: [release](../../plans/workflow-core-0.41-plan.md)
