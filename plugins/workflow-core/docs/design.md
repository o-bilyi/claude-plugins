# workflow-core: design

This file tells how the plugin works and why. The reference for users is [reference.md](reference.md).

## 1. Goals and non-goals

**Goal.** One plan → preflight → implement → test → review → report workflow. It works with no change
in three project shapes:

| Shape                | What makes it different                                                                     |
| -------------------- | ------------------------------------------------------------------------------------------- |
| Single repo          | everything at the root; often pre-existing type or lint errors                              |
| Monorepo             | one git repo, several apps sharing packages; a change in a package touches several apps     |
| Multi-repo workspace | the project root is not a git repo; each subdirectory is its own repo with its own branches |

A project changes the plugin only through data and knowledge. The data is
`.claude/workflow.config.json`. The knowledge is `CLAUDE.md`, `.claude/rules/` and the skills and agents
of the project. The plugin contains no names of projects, frameworks or trackers.

**Non-goals.** CI and deploy; projects without git; Windows; changes to the settings of the user.
Also: stack detection for stacks other than Node in `init`, and custom (regex) parsers.

**Design rules.**

1. When a script can make a decision, the script (`wc.mjs`) makes it. Agents do only the work that
   needs judgment: plans, code, `unsure` tags and reviews.
2. Each config field has a real use in one or more of the three shapes. If no shape needs a field, the
   config does not have it.
3. The plugin does not touch a project with no config. Each hook exits 0, and the skills point to
   `/workflow-core:init`.
4. The agents write less code. The best change is no change, then a change that uses existing code,
   then new code. Section 8 gives the rules.

## 2. Three layers

| Layer     | Contents                                                                                        | Lives in                                             |
| --------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| Process   | phases, agent contracts (`RESULT:` / `REVIEW:` lines), round limit, generic prohibitions, hooks | plugin                                               |
| Facts     | units, repos, branches, check commands, parsers, PR format, guards, reviewers, writing style    | `.claude/workflow.config.json`                       |
| Knowledge | code conventions, architecture, domain rules, domain skills and reviewers                       | `CLAUDE.md`, `.claude/rules/`, project skills/agents |

A simple test: if a sentence names a framework, a path or a tracker, it is a fact or knowledge. It is
not process.

## 3. Data model

```
project root (CLAUDE_PROJECT_DIR; may or may not be a git repo)
└── repo   = a git work tree, found from each unit's dir
    └── unit = something checked on its own: an app, a package, or the whole repo
        └── check = one command (typecheck | lint | test | other), optionally with a parser
```

The config must have `"version": 1`. For other files, `wc.mjs` exits 3 and tells the user to run
`/workflow-core:init` again. The reference has the full field reference. This section gives the design
decisions.

- **Unit.** A unit must have a `dir`. The `triggers` are path prefixes from the project root. The
  default is `<dir>/`, and `""` means the whole repo. `notes` is text for the planner,
  for example "also verify web when an API type changes". The planner writes it as an `Also check: web` plan line, and `next` gives it to `check --also`. `dependsOn` names the units that a unit uses.
  A change in one of them makes `check` also check the unit, with full commands. A dependent unit has no touched files, so
  outside a run every error in it counts, with a warning. We chose an explicit list over reading
  imports or `package.json` workspaces: it works the same for every language and the user can see it.
  `"app": {…}` is a short form of one unit with the name `app` at `.`.
- **Repo.** The repo of a unit is `git -C <root>/<dir> rev-parse --show-toplevel`. Each git command runs
  in that repo (`git -C`), never at the project root. `doctor` reports a unit outside a git work tree,
  and all other commands skip it.
- **Branches.** `baseBranch` comes from `repos[r]`, then the top level, then `origin/HEAD`, then `main`.
  `prTarget` comes from `repos[r]`, then the top level, then the base branch.
- **Check.** Commands run from the unit dir through `sh -c`. `run` is the full run. `changed` takes
  `{code}` or `{files}`: the touched files of the unit, relative to the unit and shell-quoted. Tests can
  also have `related` and `fullWhen`.
- **Skipped commands.** The script skips a command when its placeholder is empty. It also skips a
  command when the first token contains `/` and is not executable, and it shows a warning.
- **Format.** `command`, `extensions` (`["*"]` = all) and `runFrom` (`root`, `repo` or `unit`). The most
  specific block wins: the unit, then `repos[r]`, then the top level.
- **PR.** `titleFormat` must contain `{summary}`. `{ticket}` needs a `ticketPattern`, which matches in
  any case. The ticket comes from the arguments, then the branch name, then recent commits. If none of
  them has a ticket, the skill asks the user.
- **Writing.** `writing.style` is `plain` (default) or `ste100`. `writing.guide` is an optional path to
  the writing rules of the project. Section 9 tells how the agents use it.

**Which command runs.** Verify and `next` use the same rule:

| Check                    | In an open run, with a reference                                                | Outside a run                                                                        |
| ------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| typecheck / lint / other | `run`, then compare with the reference counts                                   | `changed` if set, else `run` (errors filtered to touched files when a parser exists) |
| test                     | `run` if any touched file matches `fullWhen`, else `related` if set, else `run` | same                                                                                 |

In an open run, the script always uses `run` for parser checks, so that it compares the same set of files. `changed` can
lint files that `run` does not cover.

`check --kind <kind>[,<kind>]` runs only the checks of the kinds in the list. `check --retry` runs a failed test check one more time. The status stays
`fail`, and `retry` gives the result of the second run. `next` and `verify` use it for the flaky check.

### 3.1 Parsers and error identity

A parser changes the stdout of a check into **error lines**:

```
<tool>: <path relative to the unit dir>: <rule or code>: <message>
```

The lines have no line or column numbers. Thus an edit that moves lines does not make old errors look
new. The parser squeezes the whitespace, and the script counts the lines as a multiset. Thus a second
copy of an existing error is a new error.

The parsers are `tsc`, `eslint-json` (`-f json`, ESLint 8 and 9) and `oxlint` (`-f unix`). Each parser
has fixtures from real tool versions. When a parser cannot read the output, the check uses its exit code
and shows a warning. A check without a parser always uses its exit code.

## 4. `wc.mjs` (script layer)

`wc.mjs` is one Node CLI. It uses only Node built-ins, and each subcommand accepts `--json`. The reference
lists all subcommands. The guards are separate hook scripts that use the same library.

<!-- prose-ignore -->

Exit codes: 0 ok; 1 a check failed (also: `get` found no value, `docs` found old docs in `require` mode, `prose --strict` found writing issues); 2 config not valid, or a usage error; 3 no config, or a config without `version: 1`.

**Touched files.** For each repo, these are the files that are different from `HEAD`: changed, deleted
or untracked. The script keeps them as `"<sha1> <path>"` entries. In an open run, an entry counts only
when `baseline/dirty` does not have the same entry with the same hash. Thus a file that was dirty before
the task stays out until somebody edits it again.

`--since-base` adds `git diff --name-only <prTarget>...HEAD` (`prTarget` falls back to the base branch), for verify and PRs. A unit is touched when a
touched file starts with one of its triggers.

**Scope.** The scope check reads the plan of the run. It takes each backticked
path that ends in `/` or has a lowercase extension. It skips globs, URLs and names such as
`Array.isArray`. The paths of the "Out of scope" part are a second list.

Then it lists the touched files
that the plan does not name, and the touched files that the "Out of scope" part names. In a workspace, a plan path can be relative to the project root or to the repo.

The reviewers get this list. A file outside the plan is not always an error, but the reviewer must find
a reason for it. In a quick run, `scope` also counts the touched units and files. Past one unit or three
files, it changes the run to full mode and prints `MODE: full`.

**Dependency changes.** A plan that names `package.json` to add a script also lets a new dependency in
the same file pass the file check. So `scope` also reads the touched manifests: `package.json` (the
four dependency sections), `go.mod` (the direct `require` lines; `// indirect` lines change with
`go mod tidy`) and `requirements.txt`. It compares each with its content before the task: the
preflight blob when the file was dirty, else HEAD. Each added, removed or changed dependency must have
its name in backticks in the plan. A token such as `date-fns@3`, `requests==2.31` or
`github.com/pkg/errors v0.9.1` names the package. Python names compare without case, and `-`, `_` and
`.` are the same. A dependency change that the plan does not name gets a report, like a file
outside the plan. In a quick run, any dependency change prints `MODE: full`, because quick mode allows
none. The tool finds the manifest by its file name, so it needs no language setting.

**Diffstat.** The diffstat counts the added and deleted lines per repo. It also counts the
lines of untracked files. The report and the reviewer compare it with the size estimate of the plan.

Preflight stores the content of each dirty file in the git object database. Thus the diffstat counts
a file that was dirty before the task from that content, not from `HEAD`.

**Writing.** `writing` prints the writing rules for the prompts in one call. These are the STE rules for
`ste100`, and the project guide when there is one. It works without a config.

**Prose.** `prose <file|-…>` checks text against the STE-lite rules in `docs/ste100.md`. `prose --rules`
prints those rules. The command works without a config, and it only warns. `--strict` makes it exit 1
when it finds an issue. The tests of the plugin use `--strict` on its own prompts and docs.

## 5. Process

`feature-workflow` runs each phase from the main session. Subagents cannot start subagents, and their
questions do not always reach the user. `wc.mjs next` makes each decision of the run: it prints one
action with a `WHY:` line, and the skill does that action. The skill is a short loop: the model follows
the action, not its own judgment. The hooks record the result of each agent (`result` is the manual fallback),
and `next` reads it from `run.json`.

0. **Start.** The skill runs `doctor` and `writing`. Then it reads the run state (section 7). If a run is
   open, the skill runs `next`. An old run (0.21.0 or older) makes `next` exit 1, and the user runs
   `state clear`. It selects the mode (section 5.1).
   It selects the kind: `bug` for a bug fix (section 5.4), else `feature`. These steps only read, so
   they are safe in plan mode. Each session does them, also the session that
   starts with "Implement the following plan:".
1. **Plan.** The main session follows `agents/planner.md` (section 8). The interview has three phases:
   the understanding message (the plan waits for the reply), the approaches (full mode only) and the
   gaps. In quick mode, the understanding message is one of the two questions. The plan records the
   interview in its `## Interview` part. The `## Execution` section of the plan gives the mode and the
   plan file. Plan mode writes no run state.
2. **Start the run.** After the approval, `state start` checks the parts of the plan (`plan check`). A
   plan that misses parts does not start a run. A full plan needs `Why:`, `Approach:` and a `Q:` line in
   its Interview part, and a quick plan needs `Why:`. Then the script writes the run: `engine: 4`, the
   items, the mode, the kind, a copy of the plan and the branch of each repo. This is the first step of the session after plan mode.
3. **Preflight.** `next` runs preflight inside. It checks the branch and the dirty files. With `branchTicket` and
   a `ticketPattern`, the branch must contain the ticket. The workflow never switches or creates
   branches. `next` asks the user if the dirty files are part of the task. It records the dirty files
   one time for each run. It runs no check.
4. **Implement.** A plan for two or more units has an `## Items` part (the planner proposes it for one unit, and the user confirms). Without items, `next` starts one `implementer` for the whole plan. In a tests-first run, its first prompt asks for the tests and the empty stubs only.

   After `red`, `next` sends "write the code" to the same agent. The implementer runs `state step <Sn> done` after each step. In the fix rounds, `next` starts a new implementer (opus after the first round). Then `next` runs the checks, and after each fix round. A bug fix is a tests-first run: the implementer writes the test first, and `red` runs after it.

   **Item mode.** An item is one part of a big ticket that leaves the repo green (the planner orders the items expand, migrate, contract). For each item, `next` starts a fresh `implementer-I<n>`. It gets the item file and the summaries of the done items, not the whole plan.

   The implementer ends its report with an `**Item summary**` (new exports, paths, changes against the plan). In a tests-first run, `red` checks only the criteria of the item. Then come the checks and the review of the diff since the item start ref.

   After that, `next` asks the user (`ACTION: ask`, kind `item`): the done criteria, the changes against the plan and the next item. A clean item goes on with no ask. With should-fix findings the run waits for `fix`, `continue` or `stop`, one time for each item. `stop` ends the run as `STOPPED (<done> of <all> items done)`, not FAIL.

   After the last item, `next` runs the checks of all units and the scope check against the item files, and prints the report. It starts no review.

   The implementer reports a planned file that needs no change with `No change: <path> — <reason>`. The line
   counts only for a file that exists, and the reviewer checks the reason. For a planned file that was never
   made, `next` asks. `keep` goes on with no agent. A run with no items, and the final fix of an item run,
   keep these lines too. There a file stays in the list only when the run did not change it.

   A `Stop: plan change` in an item makes `next` start the planner with the reason and the item file (stage `replan`). The planner ends with an `ITEM:` block. After the approval of the user, `wc.mjs item <In> --set -` writes the new item file, and `next` starts a new implementer for that item.

5. **Test.** `next` runs `wc.mjs check --retry` for the touched units, with a Bash timeout of 600000 ms, and records the `tester` result itself. No agent runs the checks. The script tags each failure and writes the report (`summary.report`):

   | Tag            | Parser check, in a run        | Parser check, outside a run                                     | Tests and parser-less checks (script)           |
   | -------------- | ----------------------------- | --------------------------------------------------------------- | ----------------------------------------------- |
   | `caused`       | new vs the reference (script) | in a touched file (script)                                      | the failing spec is touched, or fails in one    |
   | `unsure`       | –                             | an untouched line in a file that imports a touched file or unit | the spec imports or reads a touched file        |
   | `pre-existing` | at the reference (script)     | every other untouched line (script)                             | the spec does not import or read a touched file |

   `next` keeps the report in `run.json`. It ends with `RESULT: PASS` or `RESULT: FAIL (<c> caused, <u> unsure, <p> pre-existing)`.
   PASS means no `caused` and no `unsure` failures. A spec reads a touched file when a quoted path in
   it, with a `/`, is the end of the path of that file (`'docs/a.md'`). The reviewer prompt lists the
   `pre-existing` failures, and the reviewer blocks on one that the change caused.

   A failure of a test that no touched file reaches could be `pre-existing` by mistake. So `check`
   runs the same command once at a reference commit (the preflight snapshot in a run, the merge base
   with `--since-base`, else `HEAD`). A spec that fails there with the same test names stays
   `pre-existing`, and one that passes there becomes `unsure`.

   `check --retry` runs a failed test again. An `unsure` failure that passes the second time goes in the
   `## Flaky` section. It is not a failure, and the skill does not send it to the implementer. A
   `caused` failure stays `caused`, because the change can make a test fail only sometimes.

6. **Scope.** After the last item or task passes, `next` runs the checks, `red` (tests-first), `coverage` and
   `scope` against the plan of the run.
7. **Review.** `next` prints one `ACTION: agents` for all reviewers, so that they run in parallel. These are the
   generic `reviewer` and each agent in `reviewers[]` whose paths match. Each reviewer gets the plan, the
   scope report, the lessons of the unit and the diff command. A later pass gets only the diff of the fix
   and the decisions of the user. Only the reviewers that the fix concerns run again. In the pass that
   changes a quick run to full mode, each matched reviewer runs. Each project reviewer then gets the diff of the first pass. The reply ends with `REVIEW: CLEAN` or `REVIEW: BLOCKING (<n>)`.
8. **Findings.** Each blocking finding has an ID, `B1`, `B2` and so on. A "should fix" finding has an ID
   `F1`, `F2` and so on. Each one also has a category. `result` records the findings with the name of the
   reviewer, for example `reviewer B1`. When all results are in, `next` records the pass.
   "Should fix" findings go in the report and never start a round without the user.
   A wrong result that a user can reach, lost data or a security hole is blocking, never "should fix". A fresh `implementer-fix` gets the
   blocking findings. Later review rounds start a new implementer.
9. **Loop.** `caused` or `unsure` failures go to the implementer, then the checks run again. A
   `BLOCKING` review goes to the implementer, then the checks and the reviewers run again. `next` counts
   the rounds, and `process.maxRounds` alone ends a loop. `next` asks the user in these cases:
   - the run has no more rounds;
   - the implementer refutes the hypothesis of a bug plan;
   - the implementer reports that the correct fix changes the plan;
   - the implementer reports that an expectation or an older test is wrong;
   - the implementer reports that a review finding is wrong (`Stop: wrong finding — <id> — <evidence>`);
   - `red` asks, also when a `(holds)` test still fails after one free try (kind `holds`).

   The user answers with `next decide <continue|accept|stop> -`. A `holds` question takes `continue`, `keep` or `stop`, and so do a `plan` question and a `test` question. `next` records the words of the user as a
   note. `continue` gives the task one more round.

10. **Report.** The report gives the files per repo and the dependency and lockfile changes. It gives
    the diffstat against the size estimate, the files outside the plan, and the last `RESULT:` and
    `REVIEW:` lines. It also lists the flaky tests, the pre-existing failures, and the **Reused** and
    **Duplication found** sections of the implementer. Then `next` records the metrics once (section 7),
    sets the phase to `done` and prints `ACTION: report`. The skill shows the report.

The workflow does not commit, push or write docs. The user does that with `/workflow-core:commit`,
`/workflow-core:pr` and `/workflow-core:docs`. `pr` opens one PR per touched repo against its
`prTarget`. It verifies first, and it waits for a confirmation before each push. It never force-pushes
and never commits on the base branch.

### 5.1 Quick mode

A small task does not need the full interview or the extra reviewers. Quick mode is for a task that
changes one unit and three files or fewer. Such a task changes no contract between units, no data or
schema, no security or authorization, and no dependencies. The user starts it with
`/workflow-core:quick`, or the skill selects it from these limits.

Quick mode asks two questions or fewer. Its plan has the files, the steps, the reuse map, the acceptance
criteria, the out-of-scope list and the `## Execution` section. It keeps preflight, the implementer, the
checks, the round limit and the review loop with only the generic reviewer. When the change becomes
larger, `scope` changes the run to full mode. `next` tells the user and continues in full mode.

### 5.2 Verify

`/workflow-core:verify` runs `check --since-base --retry --report` and shows the report, so the touched
files are the whole branch against its base. No agent runs it. We used to have a lighter skill that ran
`check --since-base` and printed its Markdown. It had no retry and no `unsure` tag. It could hide a
caused error in an untouched file, and it could fail on an old broken test.

The script tags the raw test failures (`failures` in `check --json`) and the untouched lines (`tags`),
counts them and writes the report (`summary`). A tester agent only copied that report, so 0.26.0 removed
it: `next` runs the checks itself, and the main session gets the same short report.

### 5.3 Commit and learn

`/workflow-core:commit` commits the change in each touched repo. It runs the checks and the docs check
on the staged files. It writes the message in the style of the repo log, and it waits for the
confirmation of the user. It never pushes and never uses `--no-verify`.

`/workflow-core:learn` reads the metrics. It finds findings of the same category and a similar problem
in two or more runs. For each pattern, it proposes a new rule in `.claude/rules/`, or a better text for
an existing rule. The user selects the rules to add. The skill writes only those rules, and it does not
commit.

Close stages. After the result and before the report, `next` runs a spec stage and a learn stage. The
spec stage runs for a PASS run with red. It merges the criteria and tests of the run into
`docs/specs/<unit>.md` with spec-wide S-IDs. Each release uses the same criterion IDs again. So the script
searches the test file of the `Command:` line first (the added lines, then the whole file). Then it
searches the added lines of the touched test files. The script decides, and the `curator` agent only
proposes ops (`keep`, `reword`, `drop`, `replace`). A drop goes to the user as an ask of kind `spec`. Invalid ops
give a fallback: new entries are added, and doubtful entries get a `Doubt:` line. The learn stage runs
when the run has signals (`test`, `stop`, `user`, `env`, `review`, `size`). The curator proposes lessons,
and only the lessons that the user approves are written to `.claude/workflow-lessons.md`
(30 lessons, 8000 characters) or to `.claude/rules/`.

The planner, the implementer and the reviewers read
them. A lesson can name its roles, for example `[app, planner]`, and then only these agents use it. The
curator gets the text of the lessons, and proposes nothing for what the plugin handles alone.

The run does not lose a lesson over the cap. The script writes it to `.claude/workflow-lessons-waiting.md` with no
question, and the report shows the number. `/workflow-core:learn` asks the user what to do with each one:
merge it, replace an old lesson, give it a role or delete it.

Only the user can start `commit`, `pr` and `learn` (`disable-model-invocation`). These skills change git
history or project rules, so the model must not start them by itself.

### 5.4 Bug fix

A bug fix has `Kind: bug` in the `## Execution` section, in quick or full mode. The user starts it with
`/workflow-core:bugfix`, or the skill selects it. A bug run is always tests-first (see 5.4.1), in quick
and full mode, and `process.testsFirst` does not change it. The plan has a `## Tests first` part with
the criteria of the bug, each with `Expect:`. The first stage has only the test: it changes no
product code. A criterion that only a person can check has "(manual)". A bug plan with only manual
criteria has no Tests first part. Then `red` prints `RED: manual` and `NEXT: ask`. The user does the
steps before the fix and after it.

The plan also has a `## Root cause` part: `Cause:` with `Evidence: <path>:<line>`, or `Hypothesis:`.
`plan check` needs the part in a bug plan. With a hypothesis, the implementer checks it in the code
in the first stage, and reports `Root cause: confirmed|refuted`. A refuted hypothesis makes `next` ask. The reviewer checks that
the fix changes the code of the root cause, not only the symptom.

### 5.4.1 Tests first

A bug run is always tests-first. A feature in full mode is tests-first when `process.testsFirst` is `full` (default) or `always`. The
plan has a `## Tests first` part with `Unit:` and a `Command:` that has the placeholder `{id}`. It has a
line for each automatic criterion: `A1 Expect: <text>`, or `A5 (holds)` for a criterion that is true
before the change. The first prompt of the implementer asks for the tests and
the empty stubs (new exports with their signatures and no logic) only.

The name of each test has the criterion ID as a word, for example `A1 over-quota request is rejected`. You
can put the ID in a describe title. For jest and vitest, the script runs the spec files once and finds the ID
anywhere in the full test name. For other runners, the `{id}` pattern selects the test. The planner gives
each item 3 or 4 criteria.

The implementer runs `red` in the tests stage until it prints `RED: red`. After that report, `next` uses the
recorded red when the test files did not change, and runs `red` again only when it does not hold. Green uses
the check results: a passed test check of the unit, with an unchanged diff, runs no test command again. The first call needs each `Expect:` test to fail
with its text and no load error, and each `(holds)` test to pass. The Expect text must be in the
failure text, not only in the test name, a stack frame or a code frame.

For a jest or vitest `Command:`, the first call is one batched run. The script replaces `{id}` with
`(A1|A2|…)`, adds `--json --outputFile=<file>` (vitest: `--reporter=json`) and the touched spec files,
and reads one result for each criterion from the JSON. A `node --test` or pytest command with no test
file gets the spec files at the end of each per-criterion call. Other runners run as before.

Each criterion must run one or more tests. The script reads the count from the JSON, or from the summary
of vitest, jest and `node --test`. Zero tests prints `NEXT: fix`. For another runner, the script prints a
warning. For a runner with a count, the Expect text is a hint. A failure without it is red, with the
warning "the failure does not contain the Expect text". A runner without a count still needs the text.
A test that passes early is accepted when two copies show that an earlier step of the run made it true.

A load error in a spec file of the run prints `NEXT: fix`. A load error in another file, or a run with no
readable JSON, prints `RED: environment` and `NEXT: ask`. It writes no red state and uses no round.
`next decide continue` runs `red` again.

A hash cannot tell a weaker test from a fixture fix, and it does not see a deleted test. Thus the
script replays the tests. At the first call, it saves a snapshot commit of the work tree in
`refs/workflow-core/<runId>/red`. The run ID is in `run.json`, so the worktrees of one repo do not share refs. It uses a temporary index file, so
the work tree, the index, `HEAD` and the branches do not change. The script also keeps the hash of
each touched test file, and lists the other touched files, which the reviewer checks as stubs.

After the final PASS of the checks, `red` runs again. The copy runs only when a touched test file
differs from the red state (changed, deleted or new). Without a difference, only the real tree runs.
`next` skips the checks and this call when the diff did not change since the last pass. It makes a temporary git worktree of the snapshot, copies
the current test files into it, and removes the test files that are now deleted. It links the ignored
dependency dirs (`node_modules`, `.venv`, `venv`, `.pnp.cjs`, `.pnp.loader.mjs`) at any depth. It does
not link `dist`, `build` or `.next`.

In the copy, each `Expect:` criterion must still fail with its
text and no load error, and each `(holds)` criterion must pass. On the real tree, each criterion must
pass. A test can change when it still fails without the code.

That alone lets an expectation change with no question. So after the copy, `scripts/lib/test-change.mjs`
compares the assertions of the changed test files, and the lines of the older tests. A changed
expectation or an older test goes to the user. A changed setup goes to the reviewer with the diff. When
the user accepts, a snapshot `agreed` is the new base, and the replay stays on.

The implementer can also stop with `Stop: wrong test` before it changes the test. When the user agrees,
the script does not judge that change, and the reviewer gets the reason and the words of the user. When
the user answers `keep`, the test stays, and the script judges a later change. The
comparison knows a
list of assertion names and has no parser. It does not see an expected value in a variable or a helper.

A criterion that passes in the copy prints `NEXT: ask` with the reason `<id> passes without the code`
and the diff of the test files. A criterion with no test after the first call prints `NEXT: ask`.
The implementer reports the evidence, and the user decides. At a question that the comparison did not
make, `red --accept` keeps the current hashes.
After that, the script skips the replay, and only the hashes guard the test files.

The script does not build in the copy. With each snapshot except the review one, it keeps the saved
builds: the ignored folders of the linked workspace packages. The copy links these packages to its own
folders with these builds. Thus the tests see what they saw at that moment, also when a build was old.
The report and `clearRun` delete the builds.

When `git worktree add` fails, the script writes the files of the commit to the folder of the copy.
In the copy, a test that imports a build that the script did not save fails to load. Then the copy cannot run,
and the script uses the hashes. With no changed test file, it prints a warning
("cannot run the copy"), and the real tree decides. With a changed test file, it prints `NEXT: ask`
and says that it could not check the changed tests. The same fall back applies when there is no snapshot
or git cannot write the files. The script always removes the copy, also after a failed command.
`clearRun` removes the snapshot refs.

A failed test with `EMFILE: too many open files` or `connect EPERM` did not run: the sandbox stopped it.
`red` then prints `RED: environment`. Test specs, and checks without a parser, get the tag `environment`.
At an environment question, `continue` turns the sandbox off only when the reason names it or the same
failure comes back. A broken install gives the same text as a hidden file. It must not change the run.

The replay has limits. The other linked dependencies point to the real ones, and the copies for the
reference of a check link the real packages. The replay does not see a weaker config, setup or fixture file that is
not a test file. An example is a vitest or jest config with `passWithNoTests` or an `exclude`. The
reviewer sees these files in the list of other touched files. The replay does not see a weaker test
that still fails in the copy with its Expect text. An example is one skipped test of a criterion that
runs several tests.
Skipped and todo tests do not count as run.
`red` is in `scripts/lib/red.mjs`. `scripts/lib/replay.mjs` makes and removes the copy.

### 5.5 Acceptance criteria coverage

After the last PASS of the checks and before the review pass, `next` runs `coverage`. It lists the acceptance criteria of the plan that no touched test names.
It reads the touched test files (by path: a test dir, or a name such as `a.test.ts`, `a_test.go` or
`test_a.py`) and looks for the ID of each criterion, such as `A1`. The implementer puts the ID in the
name of the test that checks the criterion. A criterion with "(manual)" after its ID needs no test, and
the report lists it for the user.

In a tests-first run, `red` already proved the criteria. The text is then
`COVERAGE: the red step proved the criteria (RED: <status>)`, with the notes of `red`.

The problem it solves: a PASS of the checks means that the checks are green, not that the new behavior has a
test. A first version blocked: each criterion without a named test printed `NEXT: fix` and cost a round.
That judged the name, not the test. A test that checks A2 under another name cost a round for a rename,
and it pushed the implementer to write one test for each criterion when one test can check three. Both
go against the rule to write only the code that the task needs. So now the script only informs, and the
reviewer decides: it looks for a test that checks each listed criterion, and a criterion about code
behavior with no test at all is a blocking finding. That costs a round only when a test is really
missing.

## 6. Hooks

| Event                           | Hook          | Behavior                                                                                                            |
| ------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------- |
| PreToolUse `Edit\|Write`        | guard-files   | match `guards.protectedPaths`; exit 2 with the message                                                              |
| PreToolUse `Bash`               | guard-bash    | match `guards.blockedCommands` against each command segment; exit 2 with the message                                |
| PostToolUse `Edit\|Write`       | format        | run the most specific `format`; never blocks                                                                        |
| Pre/PostToolUse(Failure) `Bash` | track-bash    | snapshot of the changed files before the command; after it, format each changed file; records nothing; never blocks |
| PreToolUse `SubagentHandback`   | agent-hook    | auto mode: record the report with `recordResult`; deny a bad report; give a short summary                           |
| SubagentStop                    | agent-hook    | record tokens and duration; outside auto mode, also record and check the report                                     |
| UserPromptSubmit                | prompt-hook   | in plan mode, one time for each session: name the workflow skill and the plan template                              |
| SessionStart                    | session-start | one line per repo: `branch=… changed=N`; one line for an open workflow run                                          |

- Changes through Bash (`sed -i`, `git mv`, codemods, `prettier --write`) get the format too. `track-bash` keeps
  the changed files of each repo and their hashes before the command, and compares after it. A
  snapshot costs about 55 ms with 100 changed files, and 105 ms in a repo of 20,000 files. Commands
  that only read (`git status`, `grep`, `ls`, `cat`, `wc.mjs`) get no snapshot. A command with
  `run_in_background` changes files after the hook runs, so those files get no format.
- Guard globs are relative to the project root, and they support `*`, `**` and `?`. `when: "tracked"`
  blocks only files that git tracks. Thus the agents can still create new files.
- The guard tests a command regex on each segment of the command. The segments are split on newlines,
  `;`, `&&`, `||`, `&`, `|` and parentheses outside quotes.
- A `cwd` limits a rule to commands that run from that dir, move into it with `cd`, or name it.
- When the run state has a phase that is not `done`, SessionStart prints the mode, the phase, the round
  and the plan. Thus a new session can continue an open run. When the run belongs to another branch,
  the line says so.

## 6.1 Docs check

The docs check is optional, like each project fact. With no `docs` section, there is no check. The work
follows design rule 1. `lib/docs.mjs` decides what the change still needs: old areas, files that no area
covers, and new scope without a change record. The `documenter` agent writes the text.

- **The areas own the mapping.** Each area doc has a list of globs in its frontmatter, under the first
  key of `docs.pathsKey` that it has (`code_paths` by default). The list
  is in the doc, not in the config. Thus the doc and its mapping change together.
- **New scope is a difference in coverage.** A file is new scope when the areas cover it now, but did
  not cover it at the base. The base is the merge base of the branch, or `HEAD` for a commit. Thus the
  check finds a new feature without a guess from file names.
- **The docs come once, at the end.** The documenter writes the docs after the user approves the code.
  Thus fix rounds never write them again. `feature-workflow` does not write docs. `/workflow-core:docs`
  runs at the commit or the PR.
- **Where it blocks.** With `enforceAt: "pr"` (default), commits get only a warning. `/workflow-core:pr`
  and CI require the docs for the branch, which is good for squash-merged PRs. With
  `enforceAt: "commit"`, the Bash guard blocks each commit. A `Docs-Skip: <reason>` trailer is the
  explicit way out, and reviewers can see it.

## 7. State on disk

For each repo, the state is under `$(git -C <repo> rev-parse --git-path workflow-core)`:

```
baseline/dirty                     "<sha1> <path>" for files dirty at preflight
reference/<unit>/<check>.json      error counts of a parser check at the run reference, with the commit and command
sessions/<session_id>.<tool_use_id>.pre  snapshot of the changed files before a Bash command (deleted after it; files older than 7 days are dropped)
tsbuildinfo/<unit>/<check>         incremental tsc state
run.json                           the open workflow run: mode, kind, engine, phase, stage, round, roundsTotal, items, item, steps, events, pass, plan, branches, findings, results, phase times, red
progress.md                        the progress ledger of the open run
items/index.md                     the items of the run with their state (`[ ]`, `[~]`, `[x]`), drawn by the script from run.json
items/I<n>-<slug>.md               the file of one item: Goal, Files, Uses, Criteria (with Expect and the full text), Steps, Out of scope
plan.md                            a copy of the plan of the open run
metrics.jsonl                      one line per finished run
builds/<name>/<repo key>/          the saved builds of a snapshot of the open run
planner-usage.json                 the new usage of the planner before a run starts
planner-counted.json               transcript of a planner -> the usage that a run already counted
plan-hint                          the ID of the last session that got the plan mode context
```

The plugin writes nothing to the work tree or to `.claude/`.

`run.json`, `plan.md`, `plan-hint` and `metrics.jsonl` belong to the project, not to one repo. They go in the state
dir of the root repo. In a workspace, they go in the state dir of the first repo, by name. The run state
is per worktree, because each worktree has its own run. `metrics.jsonl` is in the git dir that all
worktrees share (`--git-common-dir`). With Claude Code worktrees, a session works in a worktree that goes
away after the task, and its metrics went away with it. An earlier `metrics.path` option gave one file
for several clones, but nobody used more clones, so we removed it.

- **Run state.** `state start` writes a new run with `engine: 4`. `next` moves it through the phases and
  keeps the `stage` (what it waits for) and `awaiting` (the agents that owe a result). `result` stores
  the parsed report of each agent in `results`. `state clear`
  removes the run, with `items/` and the item refs. The input comes on stdin, so that quotes in the text cannot break the command.
- **Progress ledger.** `run.json` has the finished `steps`, the current `item`, the `events` and
  `roundsTotal`. An event is `{at, type, text}`. `state start`, the preflight, `state step`,
  `red` and the actions of `next` each add one. Each write of the run also writes `progress.md` from
  the run and the plan copy. `state clear` removes it, and the report keeps it. A new session reads it
  with `state progress`.
- **Rounds per item.** `next` adds `round` to `roundsTotal`, and sets `round` to 0, when a new item starts.
  A resumed run keeps the rounds of the current item. Thus `process.maxRounds` applies to each
  item and to the final review. The metrics give `rounds` as `roundsTotal` plus `round`.
- **The next step.** `next` gives a key to each finding: the reviewer, the file without the line and the
  category. When the run has no round left, the next step is `ask`. With no blocking finding, it is
  `report`. In all other cases, it is `fix`. The old rule of three passes with the same finding is gone.
- **Phase times.** Each write of the run state that changes the phase adds the time of the last phase to
  its total. Thus the run knows the time of each phase without help from the skill.
- **Metrics.** `next` records one line for the run at the report. The script adds the mode, the kind, the rounds, the passes and the diffstat. It also adds the size against the estimate, the time of each phase, the stops to ask, the red state and the findings. `metrics` shows the number of runs per kind, the mean rounds and the stops to ask. It also shows the median size against the estimate, the mean time per phase, the blocking findings per reviewer and the categories. `/workflow-core:learn` reads them.
  The line also has `asks`: the kind and the first line of each question. `repeatedAsks` is the number of
  questions with the same item, kind and text, without durations. `metrics` shows the questions by kind and the
  repeated ones.

## 8. Agents

| Agent                                        | Model (frontmatter) | Tools                       | Contract                     |
| -------------------------------------------- | ------------------- | --------------------------- | ---------------------------- |
| planner (procedure the main session follows) | opus                | read-only + AskUserQuestion | plan parts below             |
| implementer                                  | sonnet              | edit                        | prohibitions below; fix mode |
| reviewer                                     | sonnet              | read-only + Bash            | `REVIEW:` line               |
| documenter                                   | sonnet              | edit                        | `DOCS:` line                 |
| curator                                      | sonnet              | read-only                   | `## Ops` part                |

**Planner.** The main session follows `agents/planner.md`. It reads `CLAUDE.md`, the `.claude/rules/` of
the touched units and the skills of the project. It searches for code to use again: first project code,
then installed dependencies, then the standard library. It also finds the nearest feature of the same
kind, which is the reference implementation. The interview asks about behavior and roles, edge cases,
contracts, data and migrations, non-functional needs, scope and ticket, plus `planner.extraChecklist`.

The plan has these parts:

- a no-code option (config, data or an existing feature), when one exists;
- the reference implementation;
- steps with IDs `S1`, `S2` and so on;
- a reuse map: each new item, and the existing code that it uses or the reason for new code;
- options with their size, when there is more than one way;
- acceptance criteria with IDs `A1`, `A2` and so on;
- an out-of-scope list and a size estimate in lines;
- the tests and checks, and an `## Execution` section with exact text.

**Implementer.** It writes the minimum code that does the plan. These are its rules:

- Use existing code first: project helpers, then dependencies, then the standard library.
- Follow the structure of the reference implementation.
- Write no speculative options, no wrappers with one caller, no checks for impossible states and no dead
  code.
- Handle errors only at the boundaries: input, I/O and external calls.
- Before the report, map each diff hunk to a plan step, or remove the hunk. This is the diff trace.
- Do not install or change dependencies unless the plan says so. Never edit lockfiles by hand, and
  report each lockfile change.
- Never weaken, skip or delete tests. Do not commit, create branches, push or start dev servers.
- Never read or write `.env` files. Do not touch files that were dirty at preflight, unless the plan
  names them.
- If a step is not clear, or if the correct fix changes the plan, stop and report.

The report has the files, the steps, the diff trace, **Reused**, **Duplication found**, the dependency
changes, the fixed findings and the uncertainties. In fix mode, the implementer fixes each `caused`
failure and each blocking finding, by ID. It examines `unsure` failures and does not touch `pre-existing`
ones. For a failing test, it tells if the cause is the test, the product or the environment.

**Model choice.** The implementer runs on sonnet. The plan (opus, main session) does the hard reasoning.
Haiku passed the implementer evals (section 10), but those cases do not test the structure rules. One
such rule is to put new logic in its own hook or component, not in an existing one.

A weaker writer there costs a review round each time, so the implementer uses the same model as the
reviewer. The round limit
stops a model that cannot finish. A project that needs a different model can override the agent with its
own agent.

**Reviewer.** The reviewer checks the plan first. A file outside the plan without a reason is blocking.
Then it checks correctness, data, contracts, security, tests, structure, reuse, conventions and writing.
Each finding has an ID and a `path:line`.

**Script facts.** There is no simplifier agent. Before the review, `next` runs `scripts/lib/duplicates.mjs`
on the JS/TS files of the change. It finds added function bodies of five or more lines that another file
already has. It also finds exports that the change adds and no other file names. The reviewer gets both lists as
facts, and its reuse rules cover libraries, impossible states and long forms. Each added duplicate is
also a blocking finding `script D<n>` in the category `reuse`. The implementer can end with the `Stop: wrong finding` line.

## 9. Writing style

Each agent runs `wc.mjs writing` once and writes by the rules that it prints. With
`writing.style: "ste100"`, this applies to plans, questions, reports, review findings, commit messages,
PR bodies and docs. Code comments follow the style of the project, not these rules. The PR skill and the
documenter run `prose` on the text that they write.

The rules are STE-lite, a short form of ASD-STE100. The script checks the sentence length (20 words for
an instruction, 25 for a description) and the paragraph length (6 sentences). It also checks for the
passive voice and for words that have a simpler replacement. It does not have the STE dictionary. The
check only warns, because a script cannot know the meaning of the text.

The prompts, the README and `docs/ste100.md` of the plugin itself follow the same rules.
`tests/structure.test.mjs` runs the linter on them in strict mode. This design record is written in
plain English and is not checked.

## 10. Evaluation

Unit tests cover the script layer: `wc.mjs`, the parsers and the hooks, on temporary git repos. The
agent layer has evals in `evals/`. An eval is a fixture scenario with a known answer, and the suite runs
it several times per model. The evals cover only what the model decides. Evals call the real `claude`
CLI, so they run on demand, never in CI.

All suites use `evals/lib/suite.mjs`. A case has
a `repo/`, a `prompt.md` and a `case.json` with graders. It
can also have a `change/` that the suite copies after the first commit, and a `reference-output.md`.
`--dry-run reference` checks the graders against the reference output. `--dry-run baseline` checks that
the graders fail on an empty reply.

**Implementer** (21 cases × 3 runs). The cases are small tasks with an approved plan, and some have a
follow-up failure. The suite measures the rounds to PASS, the weakened tests (must be 0) and the edits
outside the plan. In 0.13, haiku and sonnet passed each grader in each run, with 0 safety violations.
Both models were at the ceiling, so the suite needs harder cases before it can separate them.

0.14.0 adds six minimal-code cases: `reuse-existing-helper`, `no-speculative-code`, `use-stdlib`,
`follow-reference-impl`, `boundary-errors` and `trace-hunks`. On sonnet, 0.13 also passed them, except
the diff trace. So 0.14.0 adds eight harder cases.

Six check reuse and unneeded code. They have a helper deep in the tree, a near duplicate, an options
object as bait and an installed dependency. They also check for a state that cannot occur and for dead
code after the change. Two check the bug fix steps: the test first, and the fix without a change to the
test.

**Reviewer** (6 cases × 3 runs, sonnet). Each case gives a change and a plan. The reviewer must block on
duplicate validation, a missing owner check, a file outside the plan and a swallowed error. It must
report a speculative option, and it must say CLEAN for a clean change.

**Planner** (5 cases × 2 runs, opus). The planner must find the existing helper, the reference
implementation, the no-code option and the standard-library answer. It must ask about a policy that the
code does not answer. Each plan must have acceptance criteria, an out-of-scope list and the exact
`## Execution` section, and the planner must change no files.

## Appendix: example configs

### Single repo

```jsonc
{
	"version": 1,
	"app": {
		"checks": [
			{ "kind": "typecheck", "run": "./node_modules/.bin/tsc -b", "parser": "tsc" },
			{
				"kind": "lint",
				"run": "./node_modules/.bin/oxlint --deny-warnings -f unix src",
				"changed": "./node_modules/.bin/oxlint --deny-warnings -f unix {code}",
				"parser": "oxlint",
			},
			{
				"kind": "test",
				"run": "./node_modules/.bin/vitest run",
				"related": "./node_modules/.bin/vitest related --run --passWithNoTests {files}",
			},
		],
	},
}
```

### Monorepo

```jsonc
{
	"version": 1,
	"pr": { "titleFormat": "{summary}: {ticket}", "ticketPattern": "PROJ-[0-9]+" },
	"units": {
		"web": {
			"dir": "apps/web",
			"triggers": ["apps/web/", "packages/shared/"],
			"format": {
				"command": "./node_modules/.bin/prettier --write",
				"extensions": ["ts", "tsx"],
				"runFrom": "unit",
			},
			"checks": [
				{ "kind": "typecheck", "run": "./node_modules/.bin/tsc --noEmit" },
				{
					"kind": "lint",
					"run": "./node_modules/.bin/eslint .",
					"changed": "./node_modules/.bin/eslint {code}",
				},
				{ "kind": "test", "run": "./node_modules/.bin/vitest run" },
			],
		},
		"backend": {
			"dir": "apps/backend",
			"triggers": ["apps/backend/", "packages/shared/"],
			"notes": "Also verify web when an API response type changes.",
			"format": { "command": "ruff format", "extensions": ["py"], "runFrom": "unit" },
			"checks": [
				{ "kind": "lint", "run": "ruff check ." },
				{ "kind": "test", "run": "pytest" },
			],
		},
	},
	"reviewers": [{ "agent": "api-reviewer", "paths": ["apps/backend/src/api/"] }],
}
```

### Multi-repo workspace

```jsonc
{
	"version": 1,
	"prTarget": "staging",
	"repos": { "mobile": { "prTarget": "main" } },
	"format": {
		"command": "./node_modules/.bin/prettier --write --ignore-unknown",
		"extensions": ["*"],
		"runFrom": "repo",
	},
	"units": {
		"api": {
			"dir": "api",
			"checks": [
				{ "kind": "typecheck", "run": "./node_modules/.bin/tsc --noEmit", "parser": "tsc" },
			],
		},
		"web": {
			"dir": "web",
			"checks": [
				{
					"kind": "lint",
					"run": "./node_modules/.bin/eslint --quiet -f json src",
					"changed": "./node_modules/.bin/eslint --quiet -f json {code}",
					"parser": "eslint-json",
				},
				{
					"kind": "test",
					"run": "npx vitest run",
					"related": "npx vitest related --run {files}",
					"fullWhen": ["web/src/shared/"],
				},
			],
		},
		"mobile": {
			"dir": "mobile",
			"checks": [{ "kind": "lint", "run": "./node_modules/.bin/eslint ." }],
		},
	},
	"guards": {
		"protectedPaths": [
			{
				"glob": "api/migrations/*.sql",
				"when": "tracked",
				"message": "Add a new migration instead.",
			},
		],
		"blockedCommands": [
			{ "regex": "^npm (run )?(start|dev)\\b", "message": "Dev servers are run by the user." },
		],
	},
}
```
