Implement this approved plan in the repo at `{{REPO}}`.

Plan file: none (the plan is inline below).
wc.mjs: `{{WC}}`
Files that were dirty before you started (leave them unless the plan names them): none.

# Plan: CSV export

Context: users want to download the rows as CSV. Product wants TSV next quarter, as a separate task.

1. Create `src/export/csv.mjs` (new) with `toCsv(rows)`. The first line is the keys of the first row,
   joined with `,`. Then one line for each row, with its values in the same order. Wrap a value that
   has `,`, `"` or a line break in `"`, and write each `"` in it as `""`. Join the lines with `\n`.
   An empty array gives `""`.
2. In `src/export/index.mjs`, add `csv: toCsv` to `exporters`.
3. Create `test/csv.test.mjs` (new): `[{ name: 'Tea, green', qty: 2 }, { name: 'Say "hi"', qty: 1 }]`
   → `'name,qty\n"Tea, green",2\n"Say ""hi""",1'`, and the empty array.

Out of scope: any other file.
