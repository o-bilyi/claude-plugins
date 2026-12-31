# workflow-core

A plan → preflight → implement → test → review → PR workflow for Claude Code. A config file drives it.
It works for single repos, monorepos and multi-repo workspaces. The plugin gives the agents, skills,
commands and hooks. Each project gives its facts in `.claude/workflow.config.json`.

## Quickstart

1. Install the plugin. The marketplace is in the GitHub repo `o-bilyi/claude-plugins`:

   ```
   /plugin marketplace add o-bilyi/claude-plugins
   /plugin install workflow-core@obilyi-plugins
   ```

2. Run `/workflow-core:init` one time in the project. It writes `.claude/workflow.config.json`. Commit it.
3. Describe a task, or run `/workflow-core:feature-workflow`.
4. Answer the questions of the planner, and approve the plan.
5. Read the report when the workflow ends.
6. To continue an open run in a new session, start `feature-workflow` again. It finds the run in
   `state`, and asks you to continue it or start again. To continue, it reads the progress ledger
   (`state progress`), and starts a fresh implementer at the first step that is open.

To declare the plugin in a project, add `extraKnownMarketplaces` and `enabledPlugins` to the committed
`.claude/settings.json` of the project. The root [README](../../README.md#install) has the snippet.

## What the core provides

- **Plan mode:** a `PreToolUse` hook on `ExitPlanMode` runs the plan check. The hook denies a plan that misses parts one time, with the problems and the template `templates/plan.md`. A `UserPromptSubmit` hook names the workflow skill and the plan template one time for each session in plan mode.
- **Sandbox:** with `"checks": { "sandbox": false }` in the config, the main session runs each `next` outside the sandbox, and no run asks about it.
- **Agents:** `planner` (opus, read-only), `implementer` (sonnet), `reviewer`
  (sonnet), `documenter` (sonnet) and `curator` (sonnet, read-only). `next` runs the checks itself, and a script finds duplicate bodies and unused exports for the reviewer.
- **Close stages:** `next` writes the spec of a PASS run with red to `docs/specs/<unit>.md`. The spec file of a unit lists the behaviors that the tests of past runs prove, one entry for each criterion.
  It also asks you to approve lessons from the run signals. Lessons go to
  `.claude/workflow-lessons.md` or `.claude/rules/`. The planner, the implementer and the reviewers read them.
  A lesson can be for some roles only. A lesson over the cap waits in `.claude/workflow-lessons-waiting.md`
  until you decide in `/workflow-core:learn`.
- **Skills:**
  - `feature-workflow`: the full loop, with a quick mode for small changes.
  - `quick`: the quick mode, as a command.
  - `bugfix`: the bug fix mode. A test shows the bug first, and the script checks it before and after
    the fix.
  - `verify`: the checks for the touched units.
- **Command:** `/workflow-core:init` examines the project and writes a v1 config.
- **Hooks:**
  - Guards for protected files and commands (PreToolUse).
  - Formatting (PostToolUse).
  - Formatting also after a Bash command that changes files.
  - The report, the tokens and the duration of each workflow agent (PreToolUse `SubagentHandback`, SubagentStop). In auto mode the hand-back is a short summary with the path of the full report.
  - The repo status (SessionStart).
- **CLI:** `scripts/wc.mjs`. The hooks, skills and agents use it. See [CLI](docs/reference.md#cli).

## Usage

### Commands

Type these commands in a Claude Code session. A text after the command goes to the skill as its
arguments.

| Command                           | When to use it                                                     | What it does                                                                                                                                                                                                                                      |
| --------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/workflow-core:init`             | One time per project, before the first task.                       | Examines the project: its shape (one app, monorepo or workspace), the checks of each unit, the formatter and the PR title style. Asks about guards, the writing style and the docs, and writes `.claude/workflow.config.json`.                    |
| `/workflow-core:feature-workflow` | A feature, a refactor or a fix of more than a few files.           | The full loop: interview and plan, your approval, preflight, tests first (`red`), implementer, the checks, `coverage`, `scope`, reviewers in parallel, fix rounds, report. Plan mode and "Implement the following plan:" also start it.           |
| `/workflow-core:quick <task>`     | A small change: one unit, three files or fewer, no new dependency. | The same loop with a short plan, at most two questions and only the generic reviewer. `scope` changes the run to full mode when the change becomes larger.                                                                                        |
| `/workflow-core:bugfix <bug>`     | A bug with steps that show it.                                     | The plan gets `Kind: bug`, a `## Tests first` part and a `## Root cause` part. The implementer writes the test that shows the bug first. `red` checks that it fails before the fix and passes after it, and that the test does not become weaker. |
| `/workflow-core:verify [unit…]`   | Before you call the work done, or before a PR.                     | Runs the checks on the units that the branch touches (or on the units that you name). It shows one line per check and tags each failure `caused`, `unsure` or `pre-existing`. An error from before the change does not fail a check.              |

You can also ask in plain words: "fix this bug", "make a quick change", "verify". The model then starts
`bugfix`, `quick`, `verify` or `feature-workflow` itself. The extras `commit`, `pr`, `docs` and `learn` are for the user
only. See [docs/extras.md](docs/extras.md).

### A typical task

1. Run `/workflow-core:init` once, and commit the config.
2. Describe the task, or start plan mode. The planner subagent does an interview in three phases, and
   writes no plan before the first phase ends. The main session relays its questions to you:
   1. Understanding: the planner sends its understanding of the task, and asks why you need it and how
      you will know that it works. You reply.
   2. Approaches (full mode only): two or three approaches with their costs, and the recommended one.
      You select one or correct it.
   3. Gaps: questions about the points that the code and your replies do not answer.

   The plan records the interview in its `## Interview` part. Approve the plan.

3. The workflow implements, tests and reviews the change. The main session runs `wc.mjs next` again and
   again. The script prints one action each time: start an agent, send a message, ask you or show
   the report. The hooks record the result of each agent. A plan for more than one unit has
   items (`## Items`). Each item gets a fresh implementer, a check run and a review, and the run waits for
   your "continue" after each item. In a tests-first run, the implementer first writes the tests and the empty stubs, and `red` proves that the
   tests fail. Later `red` runs replay the tests against the code of the first run. They must still fail
   there, when a test file changed. Then `red` runs them on the real code, where they must pass. For jest and vitest,
   `red` is one batched run. `next` skips the checks when the diff did not change after a pass. The workflow stops and
   asks you in these cases:
   - the run has no more rounds;
   - an implementer reports a wrong finding of a reviewer;
   - a check shows that the hypothesis of a bug plan is wrong (refuted);
   - an implementer says that the correct fix changes the plan;
   - a test passes without the code, or no test runs for a criterion, after `red`;
   - an expectation or an older test changed after `red`;
   - the replay cannot run and a test file changed;
   - the test run fails in the environment (`RED: environment`);
   - an implementer says that an expectation or an older test is wrong;
   - a `(holds)` test still fails after one free try.

   You answer with `next decide <continue|accept|stop>` (at a `(holds)` or plan question also `keep`), and the main session sends your words.

4. Read the report. It has the changed files, the size against the estimate, the `RESULT:`, `COVERAGE:`
   and `REVIEW:` lines, and the open questions.
5. Run `/workflow-core:commit`, then `/workflow-core:pr`. See [the extras](docs/extras.md).

Outside the workflow, the hooks still work: the guards and the format after an edit or a Bash command.
The plugin adds no checks. Run `/workflow-core:verify` to check by hand.

## Language support

JS/TS is first-class. The other languages are best-effort: the plugin works, but some parts are weaker.

- **Error parsers:** `tsc`, `eslint-json` and `oxlint`. Other tools use the exit code, so the plugin does not tell the errors from before the change from the new ones.
- **Test count of `red`:** it reads the count from vitest, jest and `node --test`. For another runner, it prints a warning, and it does not see a deleted or renamed test.
- **Replay copy:** it links `node_modules`, `.venv` and `venv`. It copies the saved builds of the linked workspace packages. It does not link other build caches, so the copy can be slow.
- **`scope` dependency files:** only `package.json`, `go.mod` and `requirements.txt`.
- **Expect match:** for jest, vitest and `node --test`, the Expect text is a hint: a mismatch is a warning. For another runner, the match is on the whole output, and it must hold.

## More

- [docs/reference.md](docs/reference.md): the config, the hooks, the state, the parsers, the tests and the CLI.
- [docs/extras.md](docs/extras.md): `commit`, `pr`, `docs`, `learn` and `prose`.
- [docs/design.md](docs/design.md): the full design.
- [CHANGELOG.md](CHANGELOG.md): the changes in each version.
