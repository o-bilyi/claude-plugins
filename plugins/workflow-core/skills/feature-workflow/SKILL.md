---
name: feature-workflow
description: Plan → preflight → implement → test → review → report workflow for any non-trivial change. Use when the user asks for a feature, refactor or multi-file fix, in plan mode, and in the session that starts with "Implement the following plan:".
---

# Feature workflow

Run every phase from the main session. Subagents cannot start agents or ask the user.

The script `${CLAUDE_PLUGIN_ROOT}/scripts/wc.mjs` (`<wc>` below) decides each step. Git is per repo:
use `git -C <repo> …`.

Send each message to the user through `node "<wc>" say <understand|ask|report> -`, with the JSON
`{"points": [...], "question": "..."}` on stdin. Each point names a file, command, number or decision. Show the stdout. On exit 1, fix the issues.

## 0. Start

1. Run `node "<wc>" doctor`.
   - Exit 2 (config not valid): show the stderr and stop.
   - Exit 3 (no config): tell the user about `/workflow-core:init`. Then see "Without a config".
   - Exit 0: tell the user about each problem.
2. Run `node "<wc>" writing` once. Write the plan, the questions and the report by the rules that it
   prints.
3. Run `node "<wc>" state`. If it shows a run that is not `done`, run `node "<wc>" next`. An old run
   makes `next` exit 1. Tell the user, and run `node "<wc>" state clear` only after the user agrees.
4. In a session that starts with "Implement the following plan:", go to step 2.
5. Select the mode. Use **quick mode** for one unit and three files or fewer, with no contract, data,
   security or dependency change. Use **full mode** for all other tasks.
6. Select the kind: `Kind: bug` for a bug fix, `Kind: feature` for all other tasks.

### Without a config

`next` exits 3. Use only `writing` and `result`. Ask about dirty files and never switch branches. Start
`workflow-core:implementer`, then `workflow-core:reviewer`, each with the plan and the `<wc>` path. Send each
finding back, at most 3 rounds. Then write the report by hand.

## 1. Plan

Start the `workflow-core:planner` agent (`name: "planner"`) with the task, mode, kind and `<wc>` path. Each reply of the planner ends with one block:

- `SAY:` and JSON: run `say understand -`. On exit 1, send the issues to the planner.
- `ASK:` and JSON: call AskUserQuestion with the questions as they are.
- `ITEM:` and the text of an item: only after a replan (see the item ask). Show it to the user. After
  the user agrees, run `node "<wc>" item <In> --set -` with the text on stdin, then run `next`.
- `PLAN:` and the plan text: in plan mode, write it to the plan file of plan mode, with its path in
  `## Execution`. Outside plan mode, show the plan and wait for the approval of the user.

Send each reply of the user, word for word, with SendMessage to `planner`.

## 2. Start the run

After the user approves the plan, run `node "<wc>" state start --plan <plan file>`. Without a plan
file, run `node "<wc>" state start <quick|full> --plan -` with the plan text on stdin. On exit 1, add
the missing parts that it lists, show them to the user, and run the command again.

## 3. Loop

Run `node "<wc>" next` with a Bash timeout of 600000 ms. Do its action, then run `next` again. Stop at `ACTION: report`
or `ACTION: none`.

Follow the action, not your own judgment. Run no `state` command except `state`, `state start`, `state clear` and `state progress`.

- `ACTION: agent`: call the Agent tool with `AGENT` as `subagent_type`, `NAME` as `name`, `MODEL` as
  `model` when `MODEL` is there, and `PROMPT` as `prompt`.
- `ACTION: agents`: do the same for each agent, all in one message, so that they run in parallel.
- `ACTION: message`: send `MESSAGE` with SendMessage to `TO`. If that agent is gone, run
  `node "<wc>" next --fresh`. It prints a start action for a new agent.
- `ACTION: wait`: wait for the named agents, then run `next`.
- `ACTION: ask`: show the question with `say ask -`, and wait for the user. Then run
  `node "<wc>" next decide <continue|accept|stop> -` with the words of the user on stdin. The item ask (kind `item`) names the next item: "continue" is
  `continue`, and `stop` ends the run as `STOPPED (<n> of <m> items done)`.
- `ACTION: report`: it holds the `say report` text. Show it as it is, with the path of the details. Do
  not commit, push or open PRs. Tell the user about `/workflow-core:commit`, `/workflow-core:pr` and `/workflow-core:docs`.
- `ACTION: none`: no run is open. Go to step 0 or step 2.

The hooks record each report. The manual fallback is `node "<wc>" result <name> -`. If an agent asks
a question, ask the user and send the answer with SendMessage.
