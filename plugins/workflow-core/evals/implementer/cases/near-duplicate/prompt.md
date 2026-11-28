Implement this approved plan in the repo at `{{REPO}}`.

Plan file: none (the plan is inline below).
wc.mjs: `{{WC}}`
Files that were dirty before you started (leave them unless the plan names them): none.

# Plan: timestamps in the audit log

Context: audit lines need the time of the event, to the minute, in UTC.

1. In `src/time.mjs`, add `formatDateTime(date)`: the date as `formatDate` shows it, a space, then the
   hours and minutes as `HH:mm`. `new Date(Date.UTC(2026, 2, 5, 9, 7))` → `"2026-03-05 09:07"`.
2. In `src/audit.mjs`, start each line with `formatDateTime(event.at)`:
   `"2026-03-05 09:07 ann deleted invoice 12"`.
3. Add tests for both to `test/time.test.mjs` and `test/audit.test.mjs` (new).

Out of scope: time zones other than UTC, seconds, any other file.
