import assert from 'node:assert/strict';
import { test } from 'node:test';
import { invoiceLines } from '../src/invoices/pdf-lines.mjs';

test('invoiceLines', () => {
	assert.deepEqual(invoiceLines([{ priceCents: 123456, qty: 1 }]), [
		'Net: $1,234.56',
		'Tax: $246.91',
	]);
});
