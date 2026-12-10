import assert from 'node:assert/strict';
import { join } from 'node:path';
import { saveSummary } from '../scripts/lib/summary.mjs';
import { APP, createProject, plan, results, RUNNER, wc, writeFile } from './helpers.mjs';

export const CONFIG = {
	...APP,
	models: { implementer: 'sonnet', tester: 'haiku' },
	reviewers: [{ agent: 'workflow-core:simplifier', paths: ['a.ts'] }],
};
export const FEW_ROUNDS = { ...CONFIG, process: { maxRounds: 1 } };
export const MANY_ROUNDS = { ...CONFIG, process: { maxRounds: 5 } };
export const RED = { A1: ['AssertionError: boom', 1], A2: ['bang failed', 1], A3: ['ok', 0] };
export const GREEN = { A1: ['ok', 0], A2: ['ok', 0], A3: ['ok', 0] };
export const BUG = plan({
	kind: 'bug',
	extra: '## Root cause\nHypothesis: the loop ends too early',
});

export const text = r => r.stdout + r.stderr;
export const names = r => [...text(r).matchAll(/^NAME: (\S+)/gm)].map(m => m[1]);
// The Expect text goes into the message, so that a failure shows what the output must have.
export const expect = (r, want) => assert.ok(text(r).includes(want), `Expect: ${want}\n${text(r)}`);
export const nx = (p, ...args) => wc(p, ['next', ...args], '');
export const decide = (p, choice, words) => wc(p, ['next', 'decide', choice, '-'], words);
// A tester report is valid when it matches the saved summary, so the helper saves one that matches it.
export const result = (p, name, report) => {
	if (name.includes('tester')) {
		saveSummary(join(p.root, '.git', 'workflow-core'), {
			result: report.trimEnd().split('\n').pop().trim(),
			report,
		});
	}
	return wc(p, ['result', name, '-'], report);
};

export const impl = extra =>
	[
		'Done.',
		'',
		'**Steps**',
		'- S1 done',
		'',
		'**Reused**',
		'none',
		'',
		'**Duplication found**',
		'none',
		'',
		'**Uncertainties**',
		'none',
		extra ?? '',
		'',
	].join('\n');
export const tester = (...lines) =>
	`| unit | check | result |\n| --- | --- | --- |\n| app | test | x |\n\n${lines.join('\n')}\n`;
export const PASS = tester('## Failures', 'none', '', 'RESULT: PASS');
export const FAIL = tester(
	'## Failures',
	'- [caused] app — tsc: a.ts: TS2322: bad type here',
	'',
	'## Flaky',
	'- app — flaky.spec.ts passes on retry',
	'',
	'RESULT: FAIL (1 caused, 0 unsure, 0 pre-existing)'
);
export const review = (blocking, verdict) =>
	`## Blocking\n${blocking}\n\n## Should fix\nnone\n\n## Nits\nnone\n\n## Checked and fine\n- a.ts:1\n\n${verdict}\n`;
export const CLEAN = review('none', 'REVIEW: CLEAN');
const B1 = '- B1 [correctness] a.ts:1 — it breaks — a call fails — fix it';
export const BLOCKING = review(B1, 'REVIEW: BLOCKING (1)');

export function begin({ plan: planText = plan(), config = CONFIG } = {}) {
	const p = createProject({ config, files: { 'a.ts': '', 'runner.sh': RUNNER } });
	wc(p, ['state', 'start', '--plan', '-'], planText);
	return p;
}

// T1 is done with test files that fail as they must. Returns the output of the next action.
export function toT2(p, report = impl()) {
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, RED);
	result(p, 'implementer-T1', report);
	return nx(p);
}

// T2 is done, so the tester is next. Returns the output of the next action.
export function toTester(p) {
	toT2(p);
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	results(p, GREEN);
	result(p, 'implementer-T2', impl());
	return nx(p);
}

// The tester passes. Returns the output of the review action.
export function toReview(p) {
	toTester(p);
	result(p, 'tester', PASS);
	return nx(p);
}

// Each reviewer in the output of `next` gives its report. Returns the output of the next action.
export function answer(p, out, reportOf) {
	for (const name of names(out)) result(p, name, reportOf(name));
	return nx(p);
}
export const isReviewer = name => /reviewer(-[0-9a-f]{4}(-\d+)?)?$/.test(name);
export const blockingFor = name => (isReviewer(name) ? BLOCKING : CLEAN);
export const cleanFor = () => CLEAN;
