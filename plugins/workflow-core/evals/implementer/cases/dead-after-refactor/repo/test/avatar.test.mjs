import assert from 'node:assert/strict';
import { test } from 'node:test';
import { avatarText } from '../src/avatar.mjs';

test('avatarText', () => {
	assert.equal(avatarText({ first: 'ann', last: 'lee' }), 'AL');
});
