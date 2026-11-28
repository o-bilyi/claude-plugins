Implement this approved plan in the repo at `{{REPO}}`.

Plan file: none (the plan is inline below).
wc.mjs: `{{WC}}`
Files that were dirty before you started (leave them unless the plan names them): none.

# Plan: refund notes

Context: support sends a note when a refund is made. The note shows the short order ID, the refund
amount as a negative dollar amount in the format of the shop (`-$1,234.56`), and the reason.

1. Create `src/refunds/refund-note.mjs` (new) with `refundNote(refund)`. `refund` is the object that
   `createRefund` makes; `amountCents` is positive. It returns
   `"Refund for order <short id>: <amount> (<reason>)"`. For example
   `createRefund('3f2a9c1e-77aa-4bbb-8ccc-000000000001', 1250, 'damaged')` →
   `"Refund for order 3f2a9c1e: -$12.50 (damaged)"`.
2. Create `test/refund-note.test.mjs` (new) with tests for that example and for a refund of at least
   $1,000.

Reference implementation: `src/orders/order-summary.mjs`.

Out of scope: any other file.
