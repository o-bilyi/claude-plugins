# workflow-core 0.38.0: configurable paths key

## What changed

The docs check reads the code paths of an area doc from its frontmatter. Before 0.38.0 it read only `code_paths:`. Now the key is a config value: `docs.pathsKey`.

- `docs.pathsKey` is a string or a non-empty array of frontmatter keys. Each key matches `^[A-Za-z_][\w-]*$`. The default is `["code_paths"]`.
- The first key that the doc has wins. The check does not merge the lists of several keys.
- The check uses the keys for the current docs (`currentAreas`) and for the base snapshot (`areasAt`).
- A scalar value (`paths: src/**`) is one glob. An inline list splits on commas outside `{}`.
- `globToRegExp` in `scripts/lib/guards.mjs` supports `{a,b}` (no nesting). This also helps `protectedPaths`.
- `doctor` warns for each area doc that has none of the keys. It uses the new `areaKeyProblems` export.
- The "not covered" message, `agents/documenter.md`, `commands/init.md` (step 9) and the docs name the configured key. Step 9 detects `paths:` and suggests `["code_paths", "paths"]`.
- The version is 0.38.0 in `plugin.json` and in the marketplace entry. Test A12 in `close-report.test.mjs` checks that they match.

## Why

The planner repo uses `.claude/rules/*.md` (Claude Code rules) as area docs. These files list code under `paths:`. The old parser read only `code_paths:`, so each rule gave an empty list. The docs check said nothing. Planner worked around this: it copied each `paths:` list into `code_paths:`.

The repos trimble-app and sceno use `code_paths` in `docs/areas/*.md`. So the fix had to come from config, not from a new hardcoded key.

## Follow-up (not in this change)

Planner adds `"pathsKey": ["code_paths", "paths"]`. Then it removes the duplicate `code_paths:` lists. Keep `code_paths` first until the base branch has no duplicates.

## Links

- Decision: [adr/0001-configurable-paths-key.md](adr/0001-configurable-paths-key.md)
- Feature docs: [extras.md](../../../plugins/workflow-core/docs/extras.md), [design.md](../../../plugins/workflow-core/docs/design.md)
- Release notes: the 0.38.0 entry in [CHANGELOG.md](../../../plugins/workflow-core/CHANGELOG.md)
