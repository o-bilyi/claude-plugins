---
name: learn
description: 'Turn review findings that come back again and again into project rules - reads the recorded workflow metrics, finds recurring findings and proposes new .claude/rules/ entries for the user to approve. Use only when the user types /workflow-core:learn.'
disable-model-invocation: true
---

# Learn from the review findings

`<wc>` below is `${CLAUDE_PLUGIN_ROOT}/scripts/wc.mjs`.

```bash
node "<wc>" metrics
node "<wc>" metrics --json
node "<wc>" writing
```

- Exit 3: `.claude/workflow.config.json` is missing. Tell the user to run `/workflow-core:init`, and stop.
- If no runs are on record, tell the user that `workflow-core:feature-workflow` records them, and stop.
- Write the new rules by the rules that `writing` prints.

0. **Read the signals.** Also read `entries[].signals`: they show where runs stopped, failed a test or
   changed far from the estimate. When `.claude/workflow-lessons.md` is over the cap (30 lessons or 8000
   characters), propose merges of its lessons, and write only the approved ones.
   Read `.claude/workflow-lessons-waiting.md` too: its lessons wait because the lessons file is full.
   For each one, propose one action: merge it, replace an old lesson with it, give it a role, or delete
   it. The user decides on each one.
   - For "merge", "replace" and "give it a role", first write the result to `.claude/workflow-lessons.md`.
     The line format is `- [<unit>|all, <role>] <text> (<run ID>)`. The role is `planner`, `implementer`
     or `reviewer`. With no role, the lesson is for all roles.
   - A role alone makes no place in a full file. Before you add a line, the user must also approve a
     merge or a removal of old lessons that keeps the file in the cap. If not, the lesson waits.
   - Only then remove its line from the waiting file. For "delete", only remove the line. Keep the lines
     with no decision.
1. **Find patterns.** In `entries[].findings`, find the findings that come back. A pattern is the same
   `category` and a similar `summary` in two or more runs. The `path` can be different.
2. **Read the context.** For each pattern, read `CLAUDE.md` and the `.claude/rules/` files.
   - If a rule already covers the pattern, the rule is not clear enough. Propose a better text for it.
   - If no rule covers it, propose a new rule.
3. **Write each proposal** as one rule of one to three short sentences. Add one example of correct code
   when it helps. Name the rules file that it goes in. A rule describes the project, not one
   change.
4. **Ask the user.** Show all proposals. Use AskUserQuestion with `multiSelect` to ask which ones to add.
5. **Write** only the approved rules, in the files that you named. Keep the format of each file. Do not
   commit.

At the end, list the rules that you added, and the files.

Do not change the metrics. Do not propose a rule from only one finding.
