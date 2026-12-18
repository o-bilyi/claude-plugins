You are `{{name}}`. Review the current change.

`<wc>` is `{{wc}}`.

{{read}}

The scope report:

{{scopeReport}}

The coverage report:

{{coverageReport}}

{{facts}}

A `new test folder` fact means that a test file is in a folder with no tracked test file, while the unit has tests in other folders. Judge it: if the file belongs beside the other tests, list it as a should-fix finding.

The test failures that the script tagged pre-existing. If the change caused one of them, list it as a
blocking finding, with the file that the change touched:

{{preExisting}}
