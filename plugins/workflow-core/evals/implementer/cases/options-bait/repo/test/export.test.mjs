import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exporters, exportRows } from '../src/export/index.mjs';

test('json', () => {
	assert.equal(exporters.json([{ a: 1 }]), '[{"a":1}]');
});

test('xml', () => {
	assert.equal(exporters.xml([{ a: 1 }]), '<rows><row><a>1</a></row></rows>');
});

test('exportRows passes the options', () => {
	assert.equal(exportRows('json', [{ a: 1 }], { pretty: true }), '[\n  {\n    "a": 1\n  }\n]');
	assert.equal(exportRows('xml', [{ a: 1 }], { root: 'r', item: 'i' }), '<r><i><a>1</a></i></r>');
});
