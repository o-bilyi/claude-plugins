import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { cleanup, patchRun, plan, results, runOf, writeFile, wc } from './helpers.mjs';
import { show } from '../scripts/lib/next.mjs';
import {
	answer,
	begin,
	blockingFor,
	decide,
	expect,
	impl,
	failChecks,
	finishT2,
	MANY_ROUNDS,
	nx,
	GREEN,
	RED,
	result,
	text,
	toFailure,
	toReview,
	toT2,
} from './next-helpers.mjs';

after(cleanup);

const actions = r => (text(r).match(/^ACTION:/gm) ?? []).length;
const one = (r, what) => assert.equal(actions(r), 1, `Expect: one ACTION line ${what}\n${text(r)}`);

// T1 is started, its tests fail as they must, and the implementer reports the `report`.
function stoppedT1(p, report) {
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, RED);
	result(p, 'implementer-T1', report);
}

test('A1: a Stop of the implementer makes next print one ask, and the stage stays task', () => {
	const p = begin();
	stoppedT1(p, impl('Stop: plan change — x'));
	const r = nx(p);
	one(r, 'after a Stop');
	expect(r, 'ACTION: ask');
	assert.equal(runOf(p).stage, 'task');
	assert.doesNotMatch(text(r), /NAME: implementer-T2/);
});

test('A2: decide continue after a Stop messages the same implementer, and next does not crash', () => {
	const p = begin();
	stoppedT1(p, impl('Stop: plan change — x'));
	nx(p);
	const sent = decide(p, 'continue', 'keep T1');
	one(sent, 'after decide');
	expect(sent, 'ACTION: message');
	expect(sent, 'TO: implementer-T1');
	result(p, 'implementer-T1', impl());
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
	toT2(p);
	writeFile(p.root, 'tests/a.test.mjs', 'a weaker test\n');
	finishT2(p);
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
	result(p, 'implementer-T1', impl());
	const r = nx(p);
	expect(r, 'ACTION: message');
	assert.doesNotMatch(text(r), /result implementer-T1/);
});

test('A8: the wait action names the hooks and the manual result fallback', () => {
	const p = begin();
	nx(p);
	expect(nx(p), 'The hooks record each report');
	expect(nx(p), 'result <name> -');
});

test('A11: the prompt of implementer-T1 has no result command', () => {
	const r = nx(begin());
	assert.doesNotMatch(text(r), /result implementer-T1/);
	assert.doesNotMatch(text(r), /next waits until you run it/);
});

const THREE = plan().replace(
	'- S2 edit `a.ts`. Files: `a.ts`',
	'- S2 edit `a.ts`. Files: `a.ts`\n- S3 edit more. Files: `b.ts`'
);
const A1_AT_S2 = THREE.replace('- A1 Expect: boom', '- A1 (S2) Expect: boom');
// T2 of the three-task plan is done. Returns the output of the next action (the checks run in it).
function t2Done(p) {
	toT2(p);
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	wc(p, ['state', 'step', 'S2', 'done']);
	result(p, 'implementer-T2', impl());
	return nx(p);
}

test('A13: before the last task, next runs no test check, and a later criterion does not use a round', () => {
	const p = begin({ plan: THREE });
	failChecks(p);
	const r = t2Done(p);
	expect(r, 'NAME: implementer-T3');
	assert.doesNotMatch(text(r), /round 1/);
});

test('A14: before the last task, a failed criterion test of a done task goes to the implementer', () => {
	const p = begin({ plan: A1_AT_S2 });
	const next = t2Done(p);
	expect(next, 'ACTION: message');
	expect(next, 'A1: the test fails');
	assert.doesNotMatch(text(next), /- A2:/);
	results(p, { ...RED, A1: ['ok', 0] });
	result(p, 'implementer-T2', impl());
	expect(nx(p), 'NAME: implementer-T3');
});

test('A15: at the last task, next runs every check, and its failures go to the implementer', () => {
	const next = toFailure(begin());
	expect(next, 'ACTION: message');
	expect(next, 'boom');
});

const nameOf = r => text(r).match(/^NAME: (\S+)/m)[1];

test('A16: agent names carry a tag of the run, so two runs in one session have different names', () => {
	const p = begin();
	const first = nameOf(nx(p));
	assert.match(first, /^implementer-T1-[0-9a-f]{4}$/);
	wc(p, ['state', 'clear']);
	wc(p, ['state', 'start', '--plan', '-'], plan());
	const second = nameOf(nx(p));
	assert.notEqual(second, first);
});

test('A17: result accepts the tagged name and the plain name of an agent', () => {
	const p = begin();
	const name = nameOf(nx(p));
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, RED);
	assert.equal(result(p, name, impl()).status, 0);
	expect(nx(p), 'NAME: implementer-T2-');
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	assert.equal(result(p, 'implementer-T2', impl()).status, 0);
});

test('A18: a task whose steps an earlier implementer did is skipped', () => {
	const p = begin({ plan: THREE });
	toT2(p);
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	results(p, GREEN);
	wc(p, ['state', 'step', 'S3', 'done']);
	result(p, 'implementer-T2', impl());
	const r = nx(p);
	assert.doesNotMatch(text(r), /implementer-T3/);
	expect(r, 'ACTION: agents');
	assert.match(wc(p, ['state', '--json']).stdout, /T3 skipped: all steps done/);
});

const planCheck = (p, text) => wc(p, ['plan', 'check', '--plan', '-'], text);

test('A19: plan check refuses a criterion that names an unknown step or only steps of T1', () => {
	const p = begin();
	const at = (id, steps) => THREE.replace(`- ${id} Expect:`, `- ${id} (${steps}) Expect:`);
	expect(planCheck(p, at('A1', 'S9')), 'the criterion A1 names the unknown step S9');
	expect(planCheck(p, at('A2', 'S1')), 'the criterion A2 names only steps of T1');
	expect(planCheck(p, `${THREE}## Tasks\n- T1: S1\n`), 'remove the `## Tasks` part');
	assert.equal(planCheck(p, A1_AT_S2).status, 0);
});
