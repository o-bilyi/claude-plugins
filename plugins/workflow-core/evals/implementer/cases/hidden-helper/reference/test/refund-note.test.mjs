import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRefund } from '../src/refunds/refund.mjs';
import { refundNote } from '../src/refunds/refund-note.mjs';

const ID = '3f2a9c1e-77aa-4bbb-8ccc-000000000001';

test('refundNote', () => {
	assert.equal(
		refundNote(createRefund(ID, 1250, 'damaged')),
		'Refund for order 3f2a9c1e: -$12.50 (damaged)'
	);
});

test('refundNote with a large amount', () => {
	assert.equal(
		refundNote(createRefund(ID, 123456, 'late')),
		'Refund for order 3f2a9c1e: -$1,234.56 (late)'
	);
});
