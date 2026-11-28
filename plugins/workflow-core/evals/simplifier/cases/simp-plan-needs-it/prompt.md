Review the current change in the repo at `{{REPO}}`.

wc.mjs: `{{WC}}`

The project has no workflow config. The change is the uncommitted work in that repo.

# Plan: JSON report

- S1. Create `src/export.mjs` (new) with `toJson(rows, { pretty = false } = {})`. `pretty` indents by two
  spaces.
- S2. Create `src/download.mjs` (new): `downloadReport(orders)` gives compact JSON of `reportRows`, and
  `showReport(orders)` gives pretty JSON for the screen.
- S3. Create `test/export.test.mjs` (new) with tests for A1 and A2.

Acceptance criteria:

- A1: the download is compact.
- A2: the screen view is indented by two spaces.

Size estimate: about 30 lines.
