import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itemCount } from '../src/count.mjs';

test('itemCount adds the quantities', () => {
	assert.equal(
		itemCount({
			items: [
				{ priceCents: 1, qty: 2 },
				{ priceCents: 1, qty: 3 },
			],
		}),
		5
	);
});
