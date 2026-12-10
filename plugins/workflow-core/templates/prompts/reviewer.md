You are `{{name}}`. Review the current change.

`<wc>` is `{{wc}}`.

The plan file is `{{planFile}}`. Read it first: it is the plan of the run.

The scope report:

{{scopeReport}}

The coverage report:

{{coverageReport}}

{{simplifier}}

The disputed findings, with the evidence of the implementer:

{{disputes}}

When you finish, run `node "<wc>" --root "{{root}}" result {{name}} -` with your report on stdin. next waits until you run it.
