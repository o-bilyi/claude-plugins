import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
	APP,
	createProject,
	plan,
	results,
	RUNNER,
	stubOutput,
	wc,
	writeFile,
} from './helpers.mjs';

// The test check of these projects is a script: it prints out/t.out and exits with out/t.code.
const CHECK_SH = `[ -f "$STUB_DIR/t.out" ] && cat "$STUB_DIR/t.out"
exit "$(cat "$STUB_DIR/t.code" 2>/dev/null || echo 0)"
`;
const BOOM = 'test at tests/a.test.mjs:1:1\n✖ boom (1ms)\n';

export const CONFIG = {
	...APP,
	app: { checks: [{ kind: 'test', run: 'sh check.sh' }] },
	models: { implementer: 'sonnet', tester: 'haiku' },
	reviewers: [{ agent: 'acme:style', paths: ['a.ts'] }],
};
export const FEW_ROUNDS = { ...CONFIG, process: { maxRounds: 1 } };
export const MANY_ROUNDS = { ...CONFIG, process: { maxRounds: 5 } };
export const RED = { A1: ['AssertionError: boom', 1], A2: ['bang failed', 1], A3: ['ok', 0] };
export const GREEN = { A1: ['ok', 0], A2: ['ok', 0], A3: ['ok', 0] };
export const BUG = plan({
	kind: 'bug',
	extra: '## Root cause\nHypothesis: the loop ends too early',
});

// The output, with the content of each file that a `Read the file <path>.` line names (also in a file).
export const text = r => {
	const read = out => {
		const files = [...out.matchAll(/^(?:You are \S+\. )?Read the file (\S+)\. It has /gm)];
		return [out, ...files.map(m => read(readFileSync(m[1], 'utf8')))].join('\n');
	};
	return read(r.stdout + r.stderr);
};
export const names = r => [...text(r).matchAll(/^NAME: (\S+)/gm)].map(m => m[1]);
// The Expect text goes into the message, so that a failure shows what the output must have.
export const expect = (r, want) => assert.ok(text(r).includes(want), `Expect: ${want}\n${text(r)}`);
export const nx = (p, ...args) => wc(p, ['next', ...args], '');
export const decide = (p, choice, words) => wc(p, ['next', 'decide', choice, '-'], words);
export const result = (p, name, report) => wc(p, ['result', name, '-'], report);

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
export const review = (blocking, verdict) =>
	`## Blocking\n${blocking}\n\n## Should fix\nnone\n\n## Nits\nnone\n\n## Checked and fine\n- a.ts:1\n\n${verdict}\n`;
export const CLEAN = review('none', 'REVIEW: CLEAN');
const B1 = '- B1 [correctness] a.ts:1 — it breaks — a call fails — fix it';
export const BLOCKING = review(B1, 'REVIEW: BLOCKING (1)');

export function begin({ plan: planText = plan(), config = CONFIG } = {}) {
	const p = createProject({
		config,
		files: { 'a.ts': '', 'runner.sh': RUNNER, 'check.sh': CHECK_SH },
	});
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

// The implementer of T2 gives its result, with the code that makes the tests pass.
export function finishT2(p) {
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	results(p, GREEN);
	result(p, 'implementer-T2', impl());
}

// T2 is done and the checks pass. Returns the output of the next action (the reviewers).
export function toReview(p) {
	toT2(p);
	finishT2(p);
	return nx(p);
}

// The test check fails in a touched spec from now on.
export const failChecks = p => stubOutput(p, 't', BOOM, 1);

// T2 is done and the test check fails. Returns the output of the next action (a round).
export function toFailure(p) {
	failChecks(p);
	return toReview(p);
}

// Each reviewer in the output of `next` gives its report. Returns the output of the next action.
export function answer(p, out, reportOf) {
	for (const name of names(out)) result(p, name, reportOf(name));
	return nx(p);
}
export const isReviewer = name => /reviewer(-[0-9a-f]{4}(-\d+)?)?$/.test(name);
export const blockingFor = name => (isReviewer(name) ? BLOCKING : CLEAN);
export const cleanFor = () => CLEAN;
