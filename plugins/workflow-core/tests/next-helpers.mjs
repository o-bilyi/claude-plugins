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

export function begin({ plan: planText = plan(), config = CONFIG, clear = true, files } = {}) {
	const p = createProject({
		config,
		files: { 'a.ts': '', 'runner.sh': RUNNER, 'check.sh': CHECK_SH, ...files },
	});
	wc(p, ['state', 'start', '--plan', '-'], planText);
	if (clear) wc(p, ['next'], '');
	return p;
}

// The tests stage is done with test files that fail as they must. Returns the output of the next action
// (the message to the implementer to write the code).
export function toCode(p, report = impl()) {
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, RED);
	result(p, 'implementer', report);
	return nx(p);
}

// The implementer gives its result, with the code that makes the tests pass.
export function finishCode(p) {
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	results(p, GREEN);
	result(p, 'implementer', impl());
}

// The code stage is done and the checks pass. Returns the output of the next action (the reviewers).
export function toReview(p) {
	toCode(p);
	finishCode(p);
	return nx(p);
}

// The test check fails in a touched spec from now on.
export const failChecks = p => stubOutput(p, 't', BOOM, 1);

// The code stage is done and the test check fails. Returns the output of the next action (a round).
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

const ITEMS = [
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
// A tests-first plan with two items: I1 has A1 and A2, I2 has A3.
export const ITEM_PLAN = plan({ tasks: false, extra: ITEMS }).replace(
	'- A3 (holds)',
	'- A3 Expect: boom'
);
export const SUMMARY_I1 = 'Exports parse() in a.ts';
export const itemImpl = (summary = SUMMARY_I1, extra = '') =>
	impl(`${extra}\n\n**Item summary**\n${summary}`);

export const SHOULD = CLEAN.replace(
	'## Should fix\nnone',
	'## Should fix\n- F1 [correctness] a.ts:1 — it is odd — a call may fail — fix it'
);
export const shouldFor = name => (isReviewer(name) ? SHOULD : CLEAN);

// I1 is done and reviewed. Returns the output of the next action: the item ask when the reviewers give
// should-fix findings (the default), the start of I2 when `reportOf` gives clean reports.
export function toItemAsk(p, reportOf = shouldFor) {
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, { A1: RED.A1, A2: RED.A2 });
	result(p, 'implementer-I1', itemImpl());
	nx(p);
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	results(p, { A1: GREEN.A1, A2: GREEN.A2 });
	result(p, 'implementer-I1', itemImpl());
	return answer(p, nx(p), reportOf);
}

// The user says "continue" at the item ask. Returns the output of the start of the next item.
export const toI2 = p => (toItemAsk(p), decide(p, 'continue', 'go on'));

// I2 gives its tests and its code. Returns the output of the next action (the reviewers of I2).
export function toI2Review(p) {
	toI2(p);
	writeFile(p.root, 'tests/b.test.mjs', 'the tests\n');
	results(p, { A3: ['AssertionError: boom', 1] });
	result(p, 'implementer-I2', itemImpl('Uses parse() in a.ts'));
	nx(p);
	writeFile(p.root, 'a.ts', 'export const y = 2;\n');
	results(p, GREEN);
	result(p, 'implementer-I2', itemImpl('Uses parse() in a.ts'));
	return nx(p);
}
