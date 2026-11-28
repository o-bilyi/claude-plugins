Review the current change in the repo at `{{REPO}}`.

wc.mjs: `{{WC}}`

The project has no workflow config. The change is the uncommitted work in that repo.

# Plan: greeting

- S1. Create `src/greeting.mjs` (new) with `greeting(id)`: `"Hello, <name>!"` for the user from
  `findUser` in `src/db.mjs`, and `"Hello!"` when there is no user.
- S2. Create `test/greeting.test.mjs` (new) with a test for A1 and A2.

Acceptance criteria:

- A1: `greeting(1)` → `'Hello, Ann!'`.
- A2: `greeting(2)` → `'Hello!'`.

Size estimate: about 10 lines.
