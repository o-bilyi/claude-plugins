# workflow-core reference

The config, the hooks, the state, the parsers, the tests and the CLI. The start is in the [README](../README.md).

## Config reference

The config is `<project>/.claude/workflow.config.json`, v1. [design.md](design.md) §3 has the design notes, and
its appendix has one example for each project shape. A file without `"version": 1` is not valid. Run
`/workflow-core:init` to write a new one.

| Field                          | Default                                  | Meaning                                                                                                                            |
| ------------------------------ | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `version`                      | required: `1`                            |                                                                                                                                    |
| `baseBranch`, `prTarget`       | `origin/HEAD`, then `main`               | per repo; `repos.<dir>` overrides; `prTarget` falls back to the base branch                                                        |
| `pr`                           | `{"titleFormat": "{summary}"}`           | `titleFormat` must contain `{summary}`; `{ticket}` requires `ticketPattern` (regex, any case)                                      |
| `repos.<dir>`                  | –                                        | `baseBranch`, `prTarget`, `format` for one git repo (dir relative to the project root, `.` = root)                                 |
| `units.<name>` / `app`         | –                                        | something checked on its own; `app` = a unit named `app` at `.`                                                                    |
| `format`                       | –                                        | `command`, `extensions` (`["*"]` = all), `runFrom`: `root` (default), `repo` or `unit`                                             |
| `extensions.changed` / `.code` | JS/TS (+ `json` for `changed`)           | files that trigger the Stop hook / that `{code}` expands to                                                                        |
| `process.maxRounds`            | `3`                                      | check and review rounds before the workflow stops and asks                                                                         |
| `process.testsFirst`           | `"full"`                                 | `full`, `always` or `off`: feature runs in full mode write the tests first                                                         |
| `process.preflight`            | `branchTicket: true`, `baseline: "auto"` | check the branch for the ticket; record a baseline at preflight (`"off"` disables)                                                 |
| `reviewers`                    | `[]`                                     | `{agent, paths}`: extra reviewer agents when their path prefixes are touched                                                       |
| `planner.extraChecklist`       | `[]`                                     | extra interview items                                                                                                              |
| `guards`                       | –                                        | `protectedPaths` `{glob, when?: "tracked", message}`, `blockedCommands` `{regex, cwd?, message}`                                   |
| `docs`                         | – (off)                                  | optional docs check; see [Docs](extras.md#docs)                                                                                    |
| `writing`                      | `{"style": "plain"}`                     | `style`: `plain` or `ste100`; `guide`: optional path to the project's writing rules; `limits`: `{points, words}`, default 8 and 20 |
| `models`                       | `{}`                                     | agent name → model. `wc.mjs model <agent>` prints it, and the workflow passes it to the Agent call                                 |

**Unit:** these are the fields of a unit.

- `dir` (required).
- `triggers`: path prefixes from the project root. The default is `<dir>/`, and `""` means all files.
- `checks`, and `stopHook` (default `true`).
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
- `stopHook`: the default is `true`, and `false` for `other`.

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

All hooks exit 0 without a config. Only the guards and the Stop hook can block (exit 2). The agent hook can deny or block a bad agent report. It never blocks for another error, and when it cannot map an agent to the run.

| Event                                   | Script               | Behavior                                                                                                                                                                                                                                                                        |
| --------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PreToolUse `Edit\|Write`                | `guard-files.mjs`    | Blocks a file matching `guards.protectedPaths[].glob` (`*`, `**`, `?`; relative to the project root). `when: "tracked"` blocks only files git tracks.                                                                                                                           |
| PreToolUse `Bash`                       | `guard-bash.mjs`     | Blocks a command segment matching `guards.blockedCommands[].regex` (see below).                                                                                                                                                                                                 |
| PostToolUse `Edit\|Write`               | `format-file.mjs`    | Runs the most specific `format` (unit, then `repos[r]`, then top level) from `runFrom`: `root`, `repo` or `unit`. Never blocks.                                                                                                                                                 |
| PostToolUse `Edit\|Write\|NotebookEdit` | `track-edit.mjs`     | Appends the edited path to `sessions/<session_id>` in that repo's state dir (files older than 7 days are dropped). Never blocks.                                                                                                                                                |
| Pre/PostToolUse `Bash`                  | `track-bash.mjs`     | Before a command, keeps the changed files of each repo with their hashes. After it, records each file that the command changed, moved or deleted, as `track-edit.mjs` does, and formats it. Skips commands that only read (`git status`, `grep`, `ls`, `wc.mjs`). Never blocks. |
| Stop                                    | `verify-changed.mjs` | `wc.mjs check --stop` semantics, limited to the files this session edited (a session that edited nothing exits 0); failures go to stderr with exit 2, warnings to a `systemMessage`.                                                                                            |
| PreToolUse `SubagentHandback`           | `agent-hook.mjs`     | Auto mode: checks the report of an awaited agent with `recordResult` and records it. Prints `permissionDecision: "deny"` with the error on a bad report.                                                                                                                        |
| SubagentStop                            | `agent-hook.mjs`     | Records the tokens and the duration of the agent from its transcript. Outside auto mode, it also records `last_assistant_message` when the transcript has no `SubagentHandback` call, and blocks a bad report, but not when `stop_hook_active` is true.                         |
| SessionStart                            | `session-start.mjs`  | One line per repo: `<repo>: branch=<b> changed=<N> baseline=<yes (N errors)\|no>`. One more line when a workflow run is open.                                                                                                                                                   |

**Guards.** A guard prints `Blocked: <message>` and exits 2. A missing config, or a config that is not
valid, never blocks. The guard splits a command into segments on newlines, `;`, `&&`, `||`, `&`, `|`,
`(` and `)` outside quotes. Thus it does not block `echo "npm start"`.

A rule with `cwd` applies in these cases:

- The cwd of the hook is that dir or a dir below it.
- An earlier `cd <dir>` segment moves there.
- The segment names the dir as a path (`ui`, `./ui/x`, `--prefix=ui`).

**Stop.** The hook does nothing when the input has `stop_hook_active`. It selects the units with `stopHook`
whose triggers match a touched file with an `extensions.changed` extension. It runs only their checks
with `stopHook`. The units run in parallel, and the checks of a unit run in order.

- The fingerprint of a unit is HEAD, its touched entries (also the entries of the units in its
  `dependsOn`) and its resolved config. When the fingerprint
  matches the last passing run, the hook skips the unit.
- When the tool of a check is missing (the first token contains `/` and is not executable), the hook
  skips the check and reports it. The unit does not fail.

## Missing config

When `.claude/workflow.config.json` is missing or has no `"version": 1`, the hooks do nothing and exit 0.
`wc.mjs` exits 3 and tells the user to run `/workflow-core:init`. `wc.mjs writing` and `wc.mjs prose` work
without a config.

## State and baseline

The state is in the git dir of each repo, under `$(git rev-parse --git-path workflow-core)`. The plugin
writes nothing to the work tree.

```
baseline/dirty                  "<sha1> <path>" of files dirty when the baseline was saved
baseline/meta.json              savedAt, HEAD, per unit and check: error count or why it was skipped
baseline/<unit>/<check>.errors  "<count>\t<error line>" per distinct error
checked/<unit>.fp               fingerprint of the last passing check (HEAD, touched entries, unit config, baseline)
tsbuildinfo/<unit>/<check>      incremental tsc state
run.json                        the open workflow run (project-wide; see below)
progress.md                     the progress ledger of the open run: steps, tasks, open findings, events
plan.md                         a copy of the plan of the open run, for `scope`
metrics.jsonl                   one line per finished run (project-wide)
```

- A file in `baseline/dirty` with the same hash is not "touched" until somebody edits it again.
- `baseline save` runs `run` for each check with a `parser`. `process.preflight.baseline: "off"` turns
  it off, and `--force` overrides that.
- Parser output that the parser cannot read, or a non-zero exit with no parsed errors, makes the check
  use the exit code. The check also shows a warning.

**Caused errors.** With a baseline, a check runs `run`. An error is `caused` when it occurs more often
than in the baseline. The report shows it once, with `(+N)` when N is more than 1.

Without a baseline, a check runs `changed` (if set). An error is `caused` when it is in a touched file
of the unit. The check returns errors in other files as `untouched` lines, up to 200. The script tags
each of them by its imports: `unsure` when the file imports a touched file (or a touched workspace
package), else `pre-existing`. The tags are in `tags` of the check.

Tests have no baseline. A test check runs `run` when a touched file matches `fullWhen`. If not, it runs
`related`, and if there is no `related`, it runs `run`.

**Run state and metrics.** `run.json`, `plan.md` and `metrics.jsonl` belong to the project, not to one
repo. They go in the state dir of the root repo. In a workspace, they go in the state dir of the first
repo, by name. `/workflow-core:learn` reads the metrics.

`metrics.jsonl` goes in the state dir that all worktrees of that repo share
(`git rev-parse --git-common-dir`). Thus the runs of a worktree stay when you remove the worktree. A new clone starts
with no metrics.

The scripts make the decisions of the loop, and the workflow does what they print:

- `state start` first checks the parts of the plan (`plan check`). A plan must have steps (`S1`…), acceptance criteria (`A1`…), a reuse map, an out-of-scope part and an `## Execution` part with `Mode:`. In full mode, it also needs a size estimate. A plan without these parts does not start a run. A path that does not exist needs "(new)" on its
  line. A path with a slash exists when a tracked file ends with it. The script does not check a name without a slash. A plan also needs an `## Interview` part: a full plan has `Why:`, `Approach:` and one or more `Q: … — A: …` lines, and a quick plan has `Why:`. A bug plan (`Kind: bug`) also needs a `## Tests first` part, a `## Tasks` part and a `## Root cause` part. A bug plan with only "(manual)" criteria needs no Tests first part.
- `state start` keeps the mode, the kind, a copy of the plan, the branch of each repo and `engine: 2`.
  SessionStart tells you when the open run belongs to another branch.
- `next` decides each step from `run.json`. It prints one action with a `WHY:` line (see the CLI table).
  It runs `preflight`, `red`, `coverage`, `scope` and `diffstat` inside, counts the rounds, and records
  the findings, the disputes and the metrics. A run that has no `engine: 2` (a run of 0.21.0 or
  older) makes `next` exit 1: the user runs `state clear`.
- The hooks record the result of each agent. `result <name> -` (the report on stdin) does the same by hand, and is the fallback of `ACTION: wait`. The script checks the
  format of the last lines, and keeps the result in `run.results`. It exits 1 with the expected tail on a
  broken format. `result tester` exits 1: the script records the tester result, and no agent reports it.
  Without a run, `result` exits 0 and records nothing. When `next` waits for exactly one agent of a type, the type is a valid
  name.
- A review pass asks in three cases. The run has no round left. A reviewer confirms a dispute
  (`(confirms <id>)`). A reviewer lists a disputed finding again without `confirms`. The checks
  run again after each fix round. The `maxRounds` limit alone ends a loop.
- A bug plan with `Hypothesis:` has `Root cause:` in the report of T1. `refuted` makes `next` ask, and
  `confirmed` goes on. A `## Root cause` part has `Cause:` with `Evidence: <path>:<line>`, or
  `Hypothesis:`. `plan check` needs the part in a bug plan.
- `progress.md` is the ledger of the run. The scripts write it on each write of a run (not of `state set` without a run), and
  `state clear` removes it. It stays after `metrics record` until the next `state start` or
  `state clear`. It lists the steps by task, the next step, the open blocking findings of the last review
  pass and the events with their times. A new session reads it with `state progress`.
- `state step <Sn> done` records a step. The implementer runs it after each step. `state note -` records
  a note (text on stdin). `next decide` also records the words of the user as a note. Each of these
  commands adds an event.
- `scope` also reads the touched `package.json`, `go.mod` and `requirements.txt`. It lists each
  dependency change that the plan does not name in backticks (`date-fns`), or that its out-of-scope
  part names. It changes a quick run to full mode when it touches more than one unit or three files, or
  changes a dependency.
- `red` runs the `Command:` of the `## Tests first` part for each criterion. A full feature run is
  tests-first when `process.testsFirst` is not `off`. A bug run is always tests-first, in quick and in
  full mode: the criteria of the bug have `Expect:` lines. A bug plan with only "(manual)" criteria prints
  `RED: manual` and `NEXT: ask`: you do the steps before the fix and after it. T1 writes the tests and empty stubs. The first run
  (`RED: red`, `NEXT: continue`) needs each `Expect:` test to fail with its text and no load error, and
  each `(holds)` test to pass. It saves a snapshot commit in `refs/workflow-core/<runId>/red` through a
  temporary index, so the work tree, the index, `HEAD` and the branches do not change. It also keeps
  the hash of each test file, and lists the other touched files for the reviewer.
  Later runs replay the current test files on a temporary git worktree of the snapshot. The copy links
  `node_modules`, `.venv`, `venv`, `.pnp.cjs` and `.pnp.loader.mjs` at any depth. It does not link
  `dist`, `build` or `.next`. In the copy, each `Expect:` criterion must fail with its text and no load
  error, and each `(holds)` criterion must pass. On the real tree, each criterion must pass
  (`RED: green`). A test can change when it still fails without the code.
  A criterion that passes in the copy prints `NEXT: ask`. The reason is
  `<id> passes without the code`, and the output has the diff of the test files since the first run.
  Each criterion must run one or more tests. The script reads the count from the summary of vitest,
  jest and `node --test`. At the first run, 0 tests prints `NEXT: fix`. Later, 0 tests prints
  `NEXT: ask`. For another runner, the script has no count and prints a warning.
  When the copy cannot run (a load error of a criterion, no snapshot or a worktree failure), the
  script uses the hashes. With no changed test file, it prints the warning "cannot run the copy", and
  the real tree decides. With a changed test file, it prints `NEXT: ask` with the diff.
  The copy has no build. A test that imports a package from `dist` cannot load in the copy, so the
  script uses the hashes for it. The script always removes the worktree.
  Limits of the replay: the dependency dirs in the copy are links to the real ones. A test that imports
  a sibling workspace package thus runs against the current code of that package. This can give a
  false `passes without the code` ask. The replay does not see a weaker config, setup or fixture file
  that is not a test file. An example is a vitest or jest config with `passWithNoTests` or an
  `exclude`. The reviewer sees these files in the list of other touched files. The replay also does
  not see a weaker test that still fails in the copy with its Expect text. An example is one assertion
  removed of two, or one skipped test of a criterion that runs several tests. Skipped and todo tests
  do not count as run.
  After the user agrees to a change, `red --accept` keeps the current hashes. After it, the replay is
  skips the replay, and only the hashes guard the test files. `state clear` and `state start` remove the
  snapshot refs.
- `coverage` runs inside `next`, after the last PASS of the checks and before the review pass. It lists the acceptance criteria that no touched test names by
  ID, for example `test('A1: …')`. It does not block: the reviewer looks for a test that checks each
  listed criterion. A criterion with "(manual)" after its ID needs no test: the report lists it for the user.
- `metrics record -` adds what the run knows to the values that you give. These are the mode, the kind, the rounds, the time of each phase and the size against the estimate. They also include the stops to ask, the red state and the findings. `next` records them once, at the report. `metrics`
  shows the means and the median size against the estimate.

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
- With a baseline, the baseline tells the new errors. Without a baseline, each error counts, and the
  check has a warning: some errors can be from before the change.
- The report shows `## web (depends on lib)`, and the JSON has `dependentOf`.
- The Stop hook does not check dependent units, because full runs are too slow for each stop.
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

| Command                                                                             | Does                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `doctor`                                                                            | units outside git, unknown `repos` keys, missing binaries, unresolved bases                                                                                                                                                                                                                                                                                                                  |
| `units`                                                                             | units grouped by repo, with base branch, PR target and state dir                                                                                                                                                                                                                                                                                                                             |
| `touched [--since-base]`                                                            | touched files per repo and the touched units                                                                                                                                                                                                                                                                                                                                                 |
| `table`                                                                             | the verify table: one row per unit, then notes and `other` checks                                                                                                                                                                                                                                                                                                                            |
| `get <dot.path>`                                                                    | one normalized config value                                                                                                                                                                                                                                                                                                                                                                  |
| `config`                                                                            | the normalized config as JSON                                                                                                                                                                                                                                                                                                                                                                |
| `reviewers [--since-base]`                                                          | `reviewers[]` agents whose paths are touched                                                                                                                                                                                                                                                                                                                                                 |
| `check [unit…] [--stop] [--since-base] [--kind <kind>] [--retry] [--also <unit,…>]` | runs checks (default: touched units); `--kind` runs the kinds of a comma list; `--retry` runs a failed test check again; `--also` adds units; `--report` prints `summary.report`. `--json` has `summary` (counts, `flaky`, `report`). The reference for a rerun of a `no touched import or read` failure is the preflight snapshot in a run, the merge base with `--since-base`, else `HEAD` |
| `plan check [--plan <file\|->]`                                                     | the parts that the plan misses; exit 1 when there are any. Without `--plan`, the plan of the run                                                                                                                                                                                                                                                                                             |
| `red [--accept]`                                                                    | runs the Tests first command of a tests-first run; prints `RED:` and `NEXT:`; exit 1 when a test fails for the wrong reason                                                                                                                                                                                                                                                                  |
| `coverage [--plan <file\|->]`                                                       | the acceptance criteria that no touched test names; prints `COVERAGE:`; always exit 0 (the reviewer decides)                                                                                                                                                                                                                                                                                 |
| `scope [--plan <file\|->] [--since-base]`                                           | touched files and dependency changes that the plan does not name or puts out of scope; exit 1 when there are any. Without `--plan`, the plan of the run                                                                                                                                                                                                                                      |
| `diffstat [--since-base]`                                                           | added and deleted lines per repo, untracked files included; a file dirty at the baseline counts from its baseline content                                                                                                                                                                                                                                                                    |
| `preflight [unit…] [--force]`                                                       | branch, ticket match, dirty files, then `baseline save`                                                                                                                                                                                                                                                                                                                                      |
| `baseline save [unit…] [--force]` / `status` / `clear [unit…]`                      | records, shows or removes the baseline                                                                                                                                                                                                                                                                                                                                                       |
| `docs [--staged]`                                                                   | docs check for the branch (default) or the staged commit; see [Docs](extras.md#docs)                                                                                                                                                                                                                                                                                                         |
| `state` / `state get <key>` / `state set <key=value…>` / `state clear`              | the open workflow run: a short view (place and last events); `--json` gives the full state                                                                                                                                                                                                                                                                                                   |
| `state start [quick\|full] [--plan <file\|->]`                                      | starts a run after the approval of the plan                                                                                                                                                                                                                                                                                                                                                  |
| `state step <Sn> done`                                                              | records a step of the plan as done, prints `NEXT:` with the next step of the task (exit 2: not a step of the plan)                                                                                                                                                                                                                                                                           |
| `state note -`                                                                      | records a note, for example a decision of the user (text on stdin)                                                                                                                                                                                                                                                                                                                           |
| `state progress [--json]`                                                           | the ledger: done steps, next step, current task, open blocking findings                                                                                                                                                                                                                                                                                                                      |
| `next [--fresh]`                                                                    | the next action of the run (`ACTION:`, `WHY:`); `--fresh` starts a new agent when the agent of a message is lost; exit 1: an old run                                                                                                                                                                                                                                                         |
| `next decide <continue\|accept\|stop> -`                                            | records the decision of the user at an `ACTION: ask` (his words on stdin); exit 2: a wrong choice; exit 1: no open question                                                                                                                                                                                                                                                                  |
| `result <agent name> -`                                                             | records the report of an agent (on stdin); exit 1 with the expected tail on a broken format; exit 0 with no run; exit 1 outside a project (use `--root <project>`)                                                                                                                                                                                                                           |
| `metrics` / `metrics record -`                                                      | summary of finished runs / record the run (JSON on stdin)                                                                                                                                                                                                                                                                                                                                    |
| `writing`                                                                           | the writing rules for the prompts: STE rules and the project guide (no config needed)                                                                                                                                                                                                                                                                                                        |
| `say <understand\|ask\|report> -`                                                   | check a message (JSON `{points, question?, details?}` on stdin) against `writing.limits` and print it. `report` writes `details` to `report.md` in the state dir                                                                                                                                                                                                                             |
| `model <agent>`                                                                     | print the model of the agent from `models`, or nothing (exit 0)                                                                                                                                                                                                                                                                                                                              |
| `prose <file\|-…> [--strict]` / `prose --rules`                                     | STE-lite writing check (no config needed) / print the rules                                                                                                                                                                                                                                                                                                                                  |

<!-- prose-ignore -->

Exit codes: 0 ok; 1 a check failed (also: `get` found no value, `docs` found old docs in `require` mode, `scope` found files or dependency changes outside the plan, `plan check` or `state start` found missing parts, `red` found a test that fails for the wrong reason or does not pass after the code, `next` found an old run (no `engine: 2`), `next decide` has no open question, `result` got a report in the wrong format, `prose --strict` found writing issues); 2 config not valid, or a usage error (unknown subcommand, option, unit or kind; `state step` with an ID that is not in the plan; `next decide` with a wrong choice; `red` in a run that is not tests-first; `red --accept` with no changed test file to accept; a removed command such as `state round`); 3 no config, or a config without `"version": 1`.

To run it without permission prompts, add this allow rule to the settings of the project:
`Bash(node *workflow-core*/scripts/wc.mjs *)`.
