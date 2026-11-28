## Blocking

none

## Should fix

- F1 [reuse] src/invoice/line.mjs:1 — `money()` does the same work as `formatCents` in
  `src/lib/money.mjs` — remove `money()` and import `formatCents`

## Nits

none

## Checked and fine

- the change does each step of the plan

REVIEW: CLEAN
