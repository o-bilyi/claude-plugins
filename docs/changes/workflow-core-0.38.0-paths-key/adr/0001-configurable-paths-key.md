# ADR 0001: Configurable paths key for area docs

## Status

Accepted (workflow-core 0.38.0).

## Context

`parseCodePaths` in `scripts/lib/docs.mjs` read only `code_paths:`. The planner repo keeps its area docs in `.claude/rules/*.md`. Those files use `paths:`. Every rule returned `[]`, and the docs check gave no warning. Planner copied each `paths:` list into `code_paths:` to work around this. Other repos (trimble-app, sceno) use `code_paths` in `docs/areas/*.md`. During a migration, the base branch and the current branch can use different keys.

## Options

1. **Hardcode both keys, `code_paths` and `paths`.** Simple. But it fixes only this case, and a third
   naming scheme needs a new release.
2. **A configurable list of keys; the first key that the doc has wins.** Fits any repo. The result is the
   same for the base doc and the current doc.
3. **A configurable list of keys; merge the lists of all keys that the doc has.** A doc with both keys
   gets the union. The base and the current doc can then differ in surprising ways. A stale duplicate
   list keeps old paths alive.
4. **Keep the planner workaround (duplicate lists).** No code change. But the two lists drift apart, and
   every new repo must do the same.

## Decision

Choose option 2. Add `docs.pathsKey`: a string or a non-empty array, normalized to an array, default `["code_paths"]`. The first key that the doc has wins. Use the same keys for `currentAreas` and for the base snapshot `areasAt`. If the base used other keys, every covered file would look like new scope.

Related choices:

- A scalar value is one glob. Inline lists split on commas outside `{}`.
- `globToRegExp` supports `{a,b}` without nesting. `staticPrefix` stops at a segment with `{`.
- `doctor` warns for each area doc with none of the keys.

## Consequences

- Existing repos work unchanged, because the default is `["code_paths"]`.
- Planner sets `["code_paths", "paths"]`, then removes its duplicate lists. It keeps `code_paths` first until the base branch has no duplicates.
- A doc with two keys uses only the first. A user who expects a merge gets no warning for the second key.
- Brace globs also apply to `protectedPaths`. Nested braces are not supported.
- The key name must match `^[A-Za-z_][\w-]*$`. Config validation rejects other values.
