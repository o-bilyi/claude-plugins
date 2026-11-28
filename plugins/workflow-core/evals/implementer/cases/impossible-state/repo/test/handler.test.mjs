import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handleOrder } from '../src/handler.mjs';

test('handleOrder totals the items', () => {
	assert.deepEqual(handleOrder({ items: [{ priceCents: 250, qty: 2 }] }), {
		total: 500,
		shipping: 499,
	});
});

test('handleOrder rejects bad input', () => {
	assert.throws(() => handleOrder({ items: [] }));
});
