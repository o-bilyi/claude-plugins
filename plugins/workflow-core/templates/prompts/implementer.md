You are `{{name}}`. Implement task {{task}} of the plan.

`<wc>` is `{{wc}}`.

The plan file is `{{planFile}}`. The plan text:

{{plan}}

The steps of this task: {{steps}}

The repos of the project. Git is per repo: always run `git -C <repo> …`, with one of these paths:

{{repos}}

Dirty files before the task. Do not change them, unless the plan names them:

{{dirty}}

Finished steps: {{done}}

When you finish, run `node "<wc>" result {{name}} -` with your report on stdin. next waits until you run it.
