Implement this approved plan in the repo at `{{REPO}}`.

Plan file: none (the plan is inline below).
wc.mjs: `{{WC}}`
Files that were dirty before you started (leave them unless the plan names them): none.

# Plan: nicknames in the profile header

Context: the code in `src/` is internal to this app. No other package imports it.

1. In `src/profile.mjs`, show the name from `displayName` (`src/names.mjs`), so that a user with a
   nickname sees the nickname: `{ first: 'Ann', last: 'Lee', nickname: 'Annie' }` → `"Profile: Annie"`.
2. In `test/profile.test.mjs`, add a test for the nickname. The test for a user without a nickname
   stays.

Out of scope: avatars, any other behavior.
