Review the current change in the repo at `{{REPO}}`.

wc.mjs: `{{WC}}`

The project has no workflow config. The change is the uncommitted work in that repo.

# Plan: count the quantities

Context: `handleOrder` is the only caller of `itemCount`. It runs `validateOrder` on each request first.

- S1. In `src/count.mjs`, `itemCount(order)` adds the `qty` of each item, not the number of items.
- S2. Add `test/count.test.mjs` (new) with a test for A1.

Acceptance criteria:

- A1: two items with `qty` 2 and 3 → `5`.

Size estimate: about 5 lines.
