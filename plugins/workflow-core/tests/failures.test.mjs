import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, test } from 'node:test';
import {
	NO_LINK,
	retagByReference,
	tagFailures,
	withoutReference,
} from '../scripts/lib/failures.mjs';
import { cleanup, createProject } from './helpers.mjs';

after(cleanup);

// The tags without `lines`, so a failed test shows the expected object in the diff.
const tags = failures => failures.map(({ spec, tag, reason }) => ({ spec, tag, reason }));
// A unit directory with the given files.
const unit = files => createProject({ files }).root;
const vitest = (spec, extra = '') => `FAIL  ${spec} > suite > case\n${extra}`;
const CART = {
	'test/cart.test.ts': "import { cartTotal } from '../src/cart';\n",
	'src/cart.ts': '',
};
const cart = extra =>
	tagFailures(vitest('test/cart.test.ts', extra), unit(CART), ['src/cart.ts'], false);

test('A1: a touched spec is caused', () => {
	const cwd = unit({ 'test/slug.test.mjs': '' });
	const output = [
		'✖ slug (1.2ms)',
		'  test at test/slug.test.mjs:3:1',
		'    AssertionError: expected 1',
	].join('\n');
	assert.deepEqual(tags(tagFailures(output, cwd, ['test/slug.test.mjs'], false)), [
		{ spec: 'test/slug.test.mjs', tag: 'caused', reason: 'touched spec' },
	]);
});

test('A2: an untouched spec that imports a touched file is unsure', () => {
	assert.deepEqual(tags(cart('AssertionError\n')), [
		{ spec: 'test/cart.test.ts', tag: 'unsure', reason: 'imports touched src/cart.ts' },
	]);
});

test('A3: a re-export is followed one hop', () => {
	const cwd = unit({
		'test/invoice.test.js': "import { roundMoney } from '../src/money/index.js';\n",
		'src/money/index.js': "export { roundMoney } from './round.js';\n",
		'src/money/round.js': '',
	});
	assert.deepEqual(
		tags(tagFailures('FAIL test/invoice.test.js\n', cwd, ['src/money/round.js'], false)),
		[
			{
				spec: 'test/invoice.test.js',
				tag: 'unsure',
				reason: 'imports touched src/money/round.js through src/money/index.js',
			},
		]
	);
});

test('A4: an untouched spec with no touched import is pre-existing', () => {
	const cwd = unit({ 'test/b.test.ts': "import { b } from '../src/b';\n", 'src/b.ts': '' });
	assert.deepEqual(tags(tagFailures(vitest('test/b.test.ts'), cwd, ['src/cart.ts'], false)), [
		{ spec: 'test/b.test.ts', tag: 'pre-existing', reason: 'no touched import or read' },
	]);
});

test('A5: a missing env var is pre-existing', () => {
	assert.deepEqual(tags(cart('Error: DATABASE_URL is not set\n')), [
		{
			spec: 'test/cart.test.ts',
			tag: 'pre-existing',
			reason: 'environment: missing env var DATABASE_URL',
		},
	]);
});

test('A6: a network error is pre-existing', () => {
	assert.deepEqual(tags(cart('Error: connect ECONNREFUSED 127.0.0.1:5432\n')), [
		{
			spec: 'test/cart.test.ts',
			tag: 'pre-existing',
			reason: 'environment: network (ECONNREFUSED)',
		},
	]);
});

test('A7: only the runner timeout text is an environment failure', () => {
	assert.deepEqual(tags(cart('test timed out after 1000ms\n')), [
		{ spec: 'test/cart.test.ts', tag: 'pre-existing', reason: 'environment: timeout' },
	]);
	assert.deepEqual(tags(cart('AssertionError: timed out: the sample clock\n')), [
		{ spec: 'test/cart.test.ts', tag: 'unsure', reason: 'imports touched src/cart.ts' },
	]);
});

test('A8: a missing tool is pre-existing', () => {
	assert.deepEqual(tags(cart('sh: psql: command not found\n')), [
		{
			spec: 'test/cart.test.ts',
			tag: 'pre-existing',
			reason: 'environment: missing tool psql',
		},
	]);
});

test('A9: a touched spec stays caused with an environment failure', () => {
	const cwd = unit({ 'test/a.test.ts': '' });
	const output = vitest('test/a.test.ts', 'Error: DATABASE_URL is not set\n');
	assert.deepEqual(tags(tagFailures(output, cwd, ['test/a.test.ts'], false)), [
		{ spec: 'test/a.test.ts', tag: 'caused', reason: 'touched spec' },
	]);
});

test('A10: output with no spec file gives one unsure failure, or pre-existing for the environment', () => {
	const cwd = unit({ 'a.py': '' });
	const output = 'FAILED tests/test_a.py::test_x - assert 1 == 2\n1 failed in 0.1s\n';
	assert.deepEqual(tags(tagFailures(output, cwd, ['a.py'], false)), [
		{ spec: null, tag: 'unsure', reason: 'no spec file in the output' },
	]);
	const env = tags(tagFailures('sh: psql: command not found\n', cwd, ['a.py'], false));
	assert.deepEqual(
		env.map(f => f.tag),
		['pre-existing']
	);
});

test('A11: a TAP location line gives a path relative to the unit', () => {
	const cwd = unit({ 'test/a.test.mjs': '' });
	const output = `not ok 1 - a\n  ---\n  location: '${join(cwd, 'test/a.test.mjs')}:3:1'\n  ...\n`;
	assert.deepEqual(tags(tagFailures(output, cwd, ['test/a.test.mjs'], false)), [
		{ spec: 'test/a.test.mjs', tag: 'caused', reason: 'touched spec' },
	]);
});

test('A12: an untouched spec that reads a touched file by its path is unsure', () => {
	const cwd = unit({
		'plugins/x/tests/docs.test.mjs': "const text = read('docs/guide.md');\n",
		'plugins/x/docs/guide.md': '',
	});
	assert.deepEqual(
		tags(
			tagFailures(
				'✖ the guide\n  test at plugins/x/tests/docs.test.mjs:1:1\n',
				cwd,
				['plugins/x/docs/guide.md'],
				false
			)
		),
		[
			{
				spec: 'plugins/x/tests/docs.test.mjs',
				tag: 'unsure',
				reason: 'reads touched plugins/x/docs/guide.md',
			},
		]
	);
});

test('A13: a bare file name in a spec is not a read of a touched file', () => {
	const cwd = unit({ 'test/a.test.mjs': "const name = 'guide.md';\n", 'docs/guide.md': '' });
	assert.deepEqual(
		tags(tagFailures('test at test/a.test.mjs:1:1\n', cwd, ['docs/guide.md'], false)),
		[{ spec: 'test/a.test.mjs', tag: 'pre-existing', reason: 'no touched import or read' }]
	);
});

test('A14: each failed test of a spec is in the lines, also after many error lines', () => {
	const cwd = unit({ 'test/a.test.mjs': '' });
	const block = n =>
		[`test at test/a.test.mjs:${n}:1`, `✖ case ${n} (0.2ms)`, ...Array(9).fill('  at frame')].join(
			'\n'
		);
	const [failure] = tagFailures([1, 2, 3].map(block).join('\n'), cwd, ['test/a.test.mjs'], false);
	assert.deepEqual(failure.lines.slice(0, 3), ['✖ case 1', '✖ case 2', '✖ case 3']);
});

// A failure of spec test/b.test.mjs with the failed test names `names`, tagged pre-existing with no link.
const noLink = names => ({
	spec: 'test/b.test.mjs',
	tag: 'pre-existing',
	reason: NO_LINK,
	lines: names.map(n => `✖ ${n}`),
});
const atReference = names =>
	['test at test/b.test.mjs:1:1', ...names.map(n => `✖ ${n} (1ms)`)].join('\n');

test('R4: the same failed names at the reference are pre-existing; a name that passes there is unsure', () => {
	const cwd = unit({ 'test/b.test.mjs': '' });
	const [same] = retagByReference([noLink(['x', 'y'])], atReference(['x', 'y']), cwd);
	assert.deepEqual([same.tag, same.reason], ['pre-existing', 'fails at the reference']);
	const [other] = retagByReference([noLink(['x', 'y'])], atReference(['x']), cwd);
	assert.deepEqual([other.tag, other.reason], ['unsure', 'passes at the reference']);
	const [none] = retagByReference([noLink(['x'])], '', cwd);
	assert.deepEqual([none.tag, none.reason], ['unsure', 'passes at the reference']);
});

test('R5: without a reference, a failure with no link is unsure; other failures keep their tag', () => {
	const caused = { spec: 'a', tag: 'caused', reason: 'touched spec', lines: [] };
	assert.deepEqual(
		withoutReference([noLink(['x']), caused]).map(f => [f.tag, f.reason]),
		[
			['unsure', 'reference unavailable'],
			['caused', 'touched spec'],
		]
	);
});
