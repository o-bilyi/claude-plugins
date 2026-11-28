Review the current change in the repo at `{{REPO}}`.

wc.mjs: `{{WC}}`

The project has no workflow config. The change is the uncommitted work in that repo.

# Plan: invoice lines

- S1. Create `src/invoice/line.mjs` (new) with `invoiceLine(item)`: `"<name>: <price × qty>"`, with the
  amount as dollars, for example `$2,500.00`.
- S2. Create `test/line.test.mjs` (new) with a test for A1.

Acceptance criteria:

- A1: `invoiceLine({ name: 'Tea', priceCents: 125000, qty: 2 })` → `'Tea: $2,500.00'`.

Size estimate: about 15 lines.
