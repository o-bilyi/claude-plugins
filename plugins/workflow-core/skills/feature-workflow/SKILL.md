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

1. Run `node "<wc>" doctor`, and do what it prints.
2. Run `node "<wc>" writing` once. Write the plan, the questions and the report by the rules that it
   prints.
3. Run `node "<wc>" state`. If it shows a run that is not `done`, run `node "<wc>" next`. An old run
   makes `next` exit 1. Tell the user, and run `node "<wc>" state clear` only after the user agrees.
4. In a session that starts with "Implement the following plan:", go to step 2.
5. Select the mode. Use **quick mode** for one unit and three files or fewer, with no contract, data,
   security or dependency change. Use **full mode** for all other tasks.
6. Select the kind: `Kind: bug` for a bug fix, `Kind: feature` for all other tasks.

## 1. Plan

Start the `workflow-core:planner` agent (`name: "planner"`) with the task, mode, kind and `<wc>` path. Each reply of the planner ends with one block:

- `SAY:` and JSON: run `say understand -`. On exit 1, send the issues to the planner.
- `ASK:` and JSON: call AskUserQuestion with the questions as they are.
- `ITEM:` and the text of an item: only after a replan. Show it to the user. After the user agrees, run
  `node "<wc>" item <In> --set -` with the text on stdin, then run `next`.
- `PLAN:` and the plan text: in plan mode, write it to the plan file of plan mode, with its path in
  `## Execution`. Outside plan mode, show the plan and wait for the approval of the user.

Send each reply of the user, word for word, with SendMessage to `planner`.

## 2. Start the run

After the user approves the plan, run `node "<wc>" state start --plan <plan file>`. Without a plan
file, run `node "<wc>" state start <quick|full> --plan -` with the plan text on stdin. On exit 1, add
the missing parts that it lists, show them to the user, and run the command again. If the missing parts
include Interview lines, do not write Interview lines yourself. Ask the user for each line.

## 3. Loop

Run `node "<wc>" next` with a Bash timeout of 600000 ms. Do the action that it prints, then run `next`
again. Stop at `ACTION: report` or `ACTION: none`.

Follow the action, not your own judgment. Each action prints its instructions. These rules apply to
all actions:

- At `ACTION: agents`, start the agents all in one message, so that they run in parallel.
- At `ACTION: ask`, show the question with `say ask -`, and wait for the user. Then run
  `node "<wc>" next decide <fix|keep|continue|accept|stop> -` with the user's words on stdin. The
  action lists the choices that fit and what each choice does.
- At the asks `spec` and `lessons`, the words are IDs (`S1`, `L2`) or `none`. Commit `docs/specs/`.
- At `ACTION: report`, show the `say report` text as it is, and tell the user about `/workflow-core:docs`. Then do the user
  requests that it lists. Give a user question to `workflow-core:reviewer`, and a change to a new run
  (step 1).
- Run no `state` command except `state`, `state start`, `state clear`, `state progress` and
  `state request`.
- If the user asks for something that the plan does not cover, save it with
  `node "<wc>" state request -` (the request on stdin). The report lists it.
- While an agent runs, save each change that the user asks for with `node "<wc>" state request -`, and
  tell the user. Do not send it to the agent, and do not edit files.
- At a `SANDBOX:` line, run each `next` and `next decide` with the sandbox off. Tell the user one time.
- Do not read code, diffs, plans, reports or the details file. A hand-back ends with
  `Full report: <path>`: do not read that file.
- The hooks record each report. The manual fallback is `node "<wc>" result <name> -`.
- If an agent asks a question, ask the user, and send the answer with SendMessage.
