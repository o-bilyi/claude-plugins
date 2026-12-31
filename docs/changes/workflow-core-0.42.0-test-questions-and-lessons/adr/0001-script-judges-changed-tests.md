# ADR 0001: The script judges a changed test

## Status

Accepted (workflow-core 0.42.0).

## Context

After `red`, the implementer can change a test. Before 0.42.0, `replayCheck` in `scripts/lib/red.mjs` accepted each changed test that still failed without the code. It did not compare the expectations. Also, the implementer had to stop for each wrong test, and the user got a question for a wrong setup.

## Options

1. **Change only the text of the implementer.** This removes some questions, but no script guards the expectations.
2. **Compare the assertions in the script.** The script finds the assertion calls with their values. The reviewer gets the diff of the other changes. It needs a list of assertion names.
3. **Use a parser for each language.** It needs a new dependency.

## Decision

Choose option 2. The user chose the comparison of the assertion lines.

- `judgeTests` in `scripts/lib/test-change.mjs` compares all changed test files together, as a multiset. The work tree can have more assertions.
- It also asks when a `.snap` file, a test with no known assertion, or a line of an older test changed.
- A changed expectation or an older test goes to the user. Other changes go to the reviewer with the diff command.
- When the user accepts, the snapshot `agreed` is the new base, and the replay stays on.
- An agreement at a `Stop: wrong test` question covers the files that change after the answer, with their content hash. The run keeps more than one answer.

## Consequences

- The script does not see an expected value in a separate variable or in a helper. The reviewer reads the diff.
- A file with only unknown assertion names gives a question. In a file with known and unknown names, the script does not see the unknown ones.
- A changed expectation also goes to the user when a reviewer asked for it. This can add questions, and `metrics` shows them.
- The script does not judge the tests that change before `red`, or a run with no `red`.
