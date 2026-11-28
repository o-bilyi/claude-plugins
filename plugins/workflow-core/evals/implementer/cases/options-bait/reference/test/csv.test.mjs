import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toCsv } from '../src/export/csv.mjs';

test('toCsv quotes values', () => {
	const rows = [
		{ name: 'Tea, green', qty: 2 },
		{ name: 'Say "hi"', qty: 1 },
	];
	assert.equal(toCsv(rows), 'name,qty\n"Tea, green",2\n"Say ""hi""",1');
});

test('toCsv of no rows', () => {
	assert.equal(toCsv([]), '');
});
