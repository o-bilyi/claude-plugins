import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOrder } from '../src/orders.mjs';
import { ordersByStatus } from '../src/report/by-status.mjs';

test('ordersByStatus', () => {
	const a = createOrder(1, 'paid', 500);
	const b = createOrder(2, 'open', 300);
	const c = createOrder(3, 'paid', 100);
	assert.deepEqual(ordersByStatus([a, b, c]), { paid: [a, c], open: [b] });
});

test('ordersByStatus of no orders', () => {
	assert.deepEqual(ordersByStatus([]), {});
});
