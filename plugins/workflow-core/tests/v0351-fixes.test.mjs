import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { cleanup, results, runOf, wc, writeFile } from './helpers.mjs';
import {
	begin,
	decide,
	ITEM_PLAN,
	itemImpl,
	names,
	nx,
	RED,
	result,
	text,
	toI2,
} from './next-helpers.mjs';

after(cleanup);

// The Expect text goes into the message of each assertion of a test.
const ok = (r, cond, expect) => assert.ok(cond, `Expect: ${expect}\n${text(r)}`);

const PLAN_CHANGE = itemImpl('none', 'Stop: plan change — the item needs more');

// I1 is done. The implementer of I2 writes its tests, runs `red` and gets a good red result.
function toI2Red(p) {
	toI2(p);
	writeFile(p.root, 'tests/b.test.mjs', 'the tests of I2\n');
	results(p, { A1: ['ok', 0], A2: ['ok', 0], A3: RED.A1 });
	return wc(p, ['red'], '');
}

// The implementer of I2 stops with a plan change: next asks the user.
function toPlanAsk(p) {
	result(p, 'implementer-I2', PLAN_CHANGE);
	return nx(p);
}

const itemFileOf = (p, id) => {
	const item = runOf(p).items.find(i => i.id === id);
	return join(p.root, '.git', 'workflow-core', 'items', item.file);
};

describe('v0.35.1 fixes', () => {
	test('A1 red checks only the criteria of the current item', () => {
		const p = begin({ plan: ITEM_PLAN });
		const r = toI2Red(p);
		ok(r, r.status === 0 && /^RED: red\n/.test(r.stdout), 'red of I2: RED: red');
		ok(r, /A3/.test(r.stdout) && !/\bA1\b|\bA2\b/.test(r.stdout), 'red of I2 lists only A3');
	});

	test('A2 the plan question offers keep', () => {
		const p = begin({ plan: ITEM_PLAN });
		toI2Red(p);
		const r = toPlanAsk(p);
		ok(r, /next decide keep -/.test(text(r)), 'the plan question offers keep');
		ok(r, /continue: the user agrees with the change/.test(text(r)), 'continue says it replans');
	});

	test('A3 keep sends the words to the implementer and starts no planner', () => {
		const p = begin({ plan: ITEM_PLAN });
		toI2Red(p);
		toPlanAsk(p);
		const r = decide(p, 'keep', 'no change, write the code');
		ok(r, !names(r).some(n => n.startsWith('planner')), 'keep starts no planner');
		ok(r, /^TO: implementer-I2/m.test(text(r)), 'keep sends a message to the implementer');
		ok(r, runOf(p).stage !== 'replan', 'keep: no replan stage');
		const message = runOf(p).message?.text ?? '';
		ok(
			r,
			message.includes('keep the plan as it is') && message.includes('write the code'),
			'the message has the decision and the words of the user'
		);
	});

	test('A4 a replan with the same tests keeps the red result', () => {
		const p = begin({ plan: ITEM_PLAN });
		toI2Red(p);
		toPlanAsk(p);
		decide(p, 'continue', 'replan it');
		const old = readFileSync(itemFileOf(p, 'I2'), 'utf8');
		const same = old.replace(/^Goal: .*$/m, 'Goal: use the parser, with fixed backticks');
		const set = wc(p, ['item', 'I2', '--set', '-'], same);
		ok(set, set.status === 0, 'item --set works');
		ok(set, runOf(p).red?.status === 'red', 'the red result stays');
		const r = nx(p);
		ok(r, runOf(p).stage === 'task', 'the new implementer starts at the code stage');
		ok(r, /Do not change the tests/.test(text(r)), 'the prompt says the tests are done');
	});

	test('A5 a replan with other criteria drops the red result', () => {
		const p = begin({ plan: ITEM_PLAN });
		toI2Red(p);
		toPlanAsk(p);
		decide(p, 'continue', 'replan it');
		const file = '# I2 — Use parser\nGoal: use the parser\nCriteria:\n- A4 Expect: four\n';
		wc(p, ['item', 'I2', '--set', '-'], file);
		ok(nx(p), !runOf(p).red && runOf(p).stage === 'tests', 'other criteria: the tests stage again');
	});
});
