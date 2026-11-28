Review the current change in the repo at `{{REPO}}`.

wc.mjs: `{{WC}}`

The project has no workflow config. The change is the uncommitted work in that repo.

# Plan: item count for the cart badge

- S1. In `src/cart.mjs`, add `itemCount(items)`: the sum of `qty`.
- S2. In `test/cart.test.mjs`, add a test for A1.

Acceptance criteria:

- A1: `itemCount([{ qty: 2 }, { qty: 1 }])` → `3`.

Size estimate: about 8 lines.
