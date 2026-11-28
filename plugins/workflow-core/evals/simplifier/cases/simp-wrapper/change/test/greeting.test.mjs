import assert from 'node:assert/strict';
import { test } from 'node:test';
import { greeting } from '../src/greeting.mjs';

test('greeting', () => {
	assert.equal(greeting(1), 'Hello, Ann!');
	assert.equal(greeting(2), 'Hello!');
});
