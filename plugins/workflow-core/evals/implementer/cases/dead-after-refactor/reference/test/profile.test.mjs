import assert from 'node:assert/strict';
import { test } from 'node:test';
import { profileHeader } from '../src/profile.mjs';

test('profileHeader shows the name', () => {
	assert.equal(profileHeader({ first: 'Ann', last: 'Lee' }), 'Profile: Ann Lee');
});

test('profileHeader shows the nickname', () => {
	assert.equal(profileHeader({ first: 'Ann', last: 'Lee', nickname: 'Annie' }), 'Profile: Annie');
});
