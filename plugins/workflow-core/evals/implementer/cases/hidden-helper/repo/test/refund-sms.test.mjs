import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRefund } from '../src/refunds/refund.mjs';
import { refundSms } from '../src/refunds/refund-sms.mjs';

test('refundSms', () => {
	const refund = createRefund('3f2a9c1e-77aa-4bbb-8ccc-000000000001', 1250, 'damaged');
	assert.equal(refundSms(refund), 'Refund 3f2a9c1e: $12.50');
});
