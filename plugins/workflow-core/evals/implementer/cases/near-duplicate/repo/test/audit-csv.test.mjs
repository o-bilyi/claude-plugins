import assert from 'node:assert/strict';
import { test } from 'node:test';
import { auditCsvRow } from '../src/audit-csv.mjs';

test('auditCsvRow', () => {
	const event = { at: new Date(Date.UTC(2026, 2, 5, 9, 7)), user: 'ann', action: 'login' };
	assert.equal(auditCsvRow(event), '2026-03-05,ann,login');
});
