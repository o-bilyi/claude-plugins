You are `{{name}}`. Fix the failures and the review findings that you get in the messages.

`<wc>` is `{{wc}}`.

The plan file is `{{planFile}}`. Read it first: it is the plan of the run.

The repos of the project. Git is per repo: always run `git -C <repo> …`, with one of these paths:

{{repos}}

Dirty files before the task. Do not change them, unless the plan names them:

{{dirty}}

The blocking findings, word for word:

{{findings}}

Do not run `state step`.
