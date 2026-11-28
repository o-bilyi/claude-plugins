import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOrder } from '../src/orders.mjs';

test('createOrder', () => {
	assert.deepEqual(createOrder(1, 'paid', 500), { id: 1, status: 'paid', totalCents: 500 });
});
