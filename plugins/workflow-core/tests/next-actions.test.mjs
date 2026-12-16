import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { cleanup, patchRun, plan, results, runOf, writeFile, wc } from './helpers.mjs';
import { show } from '../scripts/lib/next-actions.mjs';
import {
	answer,
	begin,
	blockingFor,
	decide,
	expect,
	impl,
	finishCode,
	MANY_ROUNDS,
	nx,
	RED,
	result,
	text,
	toFailure,
	toReview,
	toCode,
} from './next-helpers.mjs';

after(cleanup);

const actions = r => (text(r).match(/^ACTION:/gm) ?? []).length;
const one = (r, what) => assert.equal(actions(r), 1, `Expect: one ACTION line ${what}\n${text(r)}`);

// The tests stage is started, the tests fail as they must, and the implementer reports the `report`.
function stoppedTests(p, report) {
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, RED);
	result(p, 'implementer', report);
}

test('A1: a Stop of the implementer makes next print one ask, and the stage stays tests', () => {
	const p = begin();
	stoppedTests(p, impl('Stop: plan change — x'));
	const r = nx(p);
	one(r, 'after a Stop');
	expect(r, 'ACTION: ask');
	assert.equal(runOf(p).stage, 'tests');
	assert.doesNotMatch(text(r), /write the code/);
});

test('A2: decide continue after a Stop messages the same implementer, and next does not crash', () => {
	const p = begin();
	stoppedTests(p, impl('Stop: plan change — x'));
	nx(p);
	const sent = decide(p, 'continue', 'keep the test');
	one(sent, 'after decide');
	expect(sent, 'ACTION: message');
	expect(sent, 'TO: implementer');
	result(p, 'implementer', impl());
	const r = nx(p);
	one(r, 'after the new result');
	assert.equal(r.status, 0, text(r));
});

test('A3: a Stop of implementer-fix makes next print one ask and run no check', () => {
	const p = begin({ config: MANY_ROUNDS });
	answer(p, toReview(p), blockingFor);
	result(p, 'implementer-fix', impl('Stop: wrong test — x'));
	const r = nx(p);
	one(r, 'after a fix Stop');
	expect(r, 'ACTION: ask');
	assert.doesNotMatch(text(r), /ACTION: agents/);
});

test('A4: a red ask at the final check prints one action and starts no reviewer', () => {
	const p = begin();
	toCode(p);
	writeFile(p.root, 'tests/a.test.mjs', 'a weaker test\n');
	finishCode(p);
	const r = nx(p);
	one(r, 'at the final red');
	assert.doesNotMatch(text(r), /reviewer|style/);
});

test('A5: a second show() in one call throws', () => {
	const log = console.log;
	console.log = () => {};
	try {
		show('none', {}, 'x');
		assert.throws(() => show('none', {}, 'x'), /a second action/, 'Expect: a second action');
	} finally {
		console.log = log;
	}
});

test('A6: a run at stage fix with no fix result exits 1, names state clear and keeps the state', () => {
	const p = begin();
	nx(p);
	patchRun(p, { stage: 'fix', awaiting: [] });
	const before = wc(p, ['state', '--json']).stdout;
	const r = nx(p);
	expect(r, 'state clear');
	assert.equal(r.status, 1, text(r));
	assert.doesNotMatch(text(r), /Cannot read properties/);
	assert.equal(wc(p, ['state', '--json']).stdout, before);
});

test('A7: a message has no result command', () => {
	const p = begin();
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, { A1: ['ok', 0], A2: ['ok', 0], A3: ['ok', 0] });
	result(p, 'implementer', impl());
	const r = nx(p);
	expect(r, 'ACTION: agent');
	assert.doesNotMatch(text(r), /result implementer/);
});

test('A8: the wait action names the hooks and the manual result fallback', () => {
	const p = begin();
	nx(p);
	expect(nx(p), 'The hooks record each report');
	expect(nx(p), 'result <name> -');
});

test('A11: the prompt of the implementer has no result command', () => {
	const r = nx(begin());
	assert.doesNotMatch(text(r), /result implementer/);
	assert.doesNotMatch(text(r), /next waits until you run it/);
});

test('A15: after the code, next runs every check, and its failures go to the implementer', () => {
	const next = toFailure(begin());
	expect(next, 'ACTION: agent');
	expect(next, 'boom');
});

const nameOf = r => text(r).match(/^NAME: (\S+)/m)[1];

test('A16: agent names carry a tag of the run, so two runs in one session have different names', () => {
	const p = begin();
	const first = nameOf(nx(p));
	assert.match(first, /^implementer-[0-9a-f]{4}$/);
	wc(p, ['state', 'clear']);
	wc(p, ['state', 'start', '--plan', '-'], plan());
	nx(p);
	const second = nameOf(nx(p));
	assert.notEqual(second, first);
});

test('A17: result accepts the tagged name and the plain name of an agent', () => {
	const p = begin();
	const name = nameOf(nx(p));
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, RED);
	assert.equal(result(p, name, impl()).status, 0);
	expect(nx(p), 'TO: implementer-');
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	assert.equal(result(p, 'implementer', impl()).status, 0);
});
