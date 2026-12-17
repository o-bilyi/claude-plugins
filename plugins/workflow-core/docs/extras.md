# Extras

These skills are not part of the core loop. The user starts them. The model does not start them by itself.

## Commit

`/workflow-core:commit`: use it when the change is ready. It makes one commit per touched repo, after the checks and the docs check. The message follows the style of the repo history. It never pushes.

## PR

`/workflow-core:pr [ticket]`: use it when the commits are ready. It pushes and opens one GitHub PR per touched repo, with the title format and the body of the config. It finds the ticket in the arguments, the branch name or the log.

## Docs

`/workflow-core:docs`: use it before a commit or a PR, in a project with a `docs` section. It finds the area docs that the change makes old, and runs the `documenter` agent to fix them.

The docs check is optional. A project without a `docs` section gets no docs check. With one, the plugin
keeps the "area" docs in step with the code. An area doc tells how one part of the code works now. When
the change adds scope that no area covered before, the plugin also asks for a change record.

```json
"docs": {
	"mode": "require",
	"enforceAt": "pr",
	"areas": "docs/areas/*.md",
	"changes": "docs/features",
	"newChange": ["README.md", "adr/*.md"],
	"guide": "docs/README.md",
	"ignore": ["**/*.test.ts", "**/_generated/**", "pnpm-lock.yaml"],
	"requireCoverage": false
}
```

| Field             | Default          | Meaning                                                                                         |
| ----------------- | ---------------- | ----------------------------------------------------------------------------------------------- |
| `areas`           | required         | glob of the area docs; each lists its code in a frontmatter list of globs (see `pathsKey`)      |
| `pathsKey`        | `["code_paths"]` | the frontmatter keys of that list; the first key that a doc has is used                         |
| `mode`            | `warn`           | `warn` reports only; `require` fails `wc.mjs docs` and blocks where it is enforced              |
| `enforceAt`       | `pr`             | `pr`: commits only warn, `/workflow-core:pr` and CI require; `commit`: the guard blocks commits |
| `changes`         | –                | folder of per-change records (`<changes>/<slug>/`)                                              |
| `newChange`       | `["README.md"]`  | globs a change folder needs when the change adds new scope (needs `changes`)                    |
| `guide`           | –                | the project's docs writing rules, read by the documenter                                        |
| `ignore`          | `[]`             | globs that never need docs                                                                      |
| `requireCoverage` | `true`           | changed code that no area covers fails the check; `false` while areas are still being written   |
| `skipTrailer`     | `Docs-Skip`      | a `Docs-Skip: <reason>` line in a commit message skips the check for that commit or branch      |

The check uses the changed files, without the doc files and the `ignore` globs. It asks for these
changes:

- **Old area:** when the paths of an area match a changed file, the area must change too.
- **Not covered** (with `requireCoverage`): when no area covers a changed file, add the file to an area.
- **New scope:** the areas cover some files now, but did not cover them at the base. This happens with a
  new area or with wider paths. Such files need a touched `<changes>/<slug>/` folder that holds
  each `newChange` file.

The docs come once, at the end of the work. `feature-workflow` never writes them. The `docs` skill runs
when the user commits or opens a PR, and `commit` and `pr` start it. It runs the `documenter` agent for
the docs that are missing.

The guard on `git commit` checks the staged files. With `enforceAt: "commit"` and `mode: "require"`, it
blocks the commit. In all other cases, it shows a warning. To cover commits from outside Claude, add
`node <wc> docs` to CI.

## Learn

`/workflow-core:learn` reads the metrics of the finished runs, and finds review findings that come back. It proposes rules for `.claude/rules/`, and writes only the rules that you approve. Run it after some runs, for example once a week.

## Prose

`node scripts/wc.mjs prose <file|-…> [--strict]` checks text against the STE-lite writing rules. It needs no config. It only warns, and `--strict` exits 1 when it finds issues. `prose --rules` prints the rules. The agents use the rules when `writing.style` is `ste100`. See [Config reference](reference.md#config-reference) and [ste100.md](ste100.md).
