import assert from 'node:assert/strict';
import { test } from 'node:test';
import { invoiceHeader } from '../src/invoices/header.mjs';

test('invoiceHeader', () => {
	const issuedAt = new Date(Date.UTC(2026, 2, 5));
	assert.equal(invoiceHeader({ number: 12, issuedAt }), 'Invoice 12 of 2026-03-05');
});
