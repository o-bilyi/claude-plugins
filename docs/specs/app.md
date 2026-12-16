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
