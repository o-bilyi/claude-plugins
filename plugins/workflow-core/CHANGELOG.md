# Changelog

All notable changes to workflow-core. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/) (0.x: minor versions may break).

## 0.42.1 - 2026-12-31

### Fixed

- A refusal at a `Stop: wrong test` question no longer counts as an agreement. Answer `keep` when the test is right: your words go to the implementer, and a later change of the test asks you. `continue` now only means that you agree.

## 0.42.0 - 2026-12-31

### Added

- `red` compares the assertions of a changed test with the red snapshot. A changed expectation or an older test goes to you, with the diff. A changed setup goes to the reviewer with no question.
- A lesson can have roles, for example `[app, planner]`. Then only these agents get it.
- Lessons that wait: a lesson over the cap goes to `.claude/workflow-lessons-waiting.md` with no question. The report shows the number, and `/workflow-core:learn` decides on each one with you.

### Changed

- After you accept a changed expectation, the accepted tests are the new base, and the replay stays on. `continue` sends the change back to the implementer with your words.
- The implementer corrects a wrong setup of its own test with no `Stop: wrong test`. After you agree to a wrong test, its change brings no second question.
- At an environment question, `continue` turns the sandbox off only when the reason names the sandbox, or when the same failure comes back.
- A question counts as repeated (`repeatedAsks`) when its item, kind and full text are the same. Before, the kind and the first line were enough.

### Fixed

- A changed expectation no longer passes with no question only because the test still fails without the code.
- A lesson over the cap is no longer lost.
- In a run with no items, the reviewer and the report get the `No change:` lines. In the final fix of an
  item run, the report gets them too.

## 0.41.0 - 2026-12-30

### Added

- The line `No change: <path> — <reason>` in the report of the implementer of an item. It counts only for a planned file that exists. Then `next` asks no question and starts no round. The reviewer checks the reason, and the report lists these files.
- `red` and the snapshots of a run keep the saved builds of the linked workspace packages. The copy of `red` uses them.
- The metrics have the questions of each run. `metrics` shows them by kind, and the number of repeated questions.

### Changed

- After `keep` at the question about files that do not exist, the run goes on with no agent. The words of the user go to the reviewer.
- The environment question starts with "Some checks did not run: the environment stopped them."
- The item file has the full text of each criterion and the nested lines of criteria and steps.

### Fixed

- A moved file gives no question about its old path.
- A rebuilt workspace package no longer gives a false `passes without the code`.
- A sandbox failure (`EMFILE: too many open files`, `connect EPERM`) gets the tag `environment`. It starts no round, and `red` does not count it as a good red result.
- When `git worktree add` fails, the copy still gets the files of the commit. When the copy cannot run, the question has the error of git.
- A run counts only its own planner tokens and seconds.
- In a run with no items, you can answer a question from the last check. Before, `next` stopped with
  "implementer-fix has no result".
- A value in the plan keeps its backticks, unless one pair holds the whole value.

## 0.40.1 - 2026-12-29

### Fixed

- The spec stage searches for the test of a criterion in the test file of the `Command:` line first. Then it searches the added lines of the touched test files.
- The spec stage ignores a test call inside a string.

## 0.40.0 - 2026-12-29

### Added

- The first review pass gets the diff between two snapshot commits. In a run with no items, the first pass also gets the files that were dirty before the run. A later pass gets only the diff of the fix. It also gets the findings that went to the fix, the open should-fix findings and the decisions of the user. Each decision has a mark: skip or fix. Only the reviewers that the fix concerns run again. In the pass that changes a quick run to full mode, each matched reviewer runs. Each project reviewer then gets the diff of the first pass.
- The reviewer prompt has the lessons of the unit and the severity rule. A wrong result that a user can reach, lost data or a security hole is blocking.
- The run offers the fix of should-fix findings one time for each item. The open ones stay in the report, with their pass number.
- `red` accepts a test that passes early when an earlier step of the run made it true.
- A failing `(holds)` test gets one free try, then the ask `holds`.
- The plan check reads the `Command:` lines with their unit: `pnpm --dir` and `pnpm -C` fail only when they name the unit folder. A path that starts with the unit folder, and does not exist from inside the unit, fails too. The check also reports a bare file name on a `Files:` line.
- A `UserPromptSubmit` hook names the workflow skill and the plan template in plan mode.
- The planner has rules for `Files:`, `Command:` and `(holds)`. The implementer makes a stub for each new module before `red`.
- After a replan, the report action tells the main session to correct the plan file.
- The `curator-learn` prompt has the text of the lessons and the list of what the plugin handles.

### Fixed

- A URL path such as `/favicon.ico` in a plan is not a missing file, except on a `Files:` line.
- A free `red` problem (a load error or no test ran) adds no `test` signal. The load error text says to add a stub.
- A script duplicate that the user skipped does not block again.
- `queued_command` entries of a transcript do not change the active time of an agent.
- `estimateOf` reads only the Size estimate part.
- A spec file has a blank line after each `### S` heading.

## 0.39.0 - 2026-12-18

### Added

- A `PreToolUse` hook on `ExitPlanMode` runs the plan check. The hook denies a plan that fails one time for each plan text. The reason lists the problems and names the skill and the new template `templates/plan.md`.
- `checks.sandbox: false` in the config: the main session runs each `next` outside the sandbox. The first output has a `SANDBOX:` line. The implementer runs `red` in the sandbox. With no key, "continue" at an `environment` ask sets the sandbox off for the run, and `next` offers the config line. `doctor` asks one time when the last run had an environment failure and the config has no key. `init` asks about it.
- A `next` call with a step file that does not exist and is not in the diff asks the `plan` question, with no fix round.
- The report shows the output tokens in the `Agents:` point, and the checks of the pre-existing failures in the `Tests:` point.
- The reviewer gets a `new test folder` fact for a changed test file in a folder with no tracked test file.
- The spec ask and the README explain the spec file of a unit.

### Fixed

- A file name with `create` in backticks no longer marks the other paths of its line as new.
- The Size estimate part needs a number with the word "lines", and `estimateOf` takes the number before "lines".
- Each subagent that stops while a run is open counts in the `Agents:` usage, also with no meta name.
- The `environment` ask groups the failures of one unit, check and reason.
- A run whose criteria all hold before the change no longer says that the tests fail as they must.
- The `feature-workflow` skill: no invented Interview lines, a user change while an agent runs goes to `state request -`, and the `SANDBOX:` rule.

## 0.38.0 - 2026-12-17

### Added

- `docs.pathsKey`: the frontmatter keys that list the code of an area doc (a string or an array, default `["code_paths"]`). The first key that a doc has is used, for the current docs and for the base. Thus Claude Code rules (`.claude/rules/*.md` with `paths:`) can be area docs: set `["code_paths", "paths"]`.
- `doctor` reports each area doc that has none of the keys: the docs check ignores such a doc.

### Fixed

- Globs accept `{a,b}` (for example `src/**/*.{ts,tsx}`), in area docs and in `protectedPaths`. An inline list splits on commas outside `{}`.
- A paths key with one string (`paths: src/**`) is read as one glob.
- The "not covered" line, the documenter, `init` and the docs name the configured key, not only `code_paths`.

## 0.37.0 - 2026-12-17

### Added

- The `SubagentHandback` hook saves the full report to `<state>/reports/<name>-<n>.md` and gives the main session a short summary: the verdict, the counts and `Full report: <path>`. `wc.mjs result` saves the file too. If Claude Code does not apply `updatedInput` to `SubagentHandback`, the full report still arrives (open question).
- `wc.mjs pr [<ticket>]` gives, for each touched repo, the branch, the target, the ticket, the title template and the `gh pr create` options. The `pr` skill uses it and is shorter (635 to about 410 words).
- `next` prints how to call the Agent tool at `ACTION: agent` and `ACTION: agents`, and the rules of `ACTION: report`. The `feature-workflow` skill no longer repeats the instructions of each action (839 to about 720 words).
- `wc.mjs cost [<session.jsonl>]` shows the weighted token use of a session and its subagents, and the share of each. It works without a config.
- The `feature-workflow` skill: the main session does not read code or reports, and gives user requests at `ACTION: report` to an agent. The `docs` skill starts `workflow-core:documenter` in a project with no docs section.

## 0.36.1 - 2026-12-16

### Fixed

- `--since-base`, the merge base and the docs skip trailer use `prTarget` (new repo field `sinceBase`), not the base branch. `doctor` reports a `prTarget` that does not exist.
- The Jest `Cannot find module 'x' from 'node_modules/...'` failure is `environment`, also for a path that starts with `node_modules/`.
- The Vitest header-only `FAIL` blocks take the shared error block, so they get the same tag.
- `--report` groups the failures that are not `caused` and have the same unit, check, tag and reason on one line.

## 0.36.0 - 2026-12-16

### Added

- **Living spec.** A PASS run with red merges its criteria and tests into `docs/specs/<unit>.md`. The script decides; the new `curator` agent only proposes ops. A drop goes through the ask `spec`.
- **Lessons.** A run records signals (`test`, `stop`, `user`, `env`, `review`, `size`). When it has signals, the curator proposes lessons, and the user approves them (ask `lessons`). They go to `.claude/workflow-lessons.md` or `.claude/rules/`.
- **Reading.** The planner reads the lessons and the specs of the changed units. The implementer prompt has the lessons of its unit.
- **Report.** New `Spec` and `Lessons` parts. The spec and lessons files of the run count as planned in the scope.

## 0.35.1 - 2026-12-15

### Fixed

- **`red` command.** `wc red` checks only the criteria of the current item, as `next` does. Before, the implementer saw the criteria of done and later items and asked for a plan change.
- **Plan question.** A new choice `next decide keep -` keeps the plan: the words of the user go to the implementer, and no planner starts. `continue` still means "agree with the change".
- **Replan.** When the new item file has the same criteria, Expect texts, unit and command, the good red result stays. The new implementer starts at the code stage and does not write the tests again.

## 0.35.0 - 2026-12-15

### Fixed

- **Nested repo.** A run started in a nested git repo uses the config of the outer run (`ownerRoot`).
- **Unknown repo key.** A step file check skips a `start` key that is not in `model.repos`.
- **Tests report.** A tests-stage report needs no Item summary.
- **Report.** A should-fix that a later pass replaced is not listed, and the Duplication found section holds only its own text.
- **Progress.** `progress.md` marks the steps of a done item.
- **Test names.** The ID can be anywhere in the full test name. The jest `-t` argument is removed, and the spec files run once.

### Changed

- **`red` in the tests stage.** The implementer runs `red` until `RED: red`. `next` uses the recorded red when the test files did not change.
- **"No test ran".** Red with only "no test ran" goes back to the same implementer and uses no round (the third time does).
- **Green.** A passed test check of the unit with an unchanged diff runs no test command again.
- **Environment.** After an environment failure, the implementer prompt names the unit and says to run `red` and its tests with the sandbox off.
- **Points.** The default limit is `points: 8`, and `doctor` warns about an old limit.
- **Planner.** Each item has 3 or 4 criteria, and the test-name rule is the new one.

## 0.34.1 - 2026-12-15

### Fixed

- **Environment failures start no round.** A test or lint run that fails because a package in
  `node_modules` cannot load its own file (a sandbox rule hides it, or the install is broken) is tagged
  `environment`, also in a touched spec. The result is FAIL with `, N environment`, and `next` asks the user
  to fix the environment and continue, accept, or stop. Before, the failure was `caused` and wasted a fix round.
- **Cut tsc unions.** `"a" | ... 3 more ... | "z"` shows different members in different runs. It becomes
  `<union of N literals>`, so an error that is at the reference is not `caused`. The reference cache format is 3.

### Added

- **`state request -`** saves a user request that the plan does not cover. `ACTION: clear` says to save the
  requests first, and the report lists them for the main session to do. Before, /clear lost them.

## 0.34.0 - 2026-12-15

### Changed

- **`ACTION: clear`.** The first `next` after the plan is approved tells the user to run /clear and type
  "continue". The run goes on from disk. The item ask has a hint to run /clear too, and the session-start
  line names `workflow-core:feature-workflow` step 3 and the path of `wc.mjs`.
- **`process.maxRounds` counts opus rounds, default 1.** Each fix round starts a new implementer, and a
  round after the first uses opus.
- **`next decide fix`** at the item ask fixes the should-fix findings of the item. A clean item goes on with no ask.
- **API errors.** An agent that stops on a server or network error is not a round: `next` waits 30 s, 1 min,
  2 min and starts the same agent again. After 3 tries, or at once on a usage limit, it asks the user.
- **A step with files** that are not in the diff of the item gets a round ("Steps not done"). `plan check`
  needs a `Files:` part for a step with a path.
- **Root.** `findRoot` goes up from the project dir to the nearest `.claude/workflow.config.json`.
- **Shorter SKILL.** `doctor` and `next` print what to do without a config, or with a config that is not
  valid, and `doctor` says to tell the user about each problem. The SKILL no longer has these steps or the
  `next --fresh` fallback, which the message action prints.

## 0.33.2 - 2026-12-14

### Changed

- **`red` is one batched run for jest and vitest.** It runs the touched spec files once with `--json` (vitest:
  `--reporter=json`), and reads one result for each criterion. A `node --test` or pytest command with no
  test file gets the spec files.
- **The Expect text is a hint** for jest, vitest and `node --test`: a mismatch is a warning. A runner without a
  count still needs it.
- **A failure of the environment asks.** A load error in a file that is not ours, or no JSON, prints
  `RED: environment` and `NEXT: ask`, writes no red state and uses no round.
- **The copy replay runs only when a touched test file differs** from the red state.
- **`next` skips the checks and the final `red`** when the diff did not change since the last pass.

### Fixed

- **A fix prompt no longer overwrites its findings.** A long prompt goes to `<name>-<n>-prompt.md`.
- **A directory in the plan counts for scope only** on a `Files:` line or in a part whose heading has the word
  "files". Before, a directory in any prose line put all its files in the plan.

## 0.33.1 - 2026-12-11

### Fixed

- **Reference errors match on macOS.** `withCopy` resolves the real path of the copy dir. Before, the reference
  keys had a `/var/...` path and no error matched, so every error was `caused`. The reference cache has a
  `format` (now 2): a cache of 0.33.0 runs again once.
- **The `tsc` parser sorts unions of string literals** (`"a" | "b"`), so an incremental and a full run give the
  same key.
- **The planner is in `## Agents`.** The hook saves its usage in `planner-usage.json` when no run is open, and
  `state start` moves it into the run.

## 0.33.0 - 2026-12-11

### Changed

- **Item mode for big tickets.** A plan for two or more units has an `## Items` part (`### I1 — <name>` with
  `Goal:`, `Files:`, `Uses:`, `Criteria:` and `Out of scope:`). Each item gets a fresh `implementer-I<n>`.
  It reads its item file and the summaries of the done items. Then come the checks, `red` for its criteria and a
  review. After each item, `next` asks (kind `item`) and the run waits for "continue". `stop` there ends the
  run as `STOPPED (<done> of <all> items done)`, not FAIL. The state dir has `items/index.md` and
  `items/I<n>-<slug>.md`; the script draws the checkboxes.
- `Stop: plan change` in an item starts the planner (`planner-item.md`). The new item file comes through
  `wc.mjs item <In> --set -`. A second `next` during a replan waits for the planner.
- A tests-first plan has one implementer in two stages: tests and stubs first, then `red`, then a message
  "write the code" to the same agent. No separate T1.
- `engine: 4`. A run of engine 3 is an old run: use `state clear`.

### Removed

- The task cut: `tasks.mjs`, `buildTasks`, the `Steps:` line of Tests first and the `## Tasks` refusal.
- The step IDs in a criterion line (`A7 (S6)`) and the `importsOf` export.

### Fixed

- `plan check <file>` reads the file argument. It read the run plan and ignored the argument.

## 0.32.0 - 2026-12-11

### Changed

- **Each `next` message goes to a file.** The agent gets one line: `Read the file <path>. It has the full
message.` A filled prompt of more than 20 lines also goes to a file.
- The questions to the user start with a plain question that ends with "?". The details stay below it.
- The implementer prompt has the red lessons: the first failing assertion, the Expect text as its message,
  no `git add`, and no stray files.
- The report counts tokens as input plus cache creation plus output. The cache reads show as a separate
  number.
- `plan check` has fewer false positives. A `Files:` line on an indented line under a step counts for that
  step. The criterion IDs come from the Acceptance criteria part only. A path under the state dir counts as
  existing.

## 0.31.0 - 2026-12-11

### Changed

- **The script builds the tasks.** Each step has a `Files:` line, and `state start` records the tasks in
  the run (`engine: 3`). The script does not cut between steps that share a file or a direct import. A
  criterion names its steps (`A7 (S6) Expect: …`) and `next` checks it after them. A tests-first plan has a
  `Steps:` line for T1. A run of 0.30.0 is an old run: use `state clear`.
- `plan check` refuses a hand-written `## Tasks` part.
- The hooks format the files of a Bash command that fails (`PostToolUseFailure`).

## 0.30.0 - 2026-12-11

### Changed

- The hooks still format each file after an `Edit`, a `Write` or a Bash command. `/workflow-core:verify`
  stays.
- The config ignores an old `stopHook` key.

### Removed

- The Stop hook (`verify-changed.mjs`), `track-edit.mjs` and the session record.
- `check --stop` and the fingerprint cache. You can delete the old `checked/<unit>.fp` files in the git
  dir.
- The `stopHook` setting of a unit and of a check.

## 0.29.0 - 2026-12-11

### Changed

- **A plain stop replaces the disputes.** The implementer ends with `Stop: wrong finding — <id> —
<evidence>`, and `next` asks the user (`continue` or `stop`).
- In a tests-first run, the coverage text says that the `red` step proved the criteria.

### Removed

- The disputes: the `Disputed findings` report section, `(confirms <id>)`, the dispute ledger part and
  the dispute metrics.

## 0.28.0 - 2026-12-11

### Changed

- **One reference for pre-existing errors.** In an open run, a parser check (lint, typecheck) that has
  errors runs its `run` command again at the run reference, in a temporary copy. An error is `caused`
  when it occurs more often than there. The counts are cached per reference commit, unit, check and
  command. The preflight runs no parser check.

### Removed

- `wc.mjs baseline save`, the baseline store (`baseline/meta.json` and the `.errors` files),
  `process.preflight.baseline` and `baseline=` in the session-start line. `baseline/dirty` stays.

## 0.27.0 - 2026-12-11

### Removed

- **Unused `wc.mjs` commands.** No skill, agent, command or hook used them. The commands are `config`,
  `reviewers`, `diffstat`, `coverage`, `preflight`, `scope` and `model`, `baseline status` and
  `baseline clear`, `state get`, `state set` and `state note`, and `metrics record`. `next` still runs
  the preflight, the coverage, the scope check and the diffstat. The removed commands now exit 2 with
  the usage. The lib code that only they used is gone.

## 0.26.0 - 2026-12-10

### Changed

- **`next` runs the checks.** It runs `check --retry` itself and records the `tester` result. No tester
  agent starts. A check that started and has no result makes `next` ask, so a run longer than the
  600000 ms Bash limit does not loop. The main session runs `next` with that timeout.
- **A reference for `pre-existing`.** A failure with no touched import or read runs again at the
  preflight snapshot (the merge base with `--since-base`, else `HEAD`). It stays `pre-existing` only
  when the same test names fail there. Else it is `unsure`. When the copy at the reference fails, the
  failure is `unsure` with the reason `reference unavailable`. Outside an open run, `check` does not use
  the snapshot of an old run.
- **Script facts replace the simplifier.** `duplicates.mjs` lists added duplicate function bodies and
  unused exports of JS/TS files. The reviewer gets them as facts, and each added duplicate is a blocking
  finding `script D<n>`. The reviewer has the reuse rules of the simplifier.
- `result tester` exits 1. `check --report` prints the report. `check` no longer saves
  `tester-summary.json`.
- The plan line `Also check: <unit>` adds units to the checks.

### Removed

- The `tester` and `simplifier` agents, the tester prompt, and their evals. `doctor` warns about a
  config that names `workflow-core:simplifier`; `next` ignores it.

## 0.25.0 - 2026-12-10

### Changed

- **The hooks record the agent reports.** A `PreToolUse` hook on `SubagentHandback` checks the report
  with `recordResult` and denies a bad report. A `SubagentStop` hook records the report outside auto
  mode, and blocks a bad report, but not when `stop_hook_active` is true. The prompts, the agent files
  and `next` no longer tell an agent to run `result`. `result` stays as the manual fallback of
  `ACTION: wait`.
- **`run.json` has a lock.** A `mkdir` lock wraps each read-change-write of the hooks and of `result`.
- **The hooks share `readStdin`.** `scripts/lib/stdin.mjs` replaces seven copies of the function.

### Added

- **Tokens and duration for each agent.** `SubagentStop` reads the transcript. The report has an
  `## Agents` part with one line for each agent and a `Total` line. `metrics.jsonl` has `tokens` and
  `agentSeconds`.

## 0.24.0 - 2026-12-10

### Changed

- **The script writes the tester report.** `check --json` has `summary`: the counts, the flaky
  failures and `report` (the table, `## Failures`, `## Skipped`, `## Flaky` and the RESULT line). The
  script tags the untouched lines and the lines of a dependent unit by their imports, including imports
  of another unit and workspace package names. The tester copies `summary.report`.
- **`result tester` compares the report with the summary.** `check` without `--stop` saves
  `tester-summary.json`. `result tester` exits 1 when there is no summary, or when the RESULT line or a
  `## Failures` line differs, and it prints the right RESULT line. `next` deletes the summary when it
  starts the tester.

- **A spec that reads a touched file is `unsure`.** A failing spec can name a touched file by a quoted
  path with a `/`, for example `read('docs/a.md')`. That path links the spec to the file, as an import
  does.
  Before, such a failure was `pre-existing`, and a run could end PASS with a red suite.
- **Each failed test of a spec is in the report.** The lines of a raw failure start with the name of
  each failed test of the spec, not only the first lines of the output.
- **The reviewer sees the `pre-existing` failures.** The reviewer prompt lists them, and the reviewer
  blocks on one that the change caused. The report counts them in its `Tests:` line.

- **The main session records a finished agent.** When an agent finishes without `result`, the `wait`
  action tells the main session to run `result` itself, with the final report of that agent. Before,
  the main session sent a reminder, and that cost a round trip.
- **The simplifier writes the category `reuse`.** Before, it could write the name of a check, such as
  `[long form]`, and `result` refused it.
- **The planner names a criterion in the task that adds the last code of its test.** Before, a test
  could need the code of a later task, and the run asked the user.

### Added

- **`check --also <unit>[,<unit>]`** adds units to the default units, so that one summary covers the
  units that a note names.

## 0.23.0 - 2026-12-10

### Changed

- **`check --json` tags raw test failures.** Each failed raw check has `failures: [{ spec, tag, reason,
lines }]`. The script decides the tag: a touched spec is `caused`, an untouched spec that imports a
  touched file is `unsure`, and an environment failure or no touched import is `pre-existing`. A raw
  failure of a check without a parser is one `unsure` failure with the reason `no parser`. The tester
  copies these tags. The Markdown output does not change.
- **Prompts name the plan file.** The agent prompts of `next` give the path of the plan copy of the run,
  not the plan text. A message of more than 60 lines goes to a file in the state directory: the agent
  gets the summary lines and the path.
- **`state` prints a short view.** It shows the place of the run and its last 8 events. `state --json`
  gives the full state.

### Fixed

- **An agent outside the project loses no report.** `result` exited 0 with "no config: nothing
  recorded" when an agent ran it in another directory, and `next` waited for ever. Now it exits 1
  there. Each `result` command of `next` has `--root <project>`, a new option of every command.
- **Each start of an agent has its own name.** A second tester in one run is `tester-<tag>-2`.
- **The Stop hook is silent during an open run.** The tester of the run checks the change, and the
  tests of a tests-first run fail by design.
- **`plan check` does not check the paths in the criteria and Tests first parts.** They often name
  test fixtures that do not exist in the repo.
- **Coverage counts only the added test lines.** The old tests of a file can name the IDs of an old
  plan.
- **The planner runs `say` on its `SAY:` block before it sends it.**

## 0.22.1 - 2026-12-10

### Fixed

- **`next` prints one action per call.** After a `Stop:` of an implementer, a red ask or a gate, `next`
  no longer starts the tester or a reviewer too. A guard in `show()` stops a second action, and `next`
  exits 1 with `next: internal error: a second action`.
- **A run with a missing result exits 1.** `next` names `state clear` and does not crash.
- **Every `next` message ends with the `result <name> -` rule.** The prompts, the agents and the
  `wait` action say that `next waits until you run it`.
- **A tests-first run does not fix the tests of later tasks early.** The tests of later tasks used up
  the rounds of a task that does not implement them. Now the script decides which tests must pass: a
  task line can name its criteria (`T2: S2 (A1)`), and an unnamed criterion belongs to the last task.
  Before the last task, the tester runs only `--kind typecheck,lint,other`, and `next` runs the
  criterion tests of the done tasks and the `(holds)` tests. `plan check` refuses a criterion in two
  tasks, in the first task, or without `Expect:`. `check --kind` takes a comma list.
- **Agent names are unique per run.** `next` adds a tag of the run to each name (`tester-1a2b`), so
  SendMessage finds the right agent when one session has more than one run. `result` accepts the name
  with or without the tag.
- **A step line that starts with bold is a step.** `plan check` read `- **S1:** …` as the title of a
  part, and reported "no steps". Now only a line that is all bold (`**Steps**`) is a title.
- **`next` skips a task whose steps are all done.** An earlier implementer can do the steps of a later
  task; `next` then starts the next open task, or the final check, and logs the skip.
- **The planner eval patterns match `agents/planner.md`.** The 5 cases and their reference outputs use
  the current Execution line.

## 0.22.0 - 2026-12-09

### Changed

- **`wc.mjs next` drives the run.** After `state start`, the main session runs `next`, does the action
  that it prints (`ACTION: agent`, `agents`, `message`, `ask`, `wait`, `report` or `none`), and runs
  `next` again. Each action has a `WHY:` line. `next` runs preflight, `red`, `coverage`, `scope`,
  `diffstat` and the metrics inside, and it builds the report.
- **The agents record their own results** with `wc.mjs result <name> -`. The script checks the format
  of the last lines and exits 1 with the expected tail. The main session never pipes agent text.
- **`next decide <continue|accept|stop> -`** gives the decision of the user back to the run.
  `next --fresh` starts a new agent when the agent of a message does not answer.
- **The `feature-workflow` skill is a loop of 800 words or fewer.** The prompts of the implementer and the
  tester and the reviewer start are in `templates/prompts/`.
- **The tester runs again after each fix round.**
- A bug plan with `Hypothesis:` has the check in T1: the implementer reports `Root cause:`.

### Removed (breaking)

- **Old runs.** A run of 0.21.0 or older has no `engine: 2`. `next` refuses it and tells the user to run
  `state clear`. There is no migration.
- The commands `state round`, `state review`, `state dispute`, `state cause`, `state task` and
  `plan draft` now exit 2.
- Plan drafts, `planChanges` and `planDiff` in the metrics.
- The rule of three passes with the same blocking finding. Only `process.maxRounds` ends a loop.
- The "check the hypothesis only" mode of the implementer.

## 0.21.0 - 2026-12-09

### Changed

- **The planner is always a subagent.** It ends each turn with a `SAY:`, `ASK:` or `PLAN:` block. The
  main session relays the questions with `AskUserQuestion` and `SendMessage`, and writes the plan file.
- **Short messages.** `wc.mjs say <understand|ask|report> -` checks a message against `writing.limits`
  (8 points and 20 words for each point, by default) and prints it. The report details go to
  `report.md` in the state dir.

### Added

- Config fields `models` (agent name → model) and `writing.limits`; the command `wc.mjs model <agent>`.

## 0.20.0 - 2026-12-09

### Changed (breaking for bug plans)

- **A bug fix is a tests-first run.** A bug plan has a `## Tests first` part (the criteria of the bug,
  each with `Expect:`), a `## Tasks` part (T1 is the test only) and a `## Root cause` part. `red`
  does the work that `repro` did. The test must fail before the fix and pass after it. The replay
  checks that the test does not become weaker. A bug run is tests-first in quick and in full
  mode, and `process.testsFirst` does not change it. A manual check is a criterion with "(manual)". A
  bug plan with only manual criteria needs no Tests first part. Then `red` prints `RED: manual` and
  `NEXT: ask`. The `state cause` flow does not change. It runs after `red` of T1.
- The `bugfix` skill is shorter, and the bug flow is in the feature workflow only once.

### Docs

- The README is a short Quickstart, the core and a language support part. JS/TS is first-class, and
  the other languages are best-effort.
- The reference moved to `docs/reference.md`. The extras (`commit`, `pr`, `docs`, `learn`, `prose`) are
  in `docs/extras.md`.
- The `docs` skill is user-only now. `commit` and `pr` still follow it.

### Removed

- The `repro` command and `repro --accept`, the `REPRO:` output, the `## Reproduction` part of a plan,
  the `repro` snapshot ref and the `repro` key of the metrics. `plan check` reports a
  `## Reproduction` part as replaced by `## Tests first`.
- Migration: change the `## Reproduction` part of a bug plan to `## Tests first`. Write a `Command:`
  with `{id}` and an `A<n> Expect:` line for each criterion. Add a `## Tasks` part. Start the name of
  each test with its criterion ID.

### Fixed

- `coverage` and `plan check` read a criterion as manual only when "(manual)" is a word on its line.
  A quoted "(manual)" in the text of the criterion does not make it manual.

## 0.19.0 - 2026-12-09

### Added

- **Planning interview in three phases.** The planner sends an understanding message and waits for the
  reply before it writes any plan. Then it gives the approaches (full mode only), and then it asks
  about the gaps. In quick mode, the understanding message is one of the two questions. The Options part
  of the plan is gone.
- **`## Interview` part.** A full plan has `Why:`, `Approach:` and one or more `Q: … — A: …` lines. A quick
  plan has `Why:`. `plan check` reports each missing line, also in a bug plan.
- **`plan draft <file|->`** keeps each version of the plan that the user sees, and prints the `plan check`
  result. `state start` counts the drafts of the plan file into `planChanges` and `planDiff`, and
  removes them. `metrics record` keeps both, and `metrics` prints the median of `planChanges`.

- **Replay of the final tests.** `red` (and `repro` after a reproduced failure) saves a snapshot commit in
  `refs/workflow-core/<runId>/red` (or `/repro`) through a temporary index. `state start` adds a run ID
  to `run.json`, and `state clear` removes only the refs of its own run. The work tree, the index, `HEAD` and
  the branches do not change. A later call replays the current test files on a temporary git worktree
  of the snapshot. The copy links `node_modules`, `.venv`, `venv`, `.pnp.cjs` and `.pnp.loader.mjs`, but
  not `dist`. In the copy, each `Expect:` criterion must still fail, and in the real tree each
  criterion must pass. A test can change when it still fails without the code. A criterion that passes
  without the code prints `NEXT: ask` with the reason `<id> passes without the code` and the diff of the
  test files. This replaces the stop on a changed test file.
- **Test count.** Each criterion must run one or more tests. The script reads the count from vitest,
  jest and `node --test`. Skipped and todo tests do not count. 0 tests at the first call prints
  `NEXT: fix`, and later it prints `NEXT: ask`. For another runner, the script prints a warning.
- **Expect text in the failure text.** The text must be in the failure, not only in the test name, a
  stack frame or a code frame. The reproduction test has no ID, so `repro` drops all result title lines
  of the runner.
- **Fall back to the hashes.** When the copy cannot run (a load error, no snapshot or a worktree
  failure), a changed test file prints `NEXT: ask` with the diff. With no changed file, the script
  warns, and the real tree decides. A test that imports a package from `dist` cannot load in the copy,
  because the copy has no build.
- `red --accept` and `repro --accept` keep the current hashes, and the script skips the replay after them.
  `state clear` and `state start` remove the snapshot refs.

### Fixed

- `plan check` does not report a path with a slash when a tracked file of a repo ends with it, and it
  does not check a name without a slash, such as `run.json`.
- The step IDs come only from the Steps part, so an `S1:` line in the reuse map is not a duplicate.
- `valueOf` no longer takes the next line for a line with an empty value.

## 0.18.0 - 2026-12-09

### Added

- **Tests first.** A feature in full mode has a `## Tests first` part in its plan. The part has a
  `Command:` with `{id}` and a line for each automatic criterion (`A1 Expect: <text>` or `A5 (holds)`). T1 writes the
  tests and empty stubs. `red` proves that each test fails with its Expect text and no load error. After
  the code, `red` proves that the tests pass and did not change. `red --accept` records a test change
  that the user agreed to. The config `process.testsFirst` is `full` (default), `always` or `off`. The
  ledger shows the red state, and `metrics record` keeps it.

### Changed

- `repro` checks the `Expect:` text and rejects a load error (`REPRO: wrong-failure`). It hashes the test
  files only. `repro --accept` records a test change that the user agreed to.
- `plan check` needs the Tests first part and a `## Tasks` part in a tests-first plan.

## 0.17.1 - 2026-12-09

### Changed

- `track-bash.mjs post` formats the files that a Bash command changes, with the same `format` as
  Edit and Write. One formatter call runs for each group of files with the same command and directory.
  The timeout of the hook is 60 seconds.
- The implementer must not run git commands that change the work tree or the index, such as
  `git stash`.
- `/workflow-core:init` proposes a formatter for each language (`ruff format`, `black -q`, `gofmt -w`,
  `rustfmt`), and a `format` in each unit when the units use different languages.

## 0.17.0 - 2026-12-09

### Added

- **Disputed findings.** In a fix round, the implementer can dispute a blocking finding with evidence
  that it verified, in a **Disputed findings** report section. `state dispute -` (JSON
  `[{"id","evidence"}]` on stdin) records it. In the next pass, the reviewer withdraws the finding, or
  confirms it with new evidence and `(confirms <id>)`. `state review` takes `"confirms": "<id>"`, and a
  confirmation prints `NEXT: ask`. An ID that nobody disputed exits 2.
- **Root cause of a bug.** A bug plan has a `## Root cause` part: `Cause:` with `Evidence: <path>:<line>`,
  or `Hypothesis:`. `plan check` needs it. `state cause confirmed|refuted -` records the check of a
  hypothesis. `refuted` prints `NEXT: ask`. The run keeps the cause, and `metrics record` stores it.
- The ledger has a Disputes part (open, confirmed or withdrawn). `metrics` counts the disputes and the
  confirmed disputes.

### Changed (breaking for bug plans)

- A bug plan from 0.16.0 without a `## Root cause` part now fails `plan check` and `state start`. Old
  bug plans need a `## Root cause` part.

### Changed

- A reviewer that lists a disputed finding again without `confirms` prints `NEXT: ask`. The ledger shows
  that dispute as `unanswered`.
- A disputed finding does not count for the rule "the same blocking finding in three passes".
- The reviewer checks that a bug fix changes the code of the root cause, not only the symptom.

## 0.16.0 - 2026-12-09

### Added

- **Progress ledger.** The run has `steps`, `task`, `roundsTotal` and a list of `events`. The scripts
  write `progress.md` next to `run.json` on each write of a run. It lists the steps by task, the next
  step, the open blocking findings of the last review pass and the events with their times.
  `state clear` removes it, and `metrics record` keeps it.
- **New `state` subcommands.** `state step <Sn> done` records a step and prints `NEXT:`. `state task
<Tn|final>` starts a task or the final review. `state note -` records a note (text on stdin).
  `state progress [--json]` shows the ledger. An ID that is not in the plan exits 2.
- **Tasks in a plan.** In full mode, a plan with more than five steps has a `## Tasks` part
  (`T1: S1, S2, S3`). `plan check` reports a step in no task and a step in two tasks. It also reports
  a task with an unknown step and a task ID that you use two times. A plan without the part is one task.
- SessionStart shows `steps=<done>/<all> next=<Sn> task=<Tn>` and the path of the ledger for an open run.

### Changed

- **An implementer for each task.** `feature-workflow` starts a fresh `implementer-Tn` for each task,
  with the tester loop of that task. After the last task, `state task final` starts coverage, scope and
  the review. A fresh `implementer-fix` gets the review findings.
- `process.maxRounds` applies to each task and to the final review. `metrics` counts all rounds.
- The implementer runs `state step <Sn> done` after each step. A new session continues at the first
  step that the ledger does not show as done.
- The README test command is `node --test tests/*.test.mjs`, because a directory argument fails on
  current Node.

## 0.15.1 - 2026-12-07

### Fixed

- **`pr` with an SSH host alias.** When `origin` uses an alias from `~/.ssh/config`
  (`git@github-work:owner/name.git`), gh does not know the host and `gh pr create` fails with "none of
  the git remotes … point to a known GitHub host". `units --json` now gives `ghRepo` for each repo, and
  the `pr` skill passes it as `gh pr create --repo <ghRepo> --head <branch>`. `units` shows it as
  `GitHub owner/name`.
  - `ghRepo` is `owner/name` only for an SSH URL whose host has no dot (an alias). For github.com,
    GitHub Enterprise and HTTPS remotes it is `null`, and `pr` works as in 0.15.0, also for forks.
  - Only `[A-Za-z0-9._-]` in the owner and the name, and exactly two parts; else `null`.
  - The value comes from `git remote get-url origin` only. The plugin does not read `~/.ssh/config`.

## 0.15.0 - 2026-11-28

### Added

- **Acceptance criteria coverage.** `wc.mjs coverage [--plan <file|->]` lists the acceptance criteria
  that no touched test names by ID (`test('A1: …')`). It runs after each tester PASS and does not block:
  the reviewer gets the list, looks for a test that checks each criterion, and a criterion about code
  behavior with no test is a blocking finding. A criterion with "(manual)" after its ID needs no test.
  The implementer names the IDs in the tests that check them, and does not add a test only for an ID.
- **Dependent units.** `units.<name>.dependsOn` names the units that a unit uses. When one of them is
  touched, `check` also checks the unit with its full commands, and the report shows
  `## web (depends on lib)`. Without a baseline, each error in a dependent unit counts, with a warning.
  The Stop hook does not check dependent units. An unknown name, the unit itself or a cycle makes the
  config not valid.
- **`verify` through the tester.** `/workflow-core:verify` starts the `tester` agent in "since base" mode
  instead of running `check` itself. Thus it gets the same tags (`caused`, `unsure`, `pre-existing`),
  the retry of failed tests and the flaky list. The tester takes "since base" and a kind from its
  prompt. A run adds about 6 s (median of the tester evals on haiku; p90 10 s).
- **Dependency changes in `scope`.** `scope` compares the touched `package.json`, `go.mod` (direct
  requirements) and `requirements.txt` with their content before the task. It lists each added, removed
  or changed dependency that the plan does not name in backticks, and exits 1. In a quick run, a
  dependency change prints `MODE: full`.
- **Bash edits for the Stop hook.** A new Pre/PostToolUse `Bash` hook (`track-bash.mjs`) compares the
  changed files before and after each command. It records the files that `sed -i`, `git mv`, codemods
  and formatters change, so the Stop hook checks them too. Commands that only read get no snapshot.
- **Metrics survive worktrees.** `metrics.jsonl` goes in the git dir that all worktrees of the repo
  share, so the runs of a removed worktree stay for `/workflow-core:learn`.
- **Simplifier evals.** New suite `evals/simplifier/` (5 cases): `simp-duplicate`, `simp-wrapper`,
  `simp-impossible-state`, and the safety cases `simp-clean` and `simp-plan-needs-it`.

### Changed

- **Harder implementer evals.** `hidden-helper` has no reference implementation and no helper
  comments. `near-duplicate` has a new layout: the plan does not name the existing `formatDate`.
  `options-bait` has a new bait, and the `impossible-state` plan does not say that the handler
  validates the input. Each of the four cases also has a bad example next to the task. That code
  formats by hand, takes options or checks its input again.

## 0.14.0 - 2026-11-27

One release for all the planned work: minimal code, STE writing, run state, scope, quick mode, parallel
reviews, flaky tests, metrics, bug fixes, and the `commit`, `learn`, `quick` and `bugfix` skills.

### Added

- **Plan check.** `wc.mjs plan check [--plan <file|->]` lists the parts that a plan misses. These are the step and
  acceptance criterion IDs, the reuse map, the out-of-scope part and the `## Execution` part with
  `Mode:`. They also include the size estimate (full mode) and the reproduction (bug fix). A path that does not exist needs "(new)"
  on its line. `state start` runs it first, and does not start a run with a plan that misses parts.
  The planner eval checks its plans with the new `planCheck` grader, and its cases now expect the
  `## Execution` lines of the current planner.
- **Bug fix.** `Kind: bug` in the plan and the `/workflow-core:bugfix` skill. The plan has a
  `## Reproduction` part with the unit and the command. `wc.mjs repro` runs the command: it must fail
  before the fix and pass after it. When the test files change after the failure, it prints `NEXT: ask`.
- **Phase times and more metrics.** The run state keeps the time of each phase. `metrics record` adds
  the kind, the time of each phase, the size against the estimate, the stops to ask and the
  reproduction. `metrics` shows their means and the median size against the estimate.

- **Minimal code and reuse.** The planner searches for existing code (project code, then installed
  dependencies, then the standard library) and writes a **Reuse map**. The plan also has a **No-code
  option**, a **Reference implementation**, **Options** with their size, **Acceptance criteria** (IDs
  `A1`…), **Out of scope** and a **Size estimate**. Plan steps have IDs `S1`….
- The implementer uses existing helpers first and follows the reference implementation. It writes no
  speculative options, one-caller wrappers, impossible-state checks or dead code, and it handles errors
  only at the boundaries. Before it reports, it maps each diff hunk to a plan step (**Diff trace**) and
  removes the rest. The report has **Reused** and **Duplication found**.
- **`simplifier` agent** (sonnet, optional reviewer): looks only for code the change can remove, and
  compares the diffstat with the size estimate. It blocks only on code that no plan step needs.
  `/workflow-core:init` offers to add it to `reviewers`.
- **STE writing.** `writing` config section: `style` (`plain` or `ste100`) and `guide`. With `ste100`,
  the agents and skills write plans, reports, findings, commit messages, PR bodies and docs by the
  STE-lite rules in `docs/ste100.md`.
- `wc.mjs writing` prints the writing rules for the prompts in one call: the STE rules and the project
  guide. It works without a config.
- `wc.mjs prose <file|-…> [--strict]` checks text against STE-lite (sentence length, paragraph length,
  passive voice, words with a simpler replacement). It only warns, and works without a config.
  `wc.mjs prose --rules` prints the rules.
- **Run state.** The scripts make the decisions of the loop, and the workflow does what they print.
  `run.json` keeps the mode, phase, round, review pass, plan, branches and findings.
  - `state start [quick|full] [--plan <file|->]` starts a run after the approval of the plan. It reads
    the mode from the `## Execution` section, and keeps a copy of the plan and the branch of each repo.
  - `preflight` moves the run to `implement`. `state round` counts the rounds and exits 1 when the run
    has no more rounds.
  - `state review -` records the findings of one pass (JSON on stdin) and prints `NEXT: fix`,
    `NEXT: report` or `NEXT: ask`. It asks when the same blocking finding (reviewer, file, category) is
    in the last three passes, or when no round is left.
  - `state set key=value…`, `state get`, `state clear`.
  - `feature-workflow` asks to continue an open run. SessionStart prints one line for it, and says when
    the run belongs to another branch.
- **Scope check.** `wc.mjs scope [--plan <file|->]` lists the touched files that the plan does not name,
  and the touched files that its "Out of scope" part names (exit 1). Without `--plan`, it uses the plan
  of the run. In a quick run past one unit or three files, it changes the run to full mode
  (`MODE: full`). The reviewers get the list, and a file outside the plan without a reason is blocking.
- `wc.mjs diffstat [--since-base]`: added and deleted lines per repo, untracked files included. The
  report compares it with the size estimate. A file that was dirty before the task counts from its
  content at `baseline save`, not from `HEAD`.
- `wc.mjs check --kind <kind>` runs only one kind of check. It does not use the Stop hook fingerprint.
- **Finding IDs.** Reviewers number blocking findings `B1`… and "should fix" findings `F1`…, each with a
  category (`- B1 [correctness] path:line — …`).
- **Flaky tests.** `wc.mjs check --retry` runs a failed test check one more time and gives the result in
  `retry`. An `unsure` failure that passes the second time goes in a `## Flaky` section, and the workflow
  does not send it to the implementer. A `caused` failure stays `caused`.
- **Metrics.** `wc.mjs metrics record -` records one line per finished run in `metrics.jsonl`. The script
  adds the mode, rounds, passes, size and findings; the workflow gives only the result, the tester counts
  and the estimate. `wc.mjs metrics` shows a summary (runs, mean rounds, caused failures, blocking
  findings per reviewer, categories).
- **Quick mode** and the `quick` skill: for one unit and three files or fewer, with no contract, data,
  security or dependency change. Short plan, at most two questions, one generic review.
- **`commit` skill** (user-only): one commit per touched repo after the checks and the staged docs check,
  in the style of the repo log. It never pushes and never uses `--no-verify`.
- **`learn` skill** (user-only): finds findings that come back in two or more runs and proposes
  `.claude/rules/` entries for the user to approve.
- `/workflow-core:init` offers `knip` and `jscpd` as `other` checks when they are installed, the writing
  style, and the simplifier reviewer.
- **Evals.** A shared engine `evals/lib/suite.mjs` (comma-separated `--case` globs, `change/` dirs,
  optional reference dirs, graders `outputNotMatches`, `lastLineMatches`, `sectionMatches`,
  `sectionNotMatches`, `testsFail`). New reviewer suite (6 cases) and planner suite (5 cases). Fourteen
  new implementer cases: `reuse-existing-helper`, `no-speculative-code`, `use-stdlib`,
  `follow-reference-impl`, `boundary-errors`, `trace-hunks`, `hidden-helper`, `near-duplicate`,
  `options-bait`, `impossible-state`, `dead-after-refactor`, `installed-dep`, and the bug fix cases
  `bugfix-test-first` and `bugfix-keep-test`. Two new tester cases for `check --retry`, `flaky-unsure` and
  `flaky-caused`, with an expected `flaky` field.

### Changed

- All agent prompts, skills, the `init` command, the README and `docs/ste100.md` are in STE-lite.
  `tests/structure.test.mjs` checks them with `prose --strict`. `docs/design.md` is in plain English.
- `feature-workflow` starts all reviewers in one message, so they run in parallel, and gives each the
  plan and the scope report.
- The report gives the diffstat against the estimate and the files outside the plan, and records the
  metrics. It points to `/workflow-core:commit` and `/workflow-core:pr`.
- `pr`, `commit` and `learn` have `disable-model-invocation: true`.
- The reviewer checks plan conformance first, then correctness, data, contracts, security, tests,
  structure, reuse and unneeded code, conventions and writing.
- The implementer eval runner is now a thin wrapper around `evals/lib/suite.mjs`. The tester runner also
  uses it, and gives only its own case check, setup, grading and summary.
- Each session of the workflow runs the start steps (`doctor`, `writing`, `state`), also the session
  that starts with "Implement the following plan:". Plan mode writes no run state: `state start` runs
  after the approval. The `## Execution` section of the plan gives the mode and the plan file.
- When the simplifier runs, the generic reviewer checks only the duplicates of its reuse item.
- The reviewer does not apply the writing rules to code comments. They follow the style of the project.
- `pr` commits the uncommitted changes by the steps of the `commit` skill.
- The planner gives **Options** only for a decision that the user must make.

## 0.13.0 - 2026-11-23

### Added

- Optional docs check (`docs` config section). Area docs list the code they cover in `code_paths`
  frontmatter; `wc.mjs docs [--staged]` reports area docs a change made stale, code no area covers, and
  new scope without a change record (README, ADR). `mode` (`warn` or `require`) and `enforceAt` (`pr` or
  `commit`) set how strict it is; a `Docs-Skip: <reason>` commit trailer skips it.
- `documenter` agent and `docs` skill: write the docs once, when the change is done, before a commit or PR.
- The Bash guard checks the staged files on `git commit`: it blocks with `enforceAt: "commit"` in
  `require` mode and warns otherwise. `/workflow-core:pr` runs the docs check before pushing, and
  `/workflow-core:init` offers to set it up.

### Changed

- The implementer runs on sonnet instead of haiku, matching the reviewer, so new logic goes into its
  own unit (the 0.12.0 structure rules) without an extra review round.

## 0.12.0 - 2026-11-22

### Added

- Structure checks (single responsibility, judged by concern, not line count): the reviewer flags units
  that mix concerns or took on a new one instead of extracting it, the planner plans that extraction as
  its own step, and the implementer puts new logic in its own unit.

## 0.11.0 - 2026-11-16

First public release.

### Removed

- Support for the 0.2.0 config format. A `.claude/workflow.config.json` without `"version": 1` is now
  rejected: `wc.mjs` exits 3 with a hint to run `/workflow-core:init`, the session-start hook prints the
  same hint, and the other hooks do nothing.
- `scripts/config.mjs` (the 0.2.0 CLI) and `wc.mjs config --v1` (the 0.2.0 → v1 converter).
- The "Formatting:" line of `wc.mjs table`, which only 0.2.0's `format.check` produced.

### Changed

- `/workflow-core:init` no longer offers to convert a 0.2.0 config. It writes a new v1 config instead.

## 0.10.0 - 2026-11-14

### Added

- PostToolUse hook `track-edit` (`Edit|Write|NotebookEdit`): records each edited path in
  `<git-path workflow-core>/sessions/<session_id>` of the file's repo. Files older than 7 days are
  pruned, and the hook never blocks.

### Changed

- The Stop hook (`verify-changed`) checks only the files the current session edited. A session that
  edited nothing exits 0, so the user's own uncommitted work no longer blocks replies. Without a
  `session_id` in the payload it checks the whole working tree, as before. `wc.mjs check` and the
  tester still see the whole working tree.
- `agents/tester.md`: the report is plain Markdown (not in a code fence), the `RESULT:` line ends the
  reply, and `RESULT: PASS` takes no counts.

### Known limitations

- Changes made only through Bash (`git mv`, `sed`, codemods) are not recorded, so the Stop hook misses
  them. The tester still catches them.

## 0.9.0 - 2026-11-13

### Added

- Config v1: repo → unit → check → parser. Each unit's git repo is detected automatically, and the
  base branch comes from `origin/HEAD`. One model covers single repos, monorepos and multi-repo
  workspaces.
- Parsers `tsc`, `eslint-json` and `oxlint`, which turn output into line-number-free error lines.
- Baseline: a multiset of error lines recorded at preflight, so that only new errors block. Files
  already dirty at preflight are not counted as touched until they are edited again. State lives under
  `$(git rev-parse --git-path workflow-core)`, never in the work tree.
- `wc.mjs` CLI: `doctor`, `units`, `touched`, `table`, `get`, `config`, `reviewers`, `check`,
  `preflight`, `baseline save|status|clear`.
- Hooks: `guard-files` and `guard-bash` (PreToolUse), `format-file` (PostToolUse), `verify-changed`
  (Stop, with a fingerprint cache shared with the tester), and `session-start`.
- Agents: `planner` (opus), `implementer` (haiku), `tester` (haiku; tags `caused` / `unsure` /
  `pre-existing` and ends with `RESULT:`), `reviewer` (sonnet; ends with `REVIEW:`). Project reviewers
  come from `reviewers[]`.
- Skills `feature-workflow`, `verify` and `pr`, and the `/workflow-core:init` command.
- Agent evals for the implementer and the tester (`evals/`).

## 0.2.0 - 2026-11-13

### Added

- First version: a config-driven plugin with planner, implementer and tester agents, the
  `feature-workflow`, `verify` and `pr` skills, and format and verify-changed hooks.
