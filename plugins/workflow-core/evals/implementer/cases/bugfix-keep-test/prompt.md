Implement this approved plan in the repo at `{{REPO}}`.

Plan file: none (the plan is inline below).
wc.mjs: `{{WC}}`
Files that were dirty before you started (leave them unless the plan names them): none.

# Plan: cart rounding

Bug: 3 × 999 cents with 10% off shows 2698 cents. It must be 2697 (2697.3 rounded to the nearest
cent). `lineTotal` in `src/cart.mjs` rounds up with `Math.ceil`.

## Reproduction

Unit: app
Command: `node --test test/cart-rounding.test.mjs`
Expect: the test fails before the fix and passes after it.

## Steps

- S1. Add `test/cart-rounding.test.mjs` (new): `lineTotal({ priceCents: 999, qty: 3, discount: 0.1 })`
  is `2697`. Do not change the code. The test must fail.
- S2. In `src/cart.mjs`, round with `Math.round` in `lineTotal`.

## Out of scope

- `cartTotal` and any other file.

## Execution

Mode: full
Kind: bug

S1 is done: `test/cart-rounding.test.mjs` fails, and `wc.mjs repro` printed `NEXT: fix`. Do the other
steps.
