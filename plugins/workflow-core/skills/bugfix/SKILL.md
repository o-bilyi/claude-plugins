---
name: bugfix
description: Bug fix mode of the feature workflow - a test that shows the bug comes first, and the script checks that it fails before the fix and passes after it. Use when the user types /workflow-core:bugfix or asks to fix a bug.
---

# Bug fix

Read `${CLAUDE_PLUGIN_ROOT}/skills/feature-workflow/SKILL.md` and follow it for a bug fix. Select quick
mode or full mode by the rules of step 0. A bug run is a tests-first run. The implementer runs `red` in the tests
stage, and `next` runs it again only when the recorded red does not hold. It checks that the test fails
before the fix and passes after it, and that the test does not become weaker.

Find the steps that show the bug, the expected and the actual result, and the unit. The bug plan is a
tests-first plan with these parts:

- `## Interview`: quick mode needs `Why:`. Full mode also needs `Approach:` and `Q:` lines.
- `Kind: bug` in the `## Execution` section.
- `## Tests first`: the criteria of the bug, each with `Expect:`. A criterion that only a person can
  check has "(manual)".
- S1 is the test only. It changes no product code. Each step has a `Files:` line. Write no `## Tasks`
  part and no `Steps:` line.
- `## Root cause`: `Cause:` and `Evidence: <path>:<line>`, or `Hypothesis:`.
