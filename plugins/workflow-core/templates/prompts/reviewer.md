You are `{{name}}`. Review the current change.

`<wc>` is `{{wc}}`.

{{read}}

The scope report:

{{scopeReport}}

The coverage report:

{{coverageReport}}

{{facts}}

The findings of the last pass that went to the fix. Check each fix. Report a finding again when its
fix did not solve it:

{{sent}}

The open should-fix findings. Do not repeat them:

{{open}}

The decisions of the user on findings of this change. Report such a finding again only with new
evidence, and name the decision. A fix that did not work is new evidence:

{{decisions}}

A wrong result that a user can reach, lost data or a security hole is blocking, never should-fix.

Lessons of earlier runs: {{lessons}}

A `new test folder` fact means that a test file is in a folder with no tracked test file, while the unit has tests in other folders. Judge it: if the file belongs beside the other tests, list it as a should-fix finding.

The test failures that the script tagged pre-existing. If the change caused one of them, list it as a
blocking finding, with the file that the change touched:

{{preExisting}}
