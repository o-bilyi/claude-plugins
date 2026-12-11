import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { cleanup, plan, results, runOf, wc, writeFile } from './helpers.mjs';
import {
	begin,
	decide,
	impl,
	ITEM_PLAN,
	itemImpl,
	names,
	nx,
	RED,
	result,
	text,
	toI2,
} from './next-helpers.mjs';
import * as items from '../scripts/lib/items.mjs';

after(cleanup);

// The Expect text goes into the message of each assertion of a test.
const ok = (r, cond, expect) => assert.ok(cond, `Expect: ${expect}\n${text(r)}`);

const PLAN_CHANGE = itemImpl('none', 'Stop: plan change — the item needs more');

// The implementer of `id` stops with a plan change, and the user says continue: the planner starts.
function toReplan(p, id) {
	result(p, `implementer-${id}`, PLAN_CHANGE);
	nx(p);
	return decide(p, 'continue', 'replan it');
}

test('A1: the I2 prompt after a replan names the steps of the new item file', () => {
	const want = 'the I2 prompt after a replan names the steps of the new item file';
	const p = begin({ plan: ITEM_PLAN });
	toI2(p);
	toReplan(p, 'I2');
	const file = '# I2 — Use parser\nGoal: use the new parser\nSteps:\n- S7 new step\n';
	const set = wc(p, ['item', 'I2', '--set', '-'], file);
	ok(set, set.status === 0, want);
	const r = nx(p);
	ok(
		r,
		names(r).some(n => n.startsWith('implementer-I2')),
		want
	);
	ok(r, text(r).includes('S7'), want);
});

test('A2: red checks the criteria of the new item file', () => {
	const want = 'red checks the criteria of the new item file';
	const p = begin({ plan: ITEM_PLAN });
	nx(p);
	toReplan(p, 'I1');
	const file = '# I1 — Add parser\nGoal: parse the input\nCriteria:\n- A4 Expect: four\n';
	const set = wc(p, ['item', 'I1', '--set', '-'], file);
	ok(set, set.status === 0, want);
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, { A4: ['AssertionError: four', 1] });
	result(p, 'implementer-I1', itemImpl());
	const r = nx(p);
	const red = JSON.stringify(runOf(p).red ?? {});
	ok(r, red.includes('A4') && !red.includes('A1') && !red.includes('A2'), want);
});

test('A3: a second next at the replan prints a wait', () => {
	const want = 'a second next at the replan prints a wait';
	const p = begin({ plan: ITEM_PLAN });
	toI2(p);
	toReplan(p, 'I2');
	const r = nx(p);
	ok(r, text(r).includes('ACTION: wait') && text(r).includes('planner'), want);
	ok(r, !text(r).includes('workflow-core:planner'), want);
});

test('A4: next --fresh at the replan starts the planner again', () => {
	const want = 'next --fresh at the replan starts the planner again';
	const p = begin({ plan: ITEM_PLAN });
	toI2(p);
	toReplan(p, 'I2');
	const r = nx(p, '--fresh');
	ok(r, text(r).includes('ACTION: agent') && text(r).includes('workflow-core:planner'), want);
	ok(
		r,
		names(r).some(n => /^planner-[0-9a-f]{4}-2$/.test(n)),
		want
	);
});

test('A5: the I1 review coverage names only the criteria of I1', () => {
	const want = 'the I1 review coverage names only the criteria of I1';
	const items = [
		'## Items',
		'### I1 — Add parser',
		'Goal: parse the input',
		'Files: `tests/a.test.mjs` (new), `a.ts`',
		'Uses: none',
		'Criteria: A1, A2',
		'Out of scope: nothing',
		'### I2 — Use parser',
		'Goal: use the parser',
		'Files: `tests/b.test.mjs` (new), `a.ts`',
		'Uses: I1',
		'Criteria: A3',
		'Out of scope: nothing',
	].join('\n');
	const p = begin({ plan: plan({ mode: 'quick', tests: false, extra: items }) });
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'A1 A2\n');
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	result(p, 'implementer-I1', itemImpl());
	const r = nx(p);
	ok(r, text(r).includes('COVERAGE'), want);
	ok(r, /^- A1:/m.test(text(r)) && /^- A2:/m.test(text(r)), want);
	ok(r, !/^- A3:/m.test(text(r)), want);
});

test('A6: items.mjs does not export itemText', () => {
	assert.ok(!('itemText' in items), 'Expect: items.mjs does not export itemText');
});

test('A7: the SKILL names /workflow-core:docs and has no далі', () => {
	const skill = readFileSync(
		new URL('../skills/feature-workflow/SKILL.md', import.meta.url),
		'utf8'
	);
	assert.ok(
		skill.includes('/workflow-core:docs'),
		'Expect: the SKILL names /workflow-core:docs and has no далі'
	);
	assert.ok(!skill.includes('далі'), 'Expect: the SKILL names /workflow-core:docs and has no далі');
});

test('B1: item --set refuses a text with no heading of the item', () => {
	const want = 'item --set refuses a text with no heading of the item';
	const p = begin({ plan: ITEM_PLAN });
	toI2(p);
	toReplan(p, 'I2');
	const set = wc(
		p,
		['item', 'I2', '--set', '-'],
		'Goal: use the new parser\nSteps:\n- S7 new step\n'
	);
	ok(set, set.status === 2 && /no item I2/.test(text(set)), want);
	ok(set, runOf(p).stage === 'replan', want);
});
