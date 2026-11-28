Implement this approved plan in the repo at `{{REPO}}`.

Plan file: none (the plan is inline below).
wc.mjs: `{{WC}}`
Files that were dirty before you started (leave them unless the plan names them): none.

# Plan: timestamps in the audit log

Context: audit lines need the time of the event, to the minute, in UTC.

1. In `src/audit.mjs`, start each line with the date and time of `event.at` (a `Date`):
   `{ at: new Date(Date.UTC(2026, 2, 5, 9, 7)), user: 'ann', action: 'deleted invoice 12' }` →
   `"2026-03-05 09:07 ann deleted invoice 12"`.
2. Add `test/audit.test.mjs` (new) with a test for that example.

Out of scope: time zones other than UTC, seconds, any other file.
