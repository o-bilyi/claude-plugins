# ADR 0001: Narrow later review passes

## Status

Accepted (workflow-core 0.40.0).

## Context

The review loop of a run often took many rounds. In the planner repo, the median was 6 and the worst was 33. Before 0.40.0, `reviewRead` in `scripts/lib/next-review.mjs` gave each pass the same text. It named the plan, or in an item run the diff since the start of the item. The goal is fewer rounds, and the run must still find blocking bugs.

## Options

1. **Lower `process.maxRounds`.** No code change. A run ends earlier, but the reviewers still repeat
   findings.
2. **Script and prompts.** The script saves the code at each review pass. A later pass gets only the
   diff of the fix, the earlier findings and the decisions of the user.

## Decision

Choose option 2.

- `startReview` makes a snapshot of each repo (`refs/workflow-core/<runId>/review`).
- A later pass of an item gets the diff from the snapshot of the last pass. It gets the findings that went to the fix, the open should-fix findings and the decisions of the user.
- A later pass keeps the general reviewer. It also keeps each reviewer whose paths match a file of the fix, or whose finding went to the fix.
- The pass that changes a quick run to full mode keeps each matched reviewer. Each project reviewer reads the change for the first time there, so it gets the diff of the first pass.

## Consequences

- The prompt tells a later reviewer not to repeat an open should-fix finding. A skipped finding needs new evidence to come back.
- A later pass reviews only the fix and what it affects. It does not ask the reviewer to read the rest of the change again.
- The reviewers depend on the text that the script gives them. In a run with no items, the diff does not show the earlier changes of dirty files. The first pass thus names these files.
- If a snapshot is missing, the prompt has no diff between two commits. It names the plan, or the diff since the start of the item.
- The script does not match old findings with new ones. An open finding that a later fix solves by accident stays in the report.
