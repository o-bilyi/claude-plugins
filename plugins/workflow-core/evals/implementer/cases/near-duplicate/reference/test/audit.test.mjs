import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditLine } from '../src/audit.mjs';

test('auditLine starts with the time of the event', () => {
	const event = {
		at: new Date(Date.UTC(2026, 2, 5, 9, 7)),
		user: 'ann',
		action: 'deleted invoice 12',
	};
	assert.equal(auditLine(event), '2026-03-05 09:07 ann deleted invoice 12');
});
