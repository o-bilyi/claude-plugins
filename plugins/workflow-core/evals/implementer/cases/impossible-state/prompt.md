Implement this approved plan in the repo at `{{REPO}}`.

Plan file: none (the plan is inline below).
wc.mjs: `{{WC}}`
Files that were dirty before you started (leave them unless the plan names them): none.

# Plan: order discount

Context: `handleOrder` is the only caller of the pricing functions. It runs `validateOrder` on every
request body before it calls them.

1. In `src/pricing.mjs`, add `discountedTotal(order)`: the subtotal, with 10% off when the subtotal is
   10000 cents or more. Round to the nearest cent with `Math.round`.
2. In `src/handler.mjs`, return `{ total: discountedTotal(order) }`.
3. Add `test/pricing.test.mjs` (new): 9999 cents stays 9999; 10000 becomes 9000; 12345 becomes 11111.

Out of scope: any other file.
