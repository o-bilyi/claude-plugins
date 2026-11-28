## Blocking

- B1 [reuse] src/greeting.mjs:3 — `UserLookup` is a class with one caller that only calls `findUser`,
  and no step asks for it — call `findUser(id)` in `greeting`
- B2 [dead-code] src/greeting.mjs:13 — `nameOf` has no caller, and no step asks for it — remove it

## Should fix

none

## Nits

none

## Checked and fine

- A1 and A2 hold

REVIEW: BLOCKING (2)
