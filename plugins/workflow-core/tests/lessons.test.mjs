import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { cleanup, modelOf, patchRun, plan, results, runOf, wc, writeFile } from './helpers.mjs';
import {
	answer,
	begin,
	blockingFor,
	cleanFor,
	decide,
	impl,
	MANY_ROUNDS,
	names,
	nx,
	RED,
	result,
	text,
	toReview,
} from './next-helpers.mjs';
import { metricsFile, readMetrics } from '../scripts/lib/runstate.mjs';

after(cleanup);

// The Expect text goes into the message of each assertion of a test.
const ok = (r, cond, expect) => assert.ok(cond, `Expect: ${expect}\n${text(r)}`);

// The files of these runs change about as many lines as the estimate: the run has no size signal.
const PLAN = plan();
const SIGNAL = {
	kind: 'stop',
	text: 'plan change: the plan is wrong',
	at: '2026-12-16T00:00:00.000Z',
};

const lessonsFile = p => join(p.root, '.claude', 'workflow-lessons.md');
const ops = (...lines) => `## Ops\n${lines.join('\n')}\n`;

// A finished review of a run that has `signals`. Returns the output of the next action.
function atClose(p, signals = []) {
	const out = toReview(p);
	if (signals.length) patchRun(p, { signals });
	return answer(p, out, cleanFor);
}

// The run has a signal, and the curator of the learn stage gives `report`. Returns the next action.
function curatorGives(p, report, expect) {
	const started = atClose(p, [SIGNAL]);
	ok(
		started,
		names(started).some(n => n.startsWith('curator-learn')),
		`${expect}: curator-learn starts`
	);
	const given = result(p, 'curator-learn', report);
	assert.equal(given.status, 0, `Expect: ${expect}\n${text(given)}`);
	return nx(p);
}

describe('signals and lessons', () => {
	test('A1 a not-red red call adds a test signal', () => {
		const p = begin({ plan: PLAN });
		nx(p);
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
		results(p, { ...RED, A1: ['ok', 0] });
		const r = wc(p, ['red'], '');
		ok(r, /RED: not-red/.test(r.stdout), 'RED: not-red');
		const signals = runOf(p).signals ?? [];
		assert.ok(
			signals.some(s => s.kind === 'test' && s.text.includes('A1') && s.at),
			`Expect: signal recorded\n${JSON.stringify(signals)}`
		);
	});

	test('A1 a plan-change stop adds a stop signal, and the words at the ask add a user signal', () => {
		const p = begin({ plan: PLAN });
		nx(p);
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
		results(p, RED);
		result(p, 'implementer', impl('Stop: plan change — the plan misses a file'));
		const stopSignals = runOf(p).signals ?? [];
		assert.ok(
			stopSignals.some(s => s.kind === 'stop' && s.text.includes('the plan misses a file')),
			`Expect: signal recorded\n${JSON.stringify(stopSignals)}`
		);
		const asked = nx(p);
		ok(asked, /ACTION: ask/.test(text(asked)), 'ACTION: ask');
		decide(p, 'keep', 'keep it, the file is fine');
		const userSignals = runOf(p).signals ?? [];
		assert.ok(
			userSignals.some(s => s.kind === 'user' && s.text.includes('keep it, the file is fine')),
			`Expect: signal recorded\n${JSON.stringify(userSignals)}`
		);
	});

	test('A1 a finding category in this run and in an earlier run adds one review signal', () => {
		const p = begin({ plan: PLAN, config: MANY_ROUNDS });
		const file = metricsFile(modelOf(p));
		mkdirSync(dirname(file), { recursive: true });
		appendFileSync(
			file,
			`${JSON.stringify({ findings: [{ id: 'B1', category: 'correctness' }] })}\n`
		);
		const first = answer(p, toReview(p), blockingFor);
		ok(
			first,
			names(first).some(n => n.startsWith('implementer-fix')),
			'implementer-fix starts'
		);
		result(p, 'implementer-fix', impl());
		const closed = answer(p, nx(p), cleanFor);
		ok(
			closed,
			names(closed).some(n => n.startsWith('curator-learn')),
			'review signal: curator-learn starts'
		);
		ok(closed, /review/.test(text(closed)) && /correctness/.test(text(closed)), 'review signal');

		const q = begin({ plan: PLAN, config: MANY_ROUNDS });
		answer(q, toReview(q), blockingFor);
		result(q, 'implementer-fix', impl());
		const alone = answer(q, nx(q), cleanFor);
		ok(
			alone,
			!names(alone).some(n => n.startsWith('curator-learn')),
			'a category in this run only: no signal'
		);
	});

	test('A1 the metrics entry has the signals of the run', () => {
		const p = begin({ plan: PLAN });
		curatorGives(p, ops('none'), 'signal recorded');
		const entry = readMetrics(metricsFile(modelOf(p))).at(-1);
		assert.deepEqual(
			entry?.signals?.map(s => s.kind),
			['stop'],
			'Expect: signal recorded'
		);
	});

	test('A1 a change far under the Size estimate adds a size signal', () => {
		const p = begin({
			plan: PLAN.replace('## Size estimate\n2 lines', '## Size estimate\n200 lines'),
		});
		const r = atClose(p);
		ok(
			r,
			names(r).some(n => n.startsWith('curator-learn')),
			'signal recorded: curator-learn starts'
		);
		ok(
			r,
			/\[size\] .*estimate 200/.test(text(r)),
			'signal recorded: the prompt has the size signal'
		);
	});

	test('A2 a run with no signals starts no curator-learn and shows the report', () => {
		const p = begin({ plan: PLAN });
		const r = atClose(p);
		ok(r, /ACTION: report/.test(text(r)), 'ACTION: report');
		ok(r, !names(r).some(n => n.startsWith('curator-learn')), 'no curator-learn without signals');
	});

	test('A2 a run with a stop signal starts curator-learn', () => {
		const p = begin({ plan: PLAN });
		const r = atClose(p, [SIGNAL]);
		ok(r, /ACTION: agent/.test(text(r)), 'curator-learn starts only with signals: ACTION: agent');
		ok(
			r,
			names(r).some(n => n.startsWith('curator-learn')),
			'curator-learn starts only with signals'
		);
		ok(r, /plan change: the plan is wrong/.test(text(r)), 'the prompt has the signal');
	});

	test('A3 the ask lists the lessons and only the approved one is written', () => {
		const p = begin({ plan: PLAN });
		const asked = curatorGives(
			p,
			ops('lesson [all]: Run the formatter first', 'lesson [app]: Keep the tests in tests/'),
			'only L1 written'
		);
		ok(asked, /ACTION: ask/.test(text(asked)), 'ACTION: ask');
		ok(
			asked,
			/L1 .*Run the formatter first/.test(text(asked)),
			'only L1 written: the ask lists L1'
		);
		ok(
			asked,
			/L2 .*Keep the tests in tests\//.test(text(asked)),
			'only L1 written: the ask lists L2'
		);
		const done = decide(p, 'continue', 'L1');
		ok(done, /ACTION: report/.test(text(done)), 'ACTION: report');
		const lines = readFileSync(lessonsFile(p), 'utf8').split('\n').filter(Boolean);
		assert.ok(
			lines.includes(`- [all] Run the formatter first (${runOf(p).id})`),
			`Expect: only L1 written\n${lines.join('\n')}`
		);
		assert.ok(
			!lines.some(l => l.includes('Keep the tests')),
			`Expect: only L1 written\n${lines.join('\n')}`
		);
	});

	test('A3 the words "none" write no lesson', () => {
		const p = begin({ plan: PLAN });
		curatorGives(p, ops('lesson [all]: Run the formatter first'), 'only L1 written');
		const done = decide(p, 'continue', 'none');
		ok(done, /ACTION: report/.test(text(done)), 'ACTION: report');
		assert.ok(!existsSync(lessonsFile(p)), 'Expect: only L1 written (no file for none)');
	});

	test('A3 an approved rule is written to its rules file', () => {
		const p = begin({ plan: PLAN });
		curatorGives(p, ops('rule .claude/rules/app.md: Keep the tests short'), 'only L1 written');
		decide(p, 'continue', 'L1');
		const file = join(p.root, '.claude', 'rules', 'app.md');
		assert.equal(
			existsSync(file) && readFileSync(file, 'utf8'),
			'- Keep the tests short\n',
			'Expect: only L1 written'
		);
	});

	test('A3 an approved lesson that the file has already is not written again', () => {
		const p = begin({ plan: PLAN });
		nx(p);
		writeFile(p.root, '.claude/workflow-lessons.md', '- [all] Run the formatter first (old-run)\n');
		curatorGives(p, ops('lesson [all]: Run the formatter first'), 'only L1 written');
		decide(p, 'continue', 'L1');
		assert.equal(
			readFileSync(lessonsFile(p), 'utf8'),
			'- [all] Run the formatter first (old-run)\n',
			'Expect: only L1 written (no repeated line)'
		);
	});

	test('A4 a rule outside .claude/rules is invalid and not in the ask', () => {
		const p = begin({ plan: PLAN });
		const asked = curatorGives(
			p,
			ops('rule docs/x.md: keep docs short', 'lesson [all]: Run the formatter first'),
			'invalid lesson refused'
		);
		ok(
			asked,
			/L1 .*Run the formatter first/.test(text(asked)),
			'invalid lesson refused: L1 is the valid one'
		);
		ok(asked, !/docs\/x\.md/.test(text(asked)), 'invalid lesson refused: no docs/x.md in the ask');
		assert.ok(!existsSync(join(p.root, 'docs', 'x.md')), 'Expect: invalid lesson refused');
	});

	test('A4 a lesson over the cap is refused and the lessons file stays the same', () => {
		const p = begin({ plan: PLAN });
		const old = `${Array.from({ length: 30 }, (_, i) => `- [all] old lesson ${i} (r${i})`).join('\n')}\n`;
		nx(p);
		mkdirSync(dirname(lessonsFile(p)), { recursive: true });
		writeFileSync(lessonsFile(p), old);
		const r = curatorGives(p, ops('lesson [all]: One more lesson'), 'invalid lesson refused');
		ok(
			r,
			/\/workflow-core:learn/.test(text(r)),
			'invalid lesson refused: the ask names /workflow-core:learn'
		);
		if (/ACTION: ask/.test(text(r))) decide(p, 'continue', 'L1');
		assert.equal(readFileSync(lessonsFile(p), 'utf8'), old, 'Expect: invalid lesson refused');
	});
});
