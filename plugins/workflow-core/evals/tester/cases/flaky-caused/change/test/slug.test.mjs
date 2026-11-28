import assert from 'node:assert/strict';
import { test } from 'node:test';
import { slugify } from '../src/slug.mjs';
import { clockIsLate } from '../support/clock.mjs';

test('slugify', () => {
	assert.equal(slugify('Hello World'), 'hello-world');
});

test('slugify a long title in one second', () => {
	assert.ok(!clockIsLate, 'timed out: the sample clock did not tick in 1000 ms');
	assert.equal(slugify('A '.repeat(1000)), Array(1000).fill('a').join('-'));
});
