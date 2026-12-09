---
name: feature-workflow
description: Plan → preflight → implement → test → review → report workflow for any non-trivial change. Use when the user asks for a feature, refactor or multi-file fix, in plan mode, and in the session that starts with "Implement the following plan:".
---

# Feature workflow

Run every phase from the main session. Subagents cannot start other subagents. A subagent cannot talk to
the user: the main session relays its questions.

The facts and the decisions come from `wc.mjs`. Its path is `${CLAUDE_PLUGIN_ROOT}/scripts/wc.mjs`
(`<wc>` below). Give that path in each subagent prompt. Git is per repo: always use `git -C <repo> …`.
When a `wc.mjs` command prints a `NEXT:` or `MODE:` line, do what that line says.

Before each Agent call, run `node "${CLAUDE_PLUGIN_ROOT}/scripts/wc.mjs" model <agent>`. When it prints a
model, pass it as `model` in the call.

Send each message to the user through `node "<wc>" say <understand|ask|report> -`, with the JSON
`{"points": [...], "question": "..."}` on stdin. Show the stdout as it is. On exit 1, fix the issues.
Each point names a file, command, number or decision.

## 0. Start

Do these steps in each session of the workflow, also in the session that starts with "Implement the
following plan:". They only read. They are safe in plan mode.

1. Run `node "<wc>" doctor`.
   - Exit 2 (config not valid): show the stderr and stop.
   - Exit 3 (no config): tell the user about `/workflow-core:init`. Then do the workflow without the facts
     from the config (see "Without a config" below).
   - Exit 0: tell the user about each problem that it prints, and continue.
2. Run `node "<wc>" writing` once. Write the plan, the questions and the report by the rules that it
   prints.
3. Run `node "<wc>" state`. If it shows a run with a `phase` that is not `done`, ask the user: continue
   that run, or start again. To continue, go to the step of its phase (see "Continue a run" below). To
   start again, run `node "<wc>" state clear`.
4. In a session that starts with "Implement the following plan:", go to step 2 now.
5. Select the mode:
   - **Quick mode** when the user asks for a quick change. Also use it when the task changes one unit
     and three files or fewer. Such a task changes no contract between units, no data or schema, no
     security or authorization, and no dependencies.
   - **Full mode** for all other tasks.
6. Select the kind. A task that fixes a bug is a **bug fix**, in quick or full mode. Its plan has
   `Kind: bug`, a `## Tests first` part, a `## Tasks` part and a `## Root cause` part. A bug run is a
   tests-first run (see step 4). All other tasks are of the kind `feature`.

### Without a config

Skip the `wc.mjs` steps: the baseline, `state`, `scope`, `coverage`, `diffstat` and `metrics`. Still ask about the
dirty files (from `git -C <repo> status --short`), and never switch branches. Count the rounds yourself.
The tester then reports that it did not run the checks. Tell the user that in the report.

### Continue a run

| Phase       | Continue at                                                                                                    |
| ----------- | -------------------------------------------------------------------------------------------------------------- |
| `preflight` | step 3                                                                                                         |
| `implement` | step 4. Tell the new implementer which steps are finished.                                                     |
|             | In a tests-first run, T1 ends with `red`, not with the tester.                                                 |
|             | In a bug run with `Hypothesis:`, a `red` state and no `cause` value in `state`: do the hypothesis check first. |
| `fix`       | step 5.1. Give the last failures or findings to the fresh implementer.                                         |
| `review`    | the `next` value of the run: `fix` is step 5.5, `ask` is "Stop and ask"                                        |
| `report`    | step 6                                                                                                         |

To find the place, run `node "<wc>" state progress`. It shows the current task, the finished steps,
the first open step and the open blocking findings. Continue at the current task and at the first open
step. `state task <Tn>` for the current task keeps its rounds.

The agents of the old session are gone. In `implement`, start a fresh implementer (step 4). In `fix` and
`review`, start a fresh `implementer-fix` (step 5.5). Give it the open blocking findings, or the last
tester failures.

## 1. Plan

Start the `workflow-core:planner` agent (Agent tool, `name: "planner"`). Give it the task, the mode and
the `<wc>` path. The interview has three phases. Each reply of the planner ends with one block. This
step writes no run state, except the drafts below.

- `SAY:` and JSON: run `say understand -`; on exit 1 send the issues to the planner.
- `ASK:` and JSON: call AskUserQuestion with the questions as they are.
- `PLAN:` and the plan text: do the steps below.

Send each reply of the user, word for word, with SendMessage to `planner`.

- In plan mode, write the `PLAN:` text to the plan file of plan mode. That file is the only file that you
  write.
  Put its path and the mode in the `## Execution` section.
- Outside plan mode, show the plan and wait for the approval of the user.
- Each time the user sees a version of the plan (the first time, and each changed version), run
  `node "<wc>" plan draft <plan file>`. Use `-` and the plan text on stdin when there is no plan file.
  It keeps the version and prints the `plan check` result. Fix the problems that it prints. The
  drafts give the number of plan changes before the approval.

In quick mode:

- The understanding message of phase 1 always comes first. It counts as one of the two questions. Ask
  only the questions that the code and the reply do not answer, two at most with the understanding
  message. Skip phase 2 (the approaches).
- The plan has only these parts: the interview (with the `Why:` line), files, steps, reuse map,
  acceptance criteria, out of scope and the `## Execution` section. A bug fix also has the
  `## Tests first`, `## Tasks` and `## Root cause` parts.

## 2. Start the run

After the user approves the plan, run one of these:

- With a plan file: `node "<wc>" state start --plan <plan file>`.
- Without a plan file: `node "<wc>" state start <quick|full> --plan -`, with the plan text on stdin.

The script first checks the parts of the plan (`plan check`). On exit 1, the run does not start. Add the
parts that it lists, show the changes to the user, and run the command again. The script reads the mode
and the kind from the `## Execution` section of the plan. It keeps a copy of the plan and the branch of
each repo.

## 3. Preflight

Run `node "<wc>" preflight <units from the plan>` one time for each run. It saves the baseline, unless
`process.preflight.baseline` is `off`. It also moves the run to `implement`.

- **Branch:** when it prints `ticket: missing`, or the ticket is not the ticket of the plan, ask the user
  what to do. Never switch, create or reset branches.
- **Dirty files:** show them, and ask the user if they are part of the task. Files that are not part of
  the task can stay. The touched files do not include them until somebody edits them.
- Never run preflight or `baseline save` again between fix rounds.

## 4. Implement

Do not write the code in the main session. When the plan has a `## Tasks` part, do these steps for each
task in order. Without a `## Tasks` part, the plan is one task, and you start one implementer.

1. With a `## Tasks` part, run `node "<wc>" state task <Tn>`. It sets the round count of the task to 0.
2. Start a fresh `workflow-core:implementer` agent. Give it:
   - `name: "implementer-<Tn>"` (`name: "implementer"` for a plan without tasks);
   - the full plan text, the plan file path, the task ID and the steps of the task;
   - the `<wc>` path;
   - the list of dirty files from preflight;
   - when you continue a run, the finished steps.

   The implementer runs `node "<wc>" state step <Sn> done` after each step. The ledger then shows the
   steps that it finished.

3. Run step 5.1 (test) for this task. When the tester passes, go to the next task.

   In a tests-first run (the plan has a `## Tests first` part), T1 writes the tests and the empty
   stubs. A bug run is a tests-first run, in quick and in full mode. After the T1 implementer, run
   `node "<wc>" red` instead of the tester:
   - `NEXT: continue`: the tests fail for the right reason. The script saves a snapshot of the work
     tree in `refs/workflow-core/red`. It does not change the work tree, the index, `HEAD` or the
     branches. A bug run can have `Hypothesis:` in the Root cause part of its plan. Then first send
     `implementer-T1` a prompt to check the hypothesis only and to change no code. It reports
     `Root cause: confirmed|refuted`. Record the result, with the evidence on stdin:

     ```bash
     node "<wc>" state cause confirmed|refuted - <<'EOF'
     <path>:<line> — <evidence>
     EOF
     ```

     After `confirmed`, go to the next task. `NEXT: ask` after `refuted`: go to "Stop and ask". When the
     user decides to continue, record the decision with `state note -`. Then run
     `state cause confirmed -` with the evidence that the user gave. The last `state cause` is the one
     that counts. Without a hypothesis, go to the next task.

   - `RED: manual` with `NEXT: ask`: no criterion is automatic. Go to "Stop and ask". Ask the user to do
     the steps before the fix and after it. The plan has no `## Tasks` and no `## Tests first`: run `red`
     one time, before you start the implementer. Do not run it at the final check, and give no `RED:`
     line in the report.
   - `NEXT: fix`: run `state round`, and send the output of `red` to `implementer-T1`. Then run `red`
     again. The reasons include a test that fails for the wrong reason, and a criterion that runs no
     test.

After the last task passes, run `node "<wc>" state task final`. Run the tester once more (5.1), and
`red` in a tests-first run. Then do the rest of step 5: scope, coverage and
the review pass.

Continue the same implementer of a task with SendMessage. Never start a second one for the same task.
If it stops with a question, ask the user. Send the answer with SendMessage to that implementer.

## 5. Test and review loop

A round is one SendMessage of failures or findings to an implementer. Before each round, run
`node "<wc>" state round`. Exit 1 means that the run has no more rounds: go to "Stop and ask". The first tester run
and the first review are free. `state task` counts the rounds again: each task, and the final review, has
`process.maxRounds` rounds.

1. **Test.** Run `workflow-core:tester` with the `<wc>` path.
   - On `RESULT: FAIL`, run `state round`. Then send the `caused` and `unsure` failures, word for word, to
     the implementer of the task. Then run the tester again.
   - Tell the user about the `## Flaky` tests, but do not send them to the implementer.
   - In a tests-first run, after `state task final` and `RESULT: PASS`, run `node "<wc>" red` before the
     scope check. The script runs the current test files on a temporary copy of the snapshot, and then
     on the real tree. `RED: green` with `NEXT: continue` means that each test still fails on the copy
     and passes on the real tree. On exit 1, run `state round`, and send its output to the implementer
     of the task. `NEXT: ask` means that a test is weaker, or that the copy cannot show it: go to "Stop
     and ask". After the user agrees, run `state note -`, then `node "<wc>" red --accept`, then `red`
     again.
2. **Scope.** After `state task final` and a passing tester run (5.1), run `node "<wc>" coverage` (in a
   tests-first run, after `red`). It lists the acceptance criteria that no touched test names by ID. It does
   not cost a round. Then run `node "<wc>" scope`. Give both reports to the reviewers.
   - It lists the touched files that the plan does not name, and the touched files that the plan puts
     out of scope. It also lists the dependency changes in `package.json`, `go.mod` and
     `requirements.txt` that the plan does not name.
   - `MODE: full` means that a quick run became too large, or changed a dependency. Tell the user, and do the review pass in full
     mode.
3. **Review pass.** Start all reviewers in one message, so that they run in parallel:
   - `workflow-core:reviewer`;
   - in full mode, each agent that `node "<wc>" reviewers` prints.

   Give each reviewer the plan text, the scope report, the coverage report and the `<wc>` path. After a
   fix round with disputes, also give the disputed findings with their evidence. Each reviewer gets its own
   Agent call. When `workflow-core:simplifier` is in the list, tell `workflow-core:reviewer` that the
   simplifier runs.

4. **Record.** Record all blocking and "should fix" findings of the pass in one command. Use the IDs of
   the reviewers, for example `reviewer B1` or `api-reviewer F2`. Use the category from the finding, or
   select one from the list in step 6.

   ```bash
   node "<wc>" state review - <<'EOF'
   [{"reviewer":"reviewer","id":"reviewer B1","severity":"blocking","category":"correctness","path":"src/a.ts:12","summary":"<problem>"}]
   EOF
   ```

   When a finding has `(confirms <id>)`, add `"confirms":"<id>"` to it, for example
   `"confirms":"reviewer B1"`. Send `[]` when no reviewer has a finding. The command prints a `NEXT:`
   line.

5. **Next.**
   - `NEXT: fix`: run `state round`. Then send all blocking findings with their IDs, word for word, to
     `implementer-fix`. Then go to step 5.1. For the first findings, start a fresh `implementer-fix`
     with the prompt of step 4, but with no task ID and no `state step`. Later review rounds go to it with SendMessage.
     When its report has **Disputed findings**, record them before the tester, with the JSON on stdin:

     ```bash
     node "<wc>" state dispute - <<'EOF'
     [{"id":"reviewer B1","evidence":"<evidence of the implementer>"}]
     EOF
     ```

     An ID that is not a blocking finding of the last pass exits 2. Give the disputed findings with
     their evidence to the reviewers of the next pass (5.3). A round with only disputes still runs the
     tester and all reviewers.

   - `NEXT: ask`: go to "Stop and ask".
   - `NEXT: report`: go to step 6.

6. "Should fix" items and nits go in the report. They never start a round.

### Stop and ask

Stop and ask the user what to do in these cases, with `say ask -`. The points are the facts, the question
is the decision:

- A `wc.mjs` command prints `NEXT: ask`: the run has no more rounds, or the same blocking finding is in the last
  three review passes.
- A reviewer confirms a dispute: `state review` prints `NEXT: ask` and names the disputed finding. Show
  the finding, the evidence of the implementer and the new evidence of the reviewer.
- `state cause refuted` prints `NEXT: ask`: the hypothesis of the plan is wrong.
- An implementer reports that the correct fix changes the plan.
- `red` prints `NEXT: ask`. The reason is one of these:
  - `<id> passes without the code`: a test is weaker. The output has the diff of the test files since
    the first call.
  - No test ran for a criterion after the first call, for example a deleted or renamed test.
  - The copy cannot run (a load error, no snapshot or a worktree failure) and a test file changed. The
    output has the diff.
- `red` prints `RED: manual` in a bug run: the user checks the bug by hand, before and after the fix.
- An implementer of a tests-first run reports that a test is wrong.

The user can fix it in the main session, change the plan, or accept the change as it is. After the user
decides, record the decision. Give the text on stdin:

```bash
node "<wc>" state note - <<'EOF'
<the decision of the user>
EOF
```

When the user accepts a changed test file, run `node "<wc>" red --accept` after the
note. It records the new hashes and does not run the tests. After it, the script skips the replay for the rest of the run, and only the hashes guard the test files.

## 6. Report

Run `node "<wc>" diffstat`. Then use `say report -`. Put the summary in `points`. Put the full report
(tables, findings, files) in `details`. The script writes `details` to a file and prints its path. The
report has:

- The files that changed, per repo, and the dependency and lockfile changes.
- The size from `diffstat`, and the size estimate of the plan. Tell the user when the change is two or
  more times larger.
- The touched files and the dependency changes outside the plan, from the last scope check.
- The last tester table and its `RESULT:` line, and the flaky tests.
- In a tests-first run (also a bug run), the last `RED:` line. A manual-only bug run has none.
- The last `COVERAGE:` line, and the manual criteria for the user to check.
- The `REVIEW:` lines and the "should fix" items.
- The pre-existing failures, in a separate list.
- The **Reused** and **Duplication found** sections of each implementer, and what it was not sure about.
- The open questions.

Then record the run. The script adds the mode, the kind, the rounds, the time of each phase, the size,
the red state and the findings. Give it only the
values below:

```bash
node "<wc>" metrics record - <<'EOF'
{"result":"PASS","caused":0,"unsure":0,"flaky":0,"estimate":120}
EOF
```

`result` is `PASS`, `FAIL` or `ACCEPTED`. The counts are from the last tester run. `estimate` is the
size estimate of the plan. The finding categories are: `plan`, `correctness`, `data`, `contracts`,
`security`, `tests`, `structure`, `reuse`, `conventions`, `writing`.

Do not commit, push or open PRs here. Do not write the project docs here, because the change can still
change after the report.

- For a commit, tell the user about `/workflow-core:commit`.
- For a PR, tell the user about `/workflow-core:pr`.
- When the config has a `docs` section, the docs come at the commit or the PR (`/workflow-core:docs`).
