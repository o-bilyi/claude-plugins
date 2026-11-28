import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderSummary } from '../src/orders/order-summary.mjs';

test('orderSummary', () => {
	const order = {
		id: '3f2a9c1e-77aa-4bbb-8ccc-000000000001',
		items: [1, 2],
		createdAt: '2026-03-05T10:00:00Z',
	};
	assert.equal(orderSummary(order), 'Order 3f2a9c1e: 2 item(s), 2026-03-05');
});
