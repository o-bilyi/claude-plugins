import assert from 'node:assert/strict';
import { test } from 'node:test';
import { invoiceLine } from '../src/invoice/line.mjs';

test('invoiceLine', () => {
	assert.equal(invoiceLine({ name: 'Tea', priceCents: 125000, qty: 2 }), 'Tea: $2,500.00');
});
