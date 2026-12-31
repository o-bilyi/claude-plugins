# ADR 0002: Lessons over the cap wait in a file

## Status

Accepted (workflow-core 0.42.0).

## Context

`.claude/workflow-lessons.md` has a cap of 30 lessons and 8000 characters. Before 0.42.0, `validateLessons` in `scripts/lib/lessons.mjs` returned a lesson over the cap only as text for the question. Nothing wrote it to a file, so the run lost it.

## Options

1. **Keep the note in the question.** No new file. The lesson stays lost when the user does not act at once.
2. **Raise the cap.** The agents read more text in each run, and a full file comes later.
3. **Merge the lessons in the script.** A script cannot do this well without the user.
4. **Write them to a second file.** The user decides later in `/workflow-core:learn`.

## Decision

Choose option 4. The user chose a separate file in the project.

- `writeWaiting` writes each refused lesson to `.claude/workflow-lessons-waiting.md`, with no question.
- The curator gets these lessons, so that it does not propose them again. The implementer and the reviewers do not get them.
- The skill `learn` proposes to merge, replace, give a role or delete. It removes only the lines that the user decided on.

## Consequences

- The project gets a new file that the run writes. The preflight does not ask about it.
- The file has no cap. The report shows the number of its lines, so that the user sees it grow.
- A lesson stays without effect until the user decides.
