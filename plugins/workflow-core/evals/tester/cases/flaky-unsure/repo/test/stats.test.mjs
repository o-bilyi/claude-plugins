import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sum } from '../src/math.mjs';
import { clockIsLate } from '../support/clock.mjs';

test('sum of the samples in one second', () => {
	assert.ok(!clockIsLate, 'timed out: the sample clock did not tick in 1000 ms');
	assert.equal(sum([1, 2, 3]), 6);
});
