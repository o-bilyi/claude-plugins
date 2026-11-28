---
name: verify
description: Run lint, typecheck and tests for only the units touched by the current branch, using the checks in .claude/workflow.config.json, and tag each failure as caused, unsure or pre-existing. Use before calling work done, before a PR, or when the user says verify/check.
model: haiku
---

# Verify touched units

The checks must pass for each touched unit before the work is complete. The `workflow-core:tester` agent
runs them and tags each failure. Do not run `wc.mjs check` yourself.

Start `workflow-core:tester` one time with this prompt:

```
wc.mjs: ${CLAUDE_PLUGIN_ROOT}/scripts/wc.mjs
Mode: since base.
Units: <the units that the user names, or "the touched units">
Kind: <the kind that the user names, or "all">
```

- If the reply has the `## Skipped` line "no workflow config", tell the user to run `/workflow-core:init`,
  and stop.
- Show the reply of the tester word for word: the table, the sections and the `RESULT:` line.

## Report

Under the reply of the tester, write one or two sentences:

- `RESULT: PASS`: the checks pass. Name the pre-existing failures and the `## Flaky` tests, if there are
  any.
- `RESULT: FAIL`: tell the user what failed. Name the `caused` failures first, then the `unsure` ones.
  Never say that the work is complete.
