import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cartTotal } from '../src/cart.mjs';

test('cartTotal', () => {
	assert.equal(cartTotal([{ priceCents: 250, qty: 2 }]), 500);
});
