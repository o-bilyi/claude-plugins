---
name: bugfix
description: Bug fix mode of the feature workflow - a test that shows the bug comes first, and the script checks that it fails before the fix and passes after it. Use when the user types /workflow-core:bugfix or asks to fix a bug.
---

# Bug fix

Read `${CLAUDE_PLUGIN_ROOT}/skills/feature-workflow/SKILL.md` and follow it for a bug fix. Select quick
mode or full mode by the rules of step 0.

`<wc>` below is `${CLAUDE_PLUGIN_ROOT}/scripts/wc.mjs`.

1. **Plan.** Find the steps that show the bug, the expected and the actual result, and the unit.
   - Interview: the plan has an `## Interview` part. Quick mode needs `Why:`. Full mode also needs
     `Approach:` and `Q:` lines.
   - Kind: `Kind: bug` in the `## Execution` section.
   - Reproduction: a `## Reproduction` part with the unit and the command that runs the test of S1. S1
     adds that test and changes no product code.
   - Root cause: a `## Root cause` part with `Cause:` and `Evidence: <path>:<line>`, or `Hypothesis:`.
2. **Show the bug.** After preflight, the implementer does only S1. `node "<wc>" repro` must print
   `NEXT: fix`. `repro` also checks the `Expect:` text and rejects a load error. When the test fails for
   another reason, it prints `REPRO: wrong-failure` and `NEXT: fix`: send the output to the implementer.
   When it prints `NEXT: ask`, the test does not show the bug: ask the user. With a
   hypothesis, send the implementer a prompt to check the hypothesis only and to change no code, and
   record the result with `node "<wc>" state cause confirmed|refuted -`. `refuted` prints
   `NEXT: ask`: ask the user. When the user decides to continue, record the decision with
   `state note -`. Then run `state cause confirmed -` with the evidence that the user gave, and send
   the prompt for the other steps. The last `state cause` is the one that counts.
3. **Fix.** After `state cause confirmed`, send the prompt for the other steps. After each tester `RESULT: PASS`, `node "<wc>" repro`
   must print `REPRO: fixed`.
4. **Do not weaken the test.** When the test fails, `repro` saves a snapshot of the work tree in
   `refs/workflow-core/repro`. After the fix, `repro` runs the current test on a temporary copy of the
   snapshot. The test must still fail there, and then pass on the real tree. The test can change when
   it still fails without the code. When it passes without the code, `repro` prints `NEXT: ask` with
   the diff of the test files. It also prints `NEXT: ask` when the copy cannot run and a test file
   changed. Ask the user if the change is correct. After the user accepts it, record the decision
   with `state note -`, and run `node "<wc>" repro --accept`. It records the new hashes and does not
   run the test. Then run `repro` again. After `--accept`, only the hashes guard the files.

When no test can show the bug, the plan has a `Manual:` line. Then ask the user to do the steps before
the fix and after it.
