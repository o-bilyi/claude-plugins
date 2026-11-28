import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exporters } from '../src/export/index.mjs';

test('json', () => {
	assert.equal(exporters.json([{ a: 1 }]), '[{"a":1}]');
});

test('xml', () => {
	assert.equal(exporters.xml([{ a: 1 }]), '<rows><row><a>1</a></row></rows>');
});
