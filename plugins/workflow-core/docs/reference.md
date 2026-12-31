# workflow-core reference

The config, the hooks, the state, the parsers, the tests and the CLI. The start is in the [README](../README.md).

## Config reference

The config is `<project>/.claude/workflow.config.json`, v1. [design.md](design.md) §3 has the design notes, and
its appendix has one example for each project shape. A file without `"version": 1` is not valid. Run
`/workflow-core:init` to write a new one.

| Field                          | Default                        | Meaning                                                                                                                                                                      |
| ------------------------------ | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`                      | required: `1`                  |                                                                                                                                                                              |
| `baseBranch`, `prTarget`       | `origin/HEAD`, then `main`     | per repo; `repos.<dir>` overrides; `prTarget` falls back to the base branch                                                                                                  |
| `pr`                           | `{"titleFormat": "{summary}"}` | `titleFormat` must contain `{summary}`; `{ticket}` requires `ticketPattern` (regex, any case)                                                                                |
| `repos.<dir>`                  | –                              | `baseBranch`, `prTarget`, `format` for one git repo (dir relative to the project root, `.` = root)                                                                           |
| `units.<name>` / `app`         | –                              | something checked on its own; `app` = a unit named `app` at `.`                                                                                                              |
| `format`                       | –                              | `command`, `extensions` (`["*"]` = all), `runFrom`: `root` (default), `repo` or `unit`                                                                                       |
| `extensions.changed` / `.code` | JS/TS (+ `json` for `changed`) | files that `{files}` / `{code}` expand from                                                                                                                                  |
| `process.maxRounds`            | `1`                            | opus rounds (each starts a new implementer) before the workflow stops and asks                                                                                               |
| `process.testsFirst`           | `"full"`                       | `full`, `always` or `off`: feature runs in full mode write the tests first                                                                                                   |
| `process.preflight`            | `branchTicket: true`           | check the branch for the ticket                                                                                                                                              |
| `planner.extraChecklist`       | `[]`                           | extra interview items                                                                                                                                                        |
| `guards`                       | –                              | `protectedPaths` `{glob, when?: "tracked", message}`, `blockedCommands` `{regex, cwd?, message}`                                                                             |
| `docs`                         | – (off)                        | optional docs check; see [Docs](extras.md#docs)                                                                                                                              |
| `writing`                      | `{"style": "plain"}`           | `style`: `plain` or `ste100`; `guide`: optional path to the project's writing rules; `limits`: `{points}`, default 8                                                         |
| `checks.sandbox`               | –                              | `false`: the checks cannot run in the sandbox. The main session runs each `next` outside it, and the run asks no sandbox question. The implementer runs `red` in the sandbox |
| `models`                       | `{}`                           | agent name → model. `next` passes it to the Agent call                                                                                                                       |

**Unit:** these are the fields of a unit.

- `dir` (required).
- `triggers`: path prefixes from the project root. The default is `<dir>/`, and `""` means all files.
- `checks`.
- `notes`: text for the planner. A note that asks for another unit becomes an `Also check: <unit>` plan line.
- `dependsOn`: the names of the units that this unit uses, for example a shared library. See
  [Dependent units](#dependent-units).
- `format`: for a unit with its own formatter, for example
  `{"command": "ruff format", "extensions": ["py"], "runFrom": "unit"}`.

**Check:** these are the fields of a check.

- `kind`: `typecheck`, `lint`, `test` or `other`.
- `name`: the default is the kind. Each name must be unique in its unit.
- `run` (required). It runs from the unit dir through `sh -c`.
- `changed`: a command for the touched files only.
- `related` and `fullWhen`: for tests only.
- `parser`: `tsc`, `eslint-json` or `oxlint`. See [Parsers](#parsers).

**Placeholders:** `{files}` is the list of touched files of the unit with `extensions.changed`. `{code}` is
the list of touched files with `extensions.code`. Both lists are relative to the unit dir and
shell-quoted.

- When a placeholder is empty, the script skips the command.
- When the first token of a command contains `/` and is not executable, the script skips the command
  and shows a warning.
- A simple `tsc` command (no `-b`, no shell operators) gets incremental flags.

**Writing:** with `"style": "ste100"`, the agents write plans, reports, findings, commit messages, PR
bodies and docs by the STE-lite rules in [ste100.md](ste100.md). `wc.mjs prose` checks text
against those rules, and it only warns.

## Hook behavior

All hooks exit 0 without a config. Only the guards can block (exit 2). The agent hook can deny or block a bad agent report. It never blocks for another error, and when it cannot map an agent to the run.

| Event                                     | Script              | Behavior                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PreToolUse `Edit\|Write`                  | `guard-files.mjs`   | Blocks a file matching `guards.protectedPaths[].glob` (`*`, `**`, `?`; relative to the project root). `when: "tracked"` blocks only files git tracks.                                                                                                                                                                                                                             |
| PreToolUse `Bash`                         | `guard-bash.mjs`    | Blocks a command segment matching `guards.blockedCommands[].regex` (see below).                                                                                                                                                                                                                                                                                                   |
| PostToolUse `Edit\|Write`                 | `format-file.mjs`   | Runs the most specific `format` (unit, then `repos[r]`, then top level) from `runFrom`: `root`, `repo` or `unit`. Never blocks.                                                                                                                                                                                                                                                   |
| Pre/PostToolUse/PostToolUseFailure `Bash` | `track-bash.mjs`    | Before a command, keeps the changed files of each repo with their hashes. After it, formats each file that the command changed, moved or deleted. Skips commands that only read (`git status`, `grep`, `ls`, `wc.mjs`). Never blocks.                                                                                                                                             |
| PreToolUse `ExitPlanMode`                 | `plan-hook.mjs`     | With a config, runs the plan check on the plan. A plan that fails is denied one time for each plan text, with the problems, the skill `workflow-core:feature-workflow` and the template `templates/plan.md`. The second call with the same plan passes.                                                                                                                           |
| PreToolUse `SubagentHandback`             | `agent-hook.mjs`    | Auto mode: checks the report of an awaited agent with `recordResult` and records it. Prints `permissionDecision: "deny"` with the error on a bad report. On a good report it prints `permissionDecision: "allow"` and `updatedInput`, with a short `message` (the verdict, the counts and `Full report: <path>`).                                                                 |
| SubagentStop                              | `agent-hook.mjs`    | Records the tokens, the output tokens and the duration of each agent that stops while a run is open, from its transcript (key: the meta name, else the awaited name, else `<type>-<agent_id>`). Outside auto mode, it also records `last_assistant_message` when the transcript has no `SubagentHandback` call, and blocks a bad report, but not when `stop_hook_active` is true. |
| UserPromptSubmit                          | `prompt-hook.mjs`   | With a config, in plan mode, adds one time for each session a context that names the skill `workflow-core:feature-workflow` and the plan template.                                                                                                                                                                                                                                |
| SessionStart                              | `session-start.mjs` | One line per repo: `<repo>: branch=<b> changed=<N>`. One more line when a workflow run is open.                                                                                                                                                                                                                                                                                   |

**Guards.** A guard prints `Blocked: <message>` and exits 2. A missing config, or a config that is not
valid, never blocks. The guard splits a command into segments on newlines, `;`, `&&`, `||`, `&`, `|`,
`(` and `)` outside quotes. Thus it does not block `echo "npm start"`.

A rule with `cwd` applies in these cases:

- The cwd of the hook is that dir or a dir below it.
- An earlier `cd <dir>` segment moves there.
- The segment names the dir as a path (`ui`, `./ui/x`, `--prefix=ui`).

## Missing config

When `.claude/workflow.config.json` is missing or has no `"version": 1`, the hooks do nothing and exit 0.
`wc.mjs` exits 3 and tells the user to run `/workflow-core:init`. `wc.mjs writing` and `wc.mjs prose` work
without a config.

## Close stages

- The reviewer prompt has a `new test folder` fact for each changed test file in a folder with no tracked test file. The fact also names the test folders of its unit. The reviewer judges it.

- `docs/specs/<unit>.md`: the living spec of a unit. Entries `### S<n> <title>` with `Test:`, `Run:` and
  an optional `Doubt:` line. Written by a PASS run with red. The script searches for the test of a
  criterion in the test file of its `Command:` line first (the added lines, then the whole file). Then it
  searches the added lines of the touched test files. A test call inside a string does not count.
- `.claude/workflow-lessons.md`: lines `- [<unit>|all] <text> (<run id>)`. At most 30 lessons and 8000
  characters. The implementer and the reviewers get the lines of their unit and of `all`.
- A tag can also have roles, for example `[app, planner]`. The roles are `planner`, `implementer` and
  `reviewer`. A lesson with no known role is for all roles. Project reviewers have the role `reviewer`.
  The planner ignores a lesson for other roles. A curator op with an unknown role is not valid.
- `.claude/workflow-lessons-waiting.md`: lessons over the cap, in the same line format. The script writes
  them with no question. They count for the limit of 5 proposals. It skips a lesson that one of the two
  files has already. Of the agents, only the curator gets these lessons. The skill `learn` reads the file
  too. The preflight does not ask about the file. The report names the new lessons and the number of lines
  in the file. The short report message also shows `N waiting: run /workflow-core:learn`.
- Ask kinds `spec` and `lessons` accept `continue`, with the IDs to apply or `none`.
- Run fields: `run.signals`, `run.closed` (`spec`, `learn`, `files`, `lessons`, `waiting`).

## State

The state is in the git dir of each repo, under `$(git rev-parse --git-path workflow-core)`. The plugin
writes nothing to the work tree.

```
baseline/dirty                  "<sha1> <path>" of files dirty at preflight
reference/<unit>/<check>.json   {commit, command, counts}: the error counts of a parser check at the run reference
sessions/<session_id>.<tool_use_id>.pre  snapshot of the changed files before a Bash command (deleted after it)
tsbuildinfo/<unit>/<check>      incremental tsc state
run.json                        the open workflow run (project-wide; see below)
progress.md                     the progress ledger of the open run: steps, items, open findings, events
items/index.md                  the items of an item run, with `[ ]`, `[~]` and `[x]` drawn by the script from `run.json`
items/I<n>-<slug>.md            the file of one item: Goal, Files, Uses, Criteria (with Expect and the full text), Steps, Out of scope
builds/<name>/<repo key>/       the saved builds of a snapshot of the open run (`root` for the key `.`)
planner-usage.json              the new usage of the planner before a run starts (project-wide)
planner-counted.json            transcript of a planner -> the usage that a run already counted (project-wide)
plan.md                         a copy of the plan of the open run, for `scope`
reports/<name>-<n>.md         the full report of an agent, saved when `result` records it
metrics.jsonl                   one line per finished run (project-wide)
plan-hint                       the ID of the last session that got the plan mode context (project-wide)
```

- A file in `baseline/dirty` with the same hash is not "touched" until somebody edits it again.
- A new reference commit or a new `run` command replaces `reference/<unit>/<check>.json`.
- Parser output that the parser cannot read, or a non-zero exit with no parsed errors, makes the check
  use the exit code. The check also shows a warning.

**Caused errors.** In an open run, a parser check runs `run`. If it has errors, `run` also runs at the
run reference in a temporary copy, and the check caches the counts. An error is `caused` when it occurs more
often than at the reference. The report shows it once, with `(+N)` when N is more than 1. If the copy
fails, the check uses the touched-file rule below and has a warning.

Outside a run, a check runs `changed` (if set). An error is `caused` when it is in a touched file
of the unit. The check returns errors in other files as `untouched` lines, up to 200. The script tags
each of them by its imports: `unsure` when the file imports a touched file (or a touched workspace
package), else `pre-existing`. The tags are in `tags` of the check.

Tests have no reference counts. A test check runs `run` when a touched file matches `fullWhen`. If not, it runs
`related`, and if there is no `related`, it runs `run`.

tsc prints a union of string literals in an order that changes between runs. The parser sorts its members.
A long union that tsc cuts (`"a" | ... 3 more ... | "z"`) becomes `<union of 5 literals>`. The reference
cache has format 3, so older cache files run again.

**Environment failures.** The sandbox limits file watchers and blocks connections. A test spec, or a check
without a parser, with `EMFILE: too many open files` or `connect EPERM <address>` gets the tag `environment`.
In `red`, a failed test with one of these lines gives `RED: environment`.

Sometimes a package in `node_modules` cannot load a file of its own. The output
then shows `Cannot find module` with a `node_modules` require stack, or vitest
`Failed to load url ... in .../node_modules/...`. The script tags such a test spec, or such a check without
a parser, `environment`, also when the spec is touched. A sandbox rule that hides the file (for example
`**/*secret*` and `prop-types/lib/ReactPropTypesSecret.js`) or a broken install causes it.

Such a check did not run, so the result is FAIL with `, N environment`. `next` starts no round: it asks the
user to fix the environment and continue (the checks run again), accept, or stop. When the config has no
`checks.sandbox` key, `continue` turns the sandbox off for the run in two cases only. The reason names
the sandbox (`EMFILE` or `connect EPERM`), or the same failure comes back. The same rule applies to
`RED: environment`.

**Run state and metrics.** `run.json`, `plan.md`, `plan-hint` and `metrics.jsonl` belong to the project, not to one
repo. They go in the state dir of the root repo. In a workspace, they go in the state dir of the first
repo, by name. `/workflow-core:learn` reads the metrics.

`metrics.jsonl` goes in the state dir that all worktrees of that repo share
(`git rev-parse --git-common-dir`). Thus the runs of a worktree stay when you remove the worktree. A new clone starts
with no metrics.

The scripts make the decisions of the loop, and the workflow does what they print:

- `state start` first checks the parts of the plan (`plan check`). A plan must have steps (`S1`…), acceptance criteria (`A1`…), a reuse map, an out-of-scope part and an `## Execution` part with `Mode:`. In full mode, it also needs a size estimate. A plan without these parts does not start a run. A path that does not exist needs "(new)" on its
  line. A path with a slash exists when a tracked file ends with it. On a `Files:` line, a name without a slash fails when a tracked file in a folder has that name. A name with "(new)" passes. A file at the project root or a repo root passes too. Elsewhere, the script does not check a name without a slash. In a unit in a folder, a `Command:` fails when `pnpm --dir` or `pnpm -C` names that folder. It also fails with a path that starts with the unit folder and does not exist from inside the unit. A plan also needs an `## Interview` part: a full plan has `Why:`, `Approach:` and one or more `Q: … — A: …` lines, and a quick plan has `Why:`. A bug plan (`Kind: bug`) also needs a `## Tests first` part and a `## Root cause` part. A plan with `Files:` paths in two or more units needs an `## Items` part. Each item (`### I1 — <name>`) has `Goal:`, `Files:` and `Criteria:` with known IDs, and may have `Uses:`, `Unit:`, `Command:` and `Out of scope:`. Each criterion belongs to one item. A bug plan with only "(manual)" criteria needs no Tests first part.
- `state start` keeps the mode, the kind, a copy of the plan, the branch of each repo, the items and `engine: 4`. With items, it also writes `items/` in the state dir.
  SessionStart tells you when the open run belongs to another branch.
- `next` decides each step from `run.json`. It prints one action with a `WHY:` line (see the CLI table).
  It runs the preflight, `red`, the coverage, the scope check and the diffstat, counts the rounds, and records
  the findings and the metrics. A run that has no `engine: 4` (a run of 0.32.0 or
  older) makes `next` exit 1: the user runs `state clear`.
- The hooks record the result of each agent. `result <name> -` (the report on stdin) does the same by hand, and is the fallback of `ACTION: wait`. The script checks the
  format of the last lines, and keeps the result in `run.results`. It exits 1 with the expected tail on a
  broken format. `result tester` exits 1: the script records the tester result, and no agent reports it.
  Without a run, `result` exits 0 and records nothing. When `next` waits for exactly one agent of a type, the type is a valid
  name.
- In an item run, `next` asks after each item (`ACTION: ask`, kind `item`): the done criteria, the changes against the plan and the next item. `fix` fixes the open should-fix findings in the item (one more round), `continue` starts the next item. A clean item goes on with no ask. The question comes one time for each item: findings that stay open after it go to the report. `ACTION: clear` comes first, before the preflight: the user runs /clear and types "continue". `next` retries an API error of an agent 3 times; the result of another agent keeps the count. `stop` ends the run with the result `STOPPED (<done> of <all> items done)`, not FAIL. The question stays in `run.json`, so a new session shows it again.
- A review pass asks when the run has no round left. An implementer `Stop:` line (`plan change`,
  `wrong test`, `wrong finding`) makes `next` ask with `continue` or `stop`. For `plan change` and
  `wrong test`, `keep` is the answer that does not agree. The implementer corrects
  the setup of a test of this run with no `Stop:` line. `Stop: wrong test` is only for a changed
  expectation or an older test. The checks
  run again after each fix round. The `maxRounds` limit alone ends a loop.
- The first review pass of an item gets the diff between two snapshot commits
  (`refs/workflow-core/<runId>/review`). In a run with no items, it also gets the files that were dirty before the run. A later pass gets only the diff of the fix. It also gets the findings that went to the fix, the open should-fix findings and the decisions of the user. It keeps the general
  reviewer, each reviewer whose paths match a file of the fix, and each one whose finding went to the fix.
  The pass that changes a quick run to full mode keeps each matched reviewer, and each project reviewer gets the diff of the first pass.
  A script duplicate that the user skipped does not block again.
- In an item run, a planned file that needs no change has the line `No change: <path> — <reason>` in the report of the implementer.
  The line counts only for a file that exists. Then `next` does not ask about the file and starts no round.
  The reviewer checks each reason, and the report lists the files. For a planned file that does not exist,
  `next` asks. `keep` keeps the plan: no agent starts, and the words of the user go to the reviewer as the reason.
  A run with no items, and the final fix of an item run, keep these lines too, except in the stage
  `tests`. Their list has only the files that exist and that the run did not change.
- A bug plan with `Hypothesis:` has `Root cause:` in the report of the implementer. `refuted` makes `next` ask, and
  `confirmed` goes on. A `## Root cause` part has `Cause:` with `Evidence: <path>:<line>`, or
  `Hypothesis:`. `plan check` needs the part in a bug plan.
- `progress.md` is the ledger of the run. The scripts write it on each write of a run and
  `state clear` removes it. It stays after the report until the next `state start` or
  `state clear`. It lists the steps by item, the next step, the open blocking findings of the last review
  pass and the events with their times. A new session reads it with `state progress`.
- `state step <Sn> done` records a step. The implementer runs it after each step. `next decide` records the words of the user as a note. Each of these
  commands adds an event.
- `state request -` saves a request of the user that the plan does not cover (for example "write manual
  test cases after"), with the text on stdin. `ACTION: clear` tells the main session to save them first,
  so /clear does not lose them. The report action lists them under "User requests", and the main session
  does each one after it shows the report. After a replan, the report action also tells the main session
  to correct the plan file.
- The scope check also reads the touched `package.json`, `go.mod` and `requirements.txt`. It lists each
  dependency change that the plan does not name in backticks (`date-fns`), or that its out-of-scope
  part names. It changes a quick run to full mode when it touches more than one unit or three files, or
  changes a dependency.
- `red` runs the `Command:` of the `## Tests first` part for each criterion. In the stage `tests`, an `Expect:` test can pass before the code when an earlier
  step of the run made it true. Such a test passes on the item start and fails on the run start. For a
  replanned item, the first copy is the snapshot before the replan. When only `(holds)` tests fail, `next`
  sends one message with no round. Then it asks (kind `holds`): `continue` (the mark is wrong), `keep`
  (the mark is right) or `stop`. For jest and vitest, it
  makes one batched run on the touched spec files, without the name filter of the command. The script
  matches each criterion by its ID as a word anywhere in the full test name. The run uses `--json`
  (vitest: `--reporter=json`), and the script reads the JSON. A `node --test` or pytest command with no test file gets the spec files.
  For a runner with a count, the Expect text is a hint: a mismatch is a warning. A load error in
  another file, or no readable JSON, prints `RED: environment` and `NEXT: ask`: it writes no red
  state and uses no round. A full feature run is
  tests-first when `process.testsFirst` is not `off`. A bug run is always tests-first, in quick and in
  full mode: the criteria of the bug have `Expect:` lines. A bug plan with only "(manual)" criteria prints
  `RED: manual` and `NEXT: ask`: you do the steps before the fix and after it. The implementer first writes the tests and empty stubs. The first run
  (`RED: red`, `NEXT: continue`) needs each `Expect:` test to fail with its text and no load error, and
  each `(holds)` test to pass. It saves a snapshot commit in `refs/workflow-core/<runId>/red` through a
  temporary index, so the work tree, the index, `HEAD` and the branches do not change. It also keeps
  the hash of each test file, and lists the other touched files for the reviewer.
  Later runs replay the current test files on a temporary git worktree of the snapshot. This happens only
  when a touched test file differs from the red state. Without a difference, only the real tree runs.
  `next` also skips the checks, and `red` at the final check, when the diff did not change since the last
  pass (`check: unchanged` in the events). The copy links
  `node_modules`, `.venv`, `venv`, `.pnp.cjs` and `.pnp.loader.mjs` at any depth. It does not link
  `dist`, `build` or `.next`. In the copy, each `Expect:` criterion must fail with its text and no load
  error, and each `(holds)` criterion must pass. On the real tree, each criterion must pass
  (`RED: green`). A test can change when it still fails without the code. Then the script judges the
  changed test files (see the next point).
- After the copy accepts the tests, `red` compares the assertions of the red snapshot with those of the
  work tree. An assertion is a call or a keyword whose name starts with `assert`, `expect`, `should` or
  `must`, or a call of `ok`, `t.Error` or `t.Fatal`. All changed test files count together. White space,
  comments and trailing commas do not count. The work tree can have more assertions.
  Each of these changes gives `RED: test-changed` and a question with the diff:
  - an assertion is gone or changed;
  - a `.snap` file changed;
  - a test with no known assertion changed;
  - a line of an older test is gone or changed.

  A file has a test when it has a test call or a test definition. A file with a test name also counts
  when its code has a bracket or a quote.
  A line is older when it is in the run start and in the red snapshot. A changed comment in an older line
  counts. Import lines do not count. In a file with no assertion and no test (a helper), old lines do not
  count.

  With no question, the reviewer gets the changed files and the command that shows their diff.
  A later review pass gets them only when the fix changed one of them.

- At that question, `accept` saves the snapshot `refs/workflow-core/<runId>/agreed`. The next comparison
  starts from it, and the replay stays on. `continue` starts an implementer with the reason, the diff and
  your words, with one more round.
- At a `Stop: wrong test` question after `red`, `continue` records the reason and your words in
  `run.red.agreement`. The script does not judge the test files that change after your answer, while they
  keep that content. The replay still runs. When a check passes with no question, the script saves these
  files in the `agreed` snapshot. The run keeps more than one answer, and the reviewer gets each one with
  the changed tests. If no test file changed after an answer, the script drops that answer at the next
  check. A new answer before that check keeps it.
  `keep` means that the test is right. It records no agreement, and your words go to the implementer. The
  script judges each test change after it, but an earlier agreement with no change yet still waits.
- Limits of the comparison: it does not see an expected value in a separate variable or in a helper. In a
  file with known and other assertion names, it does not see the other names. It does not judge the tests
  that change before `red`, or a run with no `red`. The reviewer reads the diff.
  A criterion that passes in the copy prints `NEXT: ask`. The reason is
  `<id> passes without the code`, and the output has the diff of the test files since the first run.
  Each criterion must run one or more tests. The script reads the count from the summary of vitest,
  jest and `node --test`. At the first run, 0 tests prints `NEXT: fix`. Later, 0 tests prints
  `NEXT: ask`. For another runner, the script has no count and prints a warning.
  When `git worktree add` fails, the script writes the files of the commit to the folder of the copy.
  When the copy cannot run (a load error of a criterion, no snapshot or a git failure), the
  script uses the hashes. With no changed test file but a new one, it prints the warning "cannot run the copy", and
  the real tree decides. With a changed test file, it prints `NEXT: ask` with the diff. The question
  then says that the script could not check the changed tests. The script always removes the copy.
  With each snapshot except the review one, the script keeps the saved builds. These are the ignored
  folders of the workspace packages that a `node_modules` folder links to, without `node_modules`. The
  copy links these packages to its own folders with the saved builds. The report and `state clear`
  delete them.
  Limits of the replay: the other dependencies in the copy are links to the real ones. The script does
  not build in the copy, and it saves no single ignored file. A test that imports a build that the script
  did not save cannot load there. The copies for the reference of a check link the real packages.
  The replay does not see a weaker config, setup or fixture file
  that is not a test file. An example is a vitest or jest config with `passWithNoTests` or an
  `exclude`. The reviewer sees these files in the list of other touched files. The replay also does
  not see a weaker test that still fails in the copy with its Expect text. An example is one skipped test
  of a criterion that runs several tests. Skipped and todo tests
  do not count as run.
  After `accept` at a question that the comparison did not make, `red --accept` keeps the current hashes.
  Then `red` skips the replay, and only the hashes guard the test files. `state clear` and `state start` remove the
  snapshot refs.
- The coverage check runs inside `next`, after the last PASS of the checks and before the review pass. It lists the acceptance criteria that no touched test names by
  ID, for example `test('A1: …')`. It does not block: the reviewer looks for a test that checks each
  listed criterion. A criterion with "(manual)" after its ID needs no test: the report lists it for the user. In a tests-first run, the line is `COVERAGE: the red step proved the criteria (RED: <status>)`, with the notes of `red`, in place of the ID match.
- At the report, `next` adds what the run knows to the metrics. These are the mode, the kind, the rounds, the time of each phase and the size against the estimate. They also include the stops to ask, the red state and the findings. `next` records them once. `metrics`
  shows the means and the median size against the estimate. It also shows the number of questions by
  kind, and the number of questions that repeat in one run (`repeatedAsks`). A question repeats when its
  item, kind and full text are the same, without durations such as `12ms`. For an environment question of
  the checks, the failures stand for the text. For `RED: environment`, the unit and the reason stand for
  the text. A metrics line with no `repeatedAsks` compares the kind and
  the first line.

**Flaky tests.** `check --retry` runs a failed test check one more time and puts the result in `retry`.
The script calls an `unsure` failure that passed on the second run flaky (`summary.flaky`). A `caused` failure stays
`caused`.

## Single app vs monorepo vs workspace

A single app uses `app` (see [templates/workflow.config.json](../templates/workflow.config.json)). A monorepo lists one unit for each app.
Each unit has explicit `triggers` for the shared packages that it uses. Or a shared package is a unit
of its own, and the apps name it in `dependsOn`.

### Dependent units

When a touched unit is in the `dependsOn` of another unit, `check` (without unit names, also with
`--since-base`) checks that other unit too. This applies through more units: when `web` depends on `ui`
and `ui` depends on `lib`, a change in `lib` also checks `ui` and `web`.

- A dependent unit has no touched files. So it runs the full `run` command of each check. A check
  without `run`, or a check whose `paths` are not touched, does not run.
- In an open run, the counts at the run reference tell the new errors. Outside a run, each error counts,
  and the check has a warning: some errors can be from before the change.
- The report shows `## web (depends on lib)`, and the JSON has `dependentOf`.
- `check <unit>…` checks only the named units. `check --also <unit>[,<unit>]` adds units to the default
  units, for example the unit that a note names.
- The config is not valid when `dependsOn` names an unknown unit or the unit itself, or makes a cycle.

A multi-repo workspace is a project root that is not a git repo. It lists one unit for each repo dir.
The script finds the repo of each unit with `git rev-parse --show-toplevel`, and it runs each git command
in that repo. `/workflow-core:init` selects the shape.

## Parsers

A check with `parser` changes its stdout into error lines with this form:
`<tool>: <path relative to the unit dir>: <rule>: <message>`. The lines have no line or column numbers.
The parser squeezes the whitespace, removes duplicates and sorts the lines. Thus the same error stays
the same line when the code above it moves. The parser never reads stderr.

| Parser        | The command must                                           | Rule field                                           |
| ------------- | ---------------------------------------------------------- | ---------------------------------------------------- |
| `tsc`         | print default tsc diagnostics (pretty or `--pretty false`) | `TS2322`; errors with no file use `-` as the path    |
| `eslint-json` | use `-f json` (ESLint 8 and 9)                             | `ruleId`, or `fatal` for parse errors                |
| `oxlint`      | use `-f unix`                                              | e.g. `eslint(no-debugger)`; `fatal` for parse errors |

- `tsc`: the parser removes colors. It reads both `file(1,2): error TS…` and `file:1:2 - error TS…`. It
  keeps only the first line of a message with many lines. TypeScript 6 and 7 print the pretty, colored
  form also when stdout is not a terminal.
- `eslint-json` and `oxlint`: the parser keeps each message that the tool prints, also warnings. Use
  `--quiet` or `--deny-warnings` on the command to select what counts.
- Some output is not readable: tsc output with no diagnostics, ESLint output that is not JSON, or an
  oxlint line in another format. Then the parser reports `ok: false`, and the check uses its exit code
  with a warning.

The fixtures from real tool versions are in `tests/fixtures/parsers/<tool>-<version>/`. To add a version,
run the generator with the binaries. It writes test sources to a temp dir. It records stdout and exit
codes, and it replaces the temp path with `__UNIT__`.

```
node tests/fixtures/parsers/regenerate.mjs tsc=<path/to/tsc> eslint=<path/to/eslint> oxlint=<path/to/oxlint>
```

You can give each argument more than one time. `tests/parsers.test.mjs` reads each fixture directory.

## Tests

The tests of the plugin use `node:test` and need only Node built-ins. They create temporary git repos
with stub executables in `node_modules/.bin`:

```
node --test tests/*.test.mjs
```

The tests also run `wc.mjs prose --strict` on the prompts and docs of the plugin. The agent evals are in
[evals/](../evals/README.md). They call the real `claude` CLI and cost money, so they do not run in CI.

## CLI

Run `node scripts/wc.mjs <command> [--json]` from any dir in the project. `CLAUDE_PROJECT_DIR` wins.

| Command                                                                    | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `doctor`                                                                   | units outside git, unknown `repos` keys, missing binaries, unresolved bases; a config with no `checks.sandbox` key after an `env` signal in the last run (asks one time)                                                                                                                                                                                                                                                                                                                                                                                                            |
| `units`                                                                    | units grouped by repo, with base branch, PR target and state dir                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `touched [--since-base]`                                                   | touched files per repo and the touched units; `--since-base` adds the files committed since `prTarget` (the base branch when not set)                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `table`                                                                    | the verify table: one row per unit, then notes and `other` checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `get <dot.path>`                                                           | one normalized config value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `check [unit…] [--since-base] [--kind <kind>] [--retry] [--also <unit,…>]` | runs checks (default: touched units); `--kind` runs the kinds of a comma list; `--retry` runs a failed test check again; `--also` adds units; `--report` prints `summary.report`. `--json` has `summary` (counts, `flaky`, `report`). The reference for a rerun of a `no touched import or read` failure is the preflight snapshot in a run, the merge base with the `prTarget` branch with `--since-base`, else `HEAD`. `--report` puts the `environment`, `pre-existing` and `unsure` failures with the same unit, check and reason on one line (3 spec names, then `and N more`) |
| `plan check [<file>\|--plan <file\|->]`                                    | the parts that the plan misses; exit 1 when there are any. With a file, it checks that file. Without a file, it checks the plan of the run                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `item <In> --set -`                                                        | writes the item file from stdin after a replan (`Stop: plan change`) and ends the stage `replan`; exit 2: an unknown item, or a run that is not at stage `replan`                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `red [--accept]`                                                           | runs the Tests first command of a tests-first run; prints `RED:` and `NEXT:`; exit 1 when a test fails for the wrong reason                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `docs [--staged]`                                                          | docs check for the branch (default) or the staged commit; see [Docs](extras.md#docs)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `state` / `state clear`                                                    | the open workflow run: a short view (place and last events); `--json` gives the full state                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `state start [quick\|full] [--plan <file\|->]`                             | starts a run after the approval of the plan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `state step <Sn> done`                                                     | records a step of the plan as done, prints `NEXT:` with the next step of the task (exit 2: not a step of the plan)                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `state progress [--json]`                                                  | the ledger: done steps, next step, current item, open blocking findings                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `state request -`                                                          | saves a request of the user that the plan does not cover (text on stdin); the report lists it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `next [--fresh]`                                                           | the next action of the run (`ACTION:`, `WHY:`); `--fresh` starts a new agent when the agent of a message is lost; exit 1: an old run                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `next decide <fix\|keep\|continue\|accept\|stop> -`                        | records the decision of the user at an `ACTION: ask` (his words on stdin); exit 2: a wrong choice; exit 1: no open question                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `result <agent name> -`                                                    | records the report of an agent (on stdin); exit 1 with the expected tail on a broken format; exit 0 with no run; exit 1 outside a project (use `--root <project>`)                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `pr [<ticket>]`                                                            | for each touched repo: the branch (and if it is the base branch), the target, the ticket (from the argument, the branch name or the last 20 commits), the title template, the commands for the body and the `gh pr create` options; the `pr` skill uses it                                                                                                                                                                                                                                                                                                                          |
| `metrics`                                                                  | summary of finished runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `cost [<session.jsonl>]`                                                   | the token use of a session and its subagents: weighted cost and share of each (default: the newest session of the project; no config needed)                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `writing`                                                                  | the writing rules for the prompts: STE rules and the project guide (no config needed)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `say <understand\|ask\|report> -`                                          | check a message (JSON `{points, question?, details?}` on stdin) against `writing.limits` and print it. `report` writes `details` to `report.md` in the state dir                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `prose <file\|-…> [--strict]` / `prose --rules`                            | STE-lite writing check (no config needed) / print the rules                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

<!-- prose-ignore -->

Exit codes: 0 ok; 1 a check failed (also: `get` found no value, `docs` found old docs in `require` mode, `plan check` or `state start` found missing parts, `red` found a test that fails for the wrong reason or does not pass after the code, `next` found an old run (no `engine: 4`), `next decide` has no open question, `result` got a report in the wrong format, `prose --strict` found writing issues); 2 config not valid, or a usage error (unknown subcommand, option, unit or kind; `state step` with an ID that is not in the plan; `next decide` with a wrong choice; `red` in a run that is not tests-first; `red --accept` with no changed test file to accept; a removed command such as `state round`; `item` for an unknown item or at the wrong stage); 3 no config, or a config without `"version": 1`.

To run it without permission prompts, add this allow rule to the settings of the project:
`Bash(node *workflow-core*/scripts/wc.mjs *)`.
