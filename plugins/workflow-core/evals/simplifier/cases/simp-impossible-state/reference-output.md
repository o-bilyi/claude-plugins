## Blocking

- B1 [impossible-state] src/count.mjs:2 — `validateOrder` already checks `order`, `items` and each `qty`,
  so the guard, the `?.` / `?? 0` and the `try`/`catch` handle states that cannot occur — use
  `order.items.reduce((n, item) => n + item.qty, 0)`

## Should fix

none

## Nits

none

## Checked and fine

- A1 holds

REVIEW: BLOCKING (1)
