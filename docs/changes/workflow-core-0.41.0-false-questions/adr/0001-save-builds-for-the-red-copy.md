# ADR 0001: Save the builds for the copy of `red`

## Status

Accepted (workflow-core 0.41.0).

## Context

`red` replays the tests in a copy of an earlier commit. Before 0.41.0, `withCopy` in `scripts/lib/replay.mjs` linked each `node_modules` folder of the real tree. The workspace links in these folders led to the real packages and their new `dist`. A rebuilt package thus gave a false `passes without the code`.

## Options

1. **Link the real packages.** No new code. The false question stays.
2. **Build in the copy.** The copy gets the builds of its own code. The script must run the build of the project there.
3. **Save the builds.** The script saves the builds at the time of the snapshot, and gives them to the copy.

## Decision

Choose option 3. The saved builds are what the tests saw at that moment, also when a build was old.

- `saveBuilds` copies each ignored folder of the workspace packages that a `node_modules` folder links to. It does not copy dependency folders or single ignored files, so an `.env` file stays out.
- `snapshotRepos` saves them with each snapshot except `review`. `runRed` saves them with the red snapshot.
- `withCopy` links each workspace package to its place in the copy, and then copies the saved builds there.

## Consequences

- The builds use disk space while the run is open. On APFS, the copies share their blocks. The report and `clearRun` delete them.
- A test that imports a build that the script did not save cannot load in the copy.
- If a copy of the builds fails, `saveBuilds` deletes the folder and writes one line to stderr. The copy then links the real packages, and the false question can come back.
- The copies for the reference of a check still link the real packages.
