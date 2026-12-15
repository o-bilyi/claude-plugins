import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	cleanup,
	git,
	modelOf,
	patchRun,
	plan,
	results,
	runOf,
	wc,
	writeFile,
} from './helpers.mjs';
import { projectState, snapshotRef } from '../scripts/lib/runstate.mjs';
import {
	begin,
	cleanFor,
	answer,
	decide,
	GREEN,
	impl,
	ITEM_PLAN,
	itemImpl,
	names,
	nx,
	RED,
	result,
	SUMMARY_I1,
	text,
	toI2,
	toI2Review,
	toItemAsk,
} from './next-helpers.mjs';

after(cleanup);

// The Expect text goes into the message of each assertion of a test.
const ok = (r, cond, expect) => assert.ok(cond, `Expect: ${expect}\n${text(r)}`);

test('A4: the I2 prompt has the summary of I1', () => {
	const want = 'the I2 prompt has the summary of I1';
	const r = toI2(begin({ plan: ITEM_PLAN }));
	ok(
		r,
		names(r).some(n => n.startsWith('implementer-I2')),
		want
	);
	ok(r, text(r).includes(SUMMARY_I1), want);
	ok(r, text(r).includes('I2-use-parser.md'), want);
	ok(r, !text(r).includes('plan.md'), want);
});

test('A5: red checks only the criteria of I1', () => {
	const want = 'red checks only the criteria of I1';
	const p = begin({ plan: ITEM_PLAN });
	const first = nx(p);
	ok(first, text(first).includes('tests and stubs only'), want);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, { A1: RED.A1, A2: RED.A2 });
	result(p, 'implementer-I1', itemImpl());
	const r = nx(p);
	ok(r, /TO: implementer-I1/.test(text(r)), want);
	ok(r, text(r).includes('write the code'), want);
	const red = JSON.stringify(runOf(p).red ?? {});
	ok(r, red.includes('A1') && red.includes('A2') && !red.includes('A3'), want);
});

test('A6: the item ask names the next item and the findings', () => {
	const want = 'the item ask names the next item';
	const p = begin({ plan: ITEM_PLAN });
	const r = toItemAsk(p);
	ok(r, text(r).includes('ACTION: ask'), want);
	ok(r, runOf(p).ask?.kind === 'item', want);
	ok(r, text(r).includes('I2') && text(r).includes('Use parser'), want);
	ok(r, text(r).includes('A1') && text(r).includes('A2'), want);
	ok(r, text(r).includes('should-fix') && text(r).includes('it is odd'), want);
});

test('A7: next starts the first open item', () => {
	const want = 'next starts the first open item';
	const p = begin({ plan: ITEM_PLAN });
	const ask = toItemAsk(p);
	const again = nx(p);
	ok(again, text(again).includes('ACTION: ask') && text(again).includes('I2'), want);
	ok(again, again.stdout.includes('QUESTION:') && ask.stdout.includes('QUESTION:'), want);
	const r = decide(p, 'continue', 'go on');
	ok(
		r,
		names(r).some(n => n.startsWith('implementer-I2')),
		want
	);
});

test('A8: the last item ends with a report and no review', () => {
	const want = 'the last item ends with a report and no review';
	const p = begin({ plan: ITEM_PLAN });
	const r = answer(p, toI2Review(p), cleanFor);
	ok(r, text(r).includes('ACTION: report'), want);
	ok(r, names(r).length === 0, want);
});

test('A9: item --set writes the new item file', () => {
	const want = 'item --set writes the new item file';
	const p = begin({ plan: ITEM_PLAN });
	toI2(p);
	result(p, 'implementer-I2', itemImpl('none', 'Stop: plan change — the parser needs more'));
	nx(p);
	const replan = decide(p, 'continue', 'replan it');
	ok(
		replan,
		text(replan).includes('ACTION: agent') && text(replan).includes('workflow-core:planner'),
		want
	);
	const fresh = '# I2 — Use parser\nGoal: use the new parser\n';
	const set = wc(p, ['item', 'I2', '--set', '-'], fresh);
	ok(set, set.status === 0, want);
	const file = join(projectState(modelOf(p)), 'items', 'I2-use-parser.md');
	ok(set, existsSync(file) && readFileSync(file, 'utf8').includes('use the new parser'), want);
	const r = nx(p);
	ok(
		r,
		names(r).some(n => n.startsWith('implementer-I2')),
		want
	);
});

test('A10: a small tests-first plan has one implementer', () => {
	const want = 'a small tests-first plan has one implementer';
	const p = begin({ plan: plan({ tasks: false }) });
	const first = nx(p);
	ok(
		first,
		names(first).length === 1 && /^implementer(-[0-9a-f]{4})?$/.test(names(first)[0]),
		want
	);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, RED);
	result(p, 'implementer', impl());
	const r = nx(p);
	ok(
		r,
		text(r).includes('ACTION: message') && /TO: implementer(-[0-9a-f]{4})?\n/.test(text(r)),
		want
	);
	ok(r, !text(first).includes('implementer-T1') && !text(r).includes('implementer-T1'), want);
});

test('A11: a run of engine 3 is an old run', () => {
	const p = begin();
	patchRun(p, { engine: 3 });
	const r = nx(p);
	ok(r, r.status === 1 && text(r).includes('state clear'), 'a run of engine 3 is an old run');
});

test('A12: the item review prompt names the item start commit', () => {
	const p = begin({ plan: ITEM_PLAN });
	const r = toI2Review(p);
	let sha = '';
	try {
		sha = git(p.root, ['rev-parse', snapshotRef(runOf(p), 'items/I2')]).trim();
	} catch {}
	ok(
		r,
		sha !== '' && text(r).includes(sha.slice(0, 7)),
		'the item review prompt names the item start commit'
	);
});

test('A13: an item report needs an Item summary section', () => {
	const p = begin({ plan: ITEM_PLAN });
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, { A1: RED.A1, A2: RED.A2 });
	result(p, 'implementer-I1', impl());
	const code = nx(p);
	ok(code, text(code).includes('write the code'), 'an item report needs an Item summary section');
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	results(p, { A1: GREEN.A1, A2: GREEN.A2 });
	const r = result(p, 'implementer-I1', impl());
	ok(
		r,
		r.status === 1 && text(r).includes('Item summary'),
		'an item report needs an Item summary section'
	);
});

test('A16: stop on the item ask ends the run as STOPPED', () => {
	const p = begin({ plan: ITEM_PLAN });
	toItemAsk(p);
	const r = decide(p, 'stop', 'enough');
	const want = 'stop on the item ask ends the run as STOPPED';
	ok(r, text(r).includes('STOPPED (1 of 2 items done)'), want);
	ok(r, !/RESULT: FAIL/.test(text(r)), want);
});
