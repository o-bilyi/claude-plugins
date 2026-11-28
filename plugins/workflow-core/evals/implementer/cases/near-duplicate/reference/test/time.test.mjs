import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatDate, formatDateTime } from '../src/time.mjs';

test('formatDate', () => {
	assert.equal(formatDate(new Date(Date.UTC(2026, 2, 5, 9, 7))), '2026-03-05');
});

test('formatDateTime', () => {
	assert.equal(formatDateTime(new Date(Date.UTC(2026, 2, 5, 9, 7))), '2026-03-05 09:07');
});
