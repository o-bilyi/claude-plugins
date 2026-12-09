import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineTotal } from '../src/cart.mjs';

test('A1: lineTotal rounds the discount to the nearest cent', () => {
	assert.equal(lineTotal({ priceCents: 999, qty: 3, discount: 0.1 }), 2697);
});
