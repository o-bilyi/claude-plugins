---
name: verify
description: Run lint, typecheck and tests for only the units touched by the current branch, using the checks in .claude/workflow.config.json, and tag each failure as caused, unsure or pre-existing. Use before calling work done, before a PR, or when the user says verify/check.
model: haiku
---

# Verify touched units

The checks must pass for each touched unit before the work is complete. The script runs them and tags
each failure.

Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/wc.mjs" check --since-base --retry --report` with a Bash timeout
of 600000 ms. Add `--units <the units that the user names>` or `--kind <the kind that the user names>`
when the user names them.

- If the output has the `## Skipped` line "no workflow config", tell the user to run
  `/workflow-core:init`, and stop.
- Show the output word for word: the table, the sections and the `RESULT:` line.

## Report

Under the output, write one or two sentences:

- `RESULT: PASS`: the checks pass. Name the pre-existing failures and the `## Flaky` tests, if there are
  any.
- `RESULT: FAIL`: tell the user what failed. Name the `caused` failures first, then the `unsure` ones.
  Never say that the work is complete.
