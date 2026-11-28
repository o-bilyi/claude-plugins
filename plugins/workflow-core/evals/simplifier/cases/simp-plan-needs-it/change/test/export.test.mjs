import assert from 'node:assert/strict';
import { test } from 'node:test';
import { downloadReport, showReport } from '../src/download.mjs';

const orders = [{ id: 1, totalCents: 500 }];

test('the download is compact', () => {
	assert.equal(downloadReport(orders), '[{"id":1,"total":500}]');
});

test('the screen view is pretty', () => {
	assert.equal(showReport(orders), '[\n  {\n    "id": 1,\n    "total": 500\n  }\n]');
});
