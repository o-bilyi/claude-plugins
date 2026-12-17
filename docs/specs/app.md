# Spec: app

### S1 A repo has `main`, and `qa` with 2 commits that are not in `main`. The config sets `prTarget: qa`. Branch `feat` forks from `qa` and commits `f.ts`. `touched --since-base` gives only `f.ts`, not the 2 `qa` files. `mergeBase(repo)` gives the fork point of `feat` from `qa`.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A1 since-base gives only the files of the branch since prTarget"
Run: e74fea6a, 2026-12-16

### S2 (holds): The same repo with no `prTarget` diffs against the base branch, as today.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A2 a repo with no prTarget diffs against the base branch"
Run: e74fea6a, 2026-12-16

### S3 `buildModel` sets `sinceBase` to `prTarget` when it is set, and to `baseBranch` when it is not. `units` prints `since-base qa` on the repo line.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A3 the repo has a sinceBase field equal to prTarget"
Run: e74fea6a, 2026-12-16

### S4 In the repo of A1, a `qa` commit before the fork of `feat` has the docs skip trailer. `branchSkip` gives null, because the commit is not in `feat` since `qa`.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A4 branchSkip ignores a trailer of prTarget before the fork"
Run: e74fea6a, 2026-12-16

### S5 With `prTarget: nope` and no `nope` ref, `doctor` prints `PR target nope not found`. With no `prTarget`, `doctor` prints no PR target problem.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A5 doctor reports the missing PR target"
Run: e74fea6a, 2026-12-16

### S6 `dependencyError` on the Jest `aws-sdk` block (Cannot find module './credentials' from 'node_modules/s3/node_modules/aws-sdk/lib/core.js', bare `Require stack:` lines) gives `environment: aws-sdk cannot load ./credentials ...`.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A6 the Jest aws-sdk block is an environment failure"
Run: e74fea6a, 2026-12-16

### S7 `dependencyError` on the Jest okta block gives `environment: @okta/okta-sdk-nodejs cannot load ../models/APIServiceIntegrationInstanceSecret ...`. `tagFailures` tags its spec `environment`, also when the spec imports a touched file.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A7 the Jest okta block is an environment failure of @okta/okta-sdk-nodejs"
Run: e74fea6a, 2026-12-16

### S8 (holds): The Vitest and ESLint format `Require stack:` then `- /abs/node_modules/prop-types/factoryWithTypeCheckers.js` still gives `prop-types`.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A8 the Vitest and ESLint Require stack format still gives prop-types"
Run: e74fea6a, 2026-12-16

### S9 Vitest output with headers ` FAIL  a.test.tsx [ a.test.tsx ]`, ` FAIL  b.test.tsx [ b.test.tsx ]` and ` FAIL  c.test.tsx [ c.test.tsx ]`, then one `Error: Cannot find module './lib/ReactPropTypesSecret'` block. `tagFailures` tags all 3 specs `environment` with the `prop-types` reason.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A9 each Vitest header spec takes the shared error block"
Run: e74fea6a, 2026-12-16

### S10 `renderReport` with 35 `environment` failures of unit `ui`, check `test` and the same reason gives one failure line. It has `35 specs`, the reason, 3 spec names and `and 32 more`. `testerResult(summary).failures` still has 35 items.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A10 35 failures with the same reason give one line"
Run: e74fea6a, 2026-12-16

### S11 `renderReport` with 2 `caused` failures with the same reason gives 2 lines. 1 `unsure` failure gives the line of today.

Test: plugins/workflow-core/tests/v0361-fixes.test.mjs › "A11 caused failures keep one line each"
Run: e74fea6a, 2026-12-16

### S12 A valid `REVIEW: CLEAN` report at the `SubagentHandback` hook of an awaited reviewer prints `permissionDecision: "allow"` and `updatedInput`. Its `message` has `REVIEW: CLEAN`, ends with `Full report: <path>`, and has 4 lines or fewer. The other keys of `tool_input` stay.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A1: a valid report is allowed with a short updatedInput message"
Run: 555a980e, 2026-12-17

### S13 The file at that path holds the full report, word for word. A second report of the same agent goes to a new file, and the first file stays.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A2: the report file holds the full report; a second report goes to a new file"
Run: 555a980e, 2026-12-17

### S14 The summary of an implementer report with 3 steps, a `Stop: plan change — x` line and 2 uncertainties has `3 steps`, the `Stop:` line and `2 uncertainties`. The summary of a `REVIEW: BLOCKING (1)` report with B1 and F1 has `B1` and `F1`.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A3: the summary has the counts, the Stop line and the finding IDs"
Run: 555a980e, 2026-12-17

### S15 The hook denies a bad report as before, and writes no file to the reports folder (new). A planner hand-back gives no output.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A4: a bad report is denied with no file; a planner hand-back gives no output"
Run: 555a980e, 2026-12-17

### S16 `wc.mjs result reviewer -` with a valid report prints `Recorded the result of reviewer. Full report: <path>`, and the file exists.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A5: result prints the report path, and the file exists"
Run: 555a980e, 2026-12-17

### S17 `wc.mjs cost <fixture>/main.jsonl --json` gives the rows `main` and `x1-name` (the `name` of the meta file). It counts a repeated `message.id` once. Weighted = input + 1.25 × cache write + 0.1 × cache read + 5 × output. The shares add up to 100.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A6: rows for main and the named subagent, weighted and shares"
Run: 555a980e, 2026-12-17

### S18 `wc.mjs cost` without a file, with `HOME` set to a temp dir, reads the newest `.jsonl` of the project dir. `wc.mjs cost missing.jsonl` exits 2. Both work without `.claude/workflow.config.json`.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A7: without a file it reads the newest transcript of the project; a missing file exits 2"
Run: 555a980e, 2026-12-17

### S19 `skills/feature-workflow/SKILL.md` has the rule that the main session does not read code or the `Full report` file, and gives requests to `workflow-core:reviewer` or the planner. `skills/docs/SKILL.md` starts `workflow-core:documenter` when `get docs` exits 1. The STE prose test passes for both.

Test: plugins/workflow-core/tests/v0370-fixes.test.mjs › "A8: the skills have the rules, and the prose is STE"
Run: 555a980e, 2026-12-17
