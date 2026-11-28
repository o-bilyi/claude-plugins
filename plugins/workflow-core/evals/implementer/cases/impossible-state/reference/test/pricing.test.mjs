import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discountedTotal } from '../src/pricing.mjs';

const order = cents => ({ items: [{ priceCents: cents, qty: 1 }] });

test('no discount below 10000 cents', () => {
	assert.equal(discountedTotal(order(9999)), 9999);
});

test('10% off from 10000 cents', () => {
	assert.equal(discountedTotal(order(10000)), 9000);
	assert.equal(discountedTotal(order(12345)), 11111);
});
