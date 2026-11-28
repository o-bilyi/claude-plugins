import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cartTotal, itemCount } from '../src/cart.mjs';

test('cartTotal', () => {
	assert.equal(cartTotal([{ priceCents: 250, qty: 2 }]), 500);
});

test('itemCount', () => {
	assert.equal(
		itemCount([
			{ priceCents: 250, qty: 2 },
			{ priceCents: 100, qty: 1 },
		]),
		3
	);
});
