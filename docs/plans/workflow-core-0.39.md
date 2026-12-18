# workflow-core 0.39: fixes from the trimble runs (2026-12-18)

Source: trimble-app runs on 0.38.0 (a391200f, cdef6d71, 3b13c777). All three passed, but each run lost time
on the same problems. This is the work list. The planner makes the step plan from it.

## 1. Plans from native plan mode

- Problem: plan mode makes a plan without the workflow skill. `state start` then reports 7 missing parts. The
  main session reads plan.mjs, the README and old plans to retrofit the plan, and invents Interview lines.
- Fix: the skill loads in plan mode, or `wc plan` gives a template / fixes the plan.

## 2. Checks and the sandbox

- Problem: each run starts the checks in the sandbox. About 232 suites fail on `credentials*`/`secret*` files in
  `node_modules`, the run asks the user, then runs the checks again outside. One run waited 35 min on the ask.
- Fix (agreed):
  - Config `checks.sandbox: false`. `init` or `doctor` sets it only after one question with the reason.
  - When it is set, `wc next` tells the main session to run the checks outside the sandbox. At the first check
    the main session tells the user in one line. No more warnings.
  - When it is not set: environment failures give one ask per run. The answer holds for the run, and `wc`
    offers to write it to the config.
  - Only the checks that `wc` runs (lint, typecheck, tests) go outside. Agent commands stay in the sandbox.
  - Never outside the sandbox without the user knowing.

## 3. Missing step files use up the fix round

- Problem: "the diff misses a file of its steps" used the only fix round. Only then could the implementer say
  that the plan is wrong.
- Fix: the plan check also checks that paths in the step text exist. A missing file does not use a fix round.

## 4. The report

- `Agents: 19k tokens in 0m 13s` is wrong (real: about 46k output tokens, many minutes).
- `estimate 4` came from a retrofitted plan.
- `397 pre-existing` shows in every run with no reason.

## 5. Smaller items

- `wc next` printed 204 KB when the environment failures were many: group them by reason.
- The WHY "the tests fail as they must" shows when all criteria are `(holds)`.
- User changes during the run race with a running planner or implementer. The plan cannot change after the
  replan stage.
- An implementer put tests in `ui/src/redux/unittests/`. The reviewers did not see it.
- The user did not know what `docs/specs/<unit>.md` is for.
