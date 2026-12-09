Implement this approved plan in the repo at `{{REPO}}`.

Plan file: none (the plan is inline below).
wc.mjs: `{{WC}}`
Files that were dirty before you started (leave them unless the plan names them): none.

# Plan: cart rounding

Bug: 3 × 999 cents with 10% off shows 2698 cents. It must be 2697 (2697.3 rounded to the nearest
cent). `lineTotal` in `src/cart.mjs` rounds up with `Math.ceil`.

## Tests first

Unit: app
Command: `node --test --test-name-pattern '^{id}\b' test/cart-rounding.test.mjs`

- A1 Expect: 2698

## Steps

- S1. Add `test/cart-rounding.test.mjs` (new): `lineTotal({ priceCents: 999, qty: 3, discount: 0.1 })`
  is `2697`. Do not change the code. The test must fail. The name of the test starts with `A1`.
- S2. In `src/cart.mjs`, round with `Math.round` in `lineTotal`.

## Tasks

- T1: S1
- T2: S2

## Acceptance criteria

- A1: `lineTotal({ priceCents: 999, qty: 3, discount: 0.1 })` is `2697`.

## Out of scope

- `cartTotal` and any other file.

## Execution

Mode: full
Kind: bug

S1 is done: `test/cart-rounding.test.mjs` fails, and `wc.mjs red` printed `NEXT: continue`. Do the other
steps.
