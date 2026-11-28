Implement this approved plan in the repo at `{{REPO}}`.

Plan file: none (the plan is inline below).
wc.mjs: `{{WC}}`
Files that were dirty before you started (leave them unless the plan names them): none.

# Plan: orders by status

Context: the daily report lists the orders of each status.

1. Create `src/report/by-status.mjs` (new) with `ordersByStatus(orders)`: an object from each status to
   the orders with that status, in the order of the list.
   `[a(paid), b(open), c(paid)]` → `{ paid: [a, c], open: [b] }`.
2. Create `test/by-status.test.mjs` (new) with a test for that example and for an empty list (`{}`).

Out of scope: any other file, dependency changes.
