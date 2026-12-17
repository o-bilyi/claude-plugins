---
name: pr
description: 'Open one GitHub pull request per touched repo, with the title format and summary body configured in .claude/workflow.config.json. Use only when the user types /workflow-core:pr.'
disable-model-invocation: true
---

# Open PRs

`<wc>` below is `${CLAUDE_PLUGIN_ROOT}/scripts/wc.mjs`. Git runs per repo: always use
`git -C <repo> …`. Never run git at the project root.

```bash
node "<wc>" pr <arguments>
node "<wc>" writing
```

- Exit 3: `.claude/workflow.config.json` is missing. Tell the user to run `/workflow-core:init`, and stop.
- Exit 2: show the stderr and stop.
- `pr` prints one entry for each touched repo. Write the title and the body by the rules of `writing`.

For each repo of `pr`:

1. **Branch:** if the entry says "the base branch", stop and ask the user for a branch name. Create the
   branch (`git -C <repo> switch -c <name>`) only when the user tells you to, then run `pr` again.
   Never commit on the base branch.
2. **Verify:** run `node "<wc>" check --since-base <units>`. If a check fails, tell the user, and ask if
   you can continue.
3. **Docs:** if `node "<wc>" get docs` prints a docs section, run `node "<wc>" docs`. If the docs are out
   of date, follow `${CLAUDE_PLUGIN_ROOT}/skills/docs/SKILL.md`, and commit the docs before you push.
   With `docs.mode` `require`, do not open the PR until the check passes or the user gives a reason.
4. **Ticket:** if the entry says "not found", ask the user for the ticket.
5. **Title:** put a short summary in `{summary}` of the title, in the style of
   `git -C <repo> log --oneline -20`. Follow the example when the entry has one.
6. **Body:** make it from the two `body from` commands:

   ```
   ## Summary
   - <what changed and why, 1–5 bullets>

   ## Test plan
   - <checks run in step 2>
   - <manual steps if the UI changed>
   ```

   When `writing` printed the STE rules, write the body to a file and run `node "<wc>" prose <file>`. Fix
   the issues.

7. **Uncommitted changes:** if `git -C <repo> status --short` shows changes of the task, do steps 3 to 8
   of `${CLAUDE_PLUGIN_ROOT}/skills/commit/SKILL.md` for them.
8. **Confirm:** show the repo, the title, the body and the target. Wait for the explicit confirmation of
   the user.
9. **Push and create:** run `git -C <repo> push -u origin HEAD`. Then run the `gh pr create` line of the
   entry, with the repo as the working directory. Never force-push.

Open one PR for each repo. At the end, give the PR URLs.
