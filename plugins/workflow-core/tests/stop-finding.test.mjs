import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanup, json, patchRun, plan, recordRun, wc, writeFile } from './helpers.mjs';
import {
	answer,
	begin,
	blockingFor,
	cleanFor,
	CONFIG,
	decide,
	impl,
	isReviewer,
	MANY_ROUNDS,
	names,
	nx,
	result,
	review,
	text,
	toReview,
} from './next-helpers.mjs';

after(cleanup);

const PLUGIN = fileURLToPath(new URL('..', import.meta.url));
const read = path => readFileSync(join(PLUGIN, path), 'utf8');
const STOP = impl('Stop: wrong finding — reviewer B1 — a.ts:1 checks the input');

// Fails with a message that starts with the Expect text of the criterion, then the output.
const must = (condition, expectText, out) =>
	assert.ok(condition, `${expectText}\n${typeof out === 'string' ? out : text(out)}`);

// The review found B1, and implementer-fix gives its result.
function fixResult(report) {
	const p = begin({ config: MANY_ROUNDS });
	answer(p, toReview(p), blockingFor);
	result(p, 'implementer-fix', report);
	return p;
}

test('A1: a wrong finding Stop asks the user', () => {
	const r = nx(fixResult(STOP));
	must(text(r).includes('ACTION: ask'), 'a wrong finding Stop asks the user', r);
	must(
		text(r).includes('reviewer B1 — a.ts:1 checks the input'),
		'a wrong finding Stop asks the user: the question has the reason',
		r
	);
	must(!text(r).includes('ACTION: agents'), 'a wrong finding Stop asks the user: no check runs', r);
});

test('A2: decide continue sends the words to implementer-fix', () => {
	const p = fixResult(STOP);
	nx(p);
	const refused = decide(p, 'accept', 'x');
	must(
		refused.status === 2 && text(refused).includes('continue, stop'),
		'decide continue sends the words to implementer-fix: accept is refused with continue, stop',
		refused
	);
	const sent = decide(p, 'continue', 'drop B1');
	must(
		text(sent).includes('ACTION: message') && /TO: implementer-fix/.test(text(sent)),
		'decide continue sends the words to implementer-fix',
		sent
	);
	must(
		text(sent).includes('User decision: drop B1'),
		'decide continue sends the words to implementer-fix: the decision is in the message',
		sent
	);
});

test('A3: the review prompt has no disputed findings', () => {
	const p = fixResult(impl());
	const prompt = nx(p);
	must(prompt.status === 0, 'the review prompt has no disputed findings: next runs', prompt);
	must(!/disputed/i.test(text(prompt)), 'the review prompt has no disputed findings', prompt);
	must(
		!text(prompt).includes('(confirms'),
		'the review prompt has no disputed findings: no confirms',
		prompt
	);
});

test('A4: a confirms suffix starts the fix round', () => {
	const p = begin({ config: MANY_ROUNDS });
	const confirming = review(
		'- B1 [correctness] a.ts:1 — it breaks — a call fails — fix (confirms reviewer B7)',
		'REVIEW: BLOCKING (1)'
	);
	const r = answer(p, toReview(p), name => (isReviewer(name) ? confirming : cleanFor()));
	must(
		text(r).includes('ACTION: agent') && text(r).includes('implementer-fix'),
		'a confirms suffix starts the fix round',
		r
	);
	must(
		!text(r).includes('ACTION: message'),
		'a confirms suffix starts the fix round: no message',
		r
	);
});

test('A5: a Disputed findings section starts no dispute', () => {
	const p = fixResult(impl('**Disputed findings**\n- reviewer B9 — proof — it works'));
	const r = nx(p);
	must(
		text(r).includes('ACTION: agents'),
		'a Disputed findings section starts no dispute: the review starts',
		r
	);
	must(!text(r).includes('ACTION: message'), 'a Disputed findings section starts no dispute', r);
});

test('A6: old dispute data shows no Disputes part and no dispute metrics', () => {
	const p = begin({ config: MANY_ROUNDS });
	nx(p);
	const base = {
		reviewer: 'acme:style',
		severity: 'blocking',
		path: 'a.ts:3',
		category: 'correctness',
	};
	patchRun(p, {
		pass: 2,
		findings: [
			{
				...base,
				id: 'reviewer B1',
				summary: 'it breaks',
				pass: 1,
				round: 0,
				disputed: { evidence: 'the input is checked', round: 0 },
			},
			{
				...base,
				id: 'reviewer B2',
				summary: 'it breaks',
				pass: 2,
				round: 1,
				confirms: 'reviewer B1',
			},
		],
	});
	const ledger = readFileSync(join(p.realRoot, '.git/workflow-core/progress.md'), 'utf8');
	must(
		!ledger.includes('## Disputes'),
		'old dispute data shows no Disputes part and no dispute metrics',
		ledger
	);
	must(
		!ledger.includes('[disputed]'),
		'old dispute data shows no Disputes part and no dispute metrics: no mark',
		ledger
	);
	recordRun(p, '{}');
	const metrics = wc(p, ['metrics', '--json']);
	const summary = json(metrics).summary;
	must(
		!('disputes' in summary) && !('confirmedDisputes' in summary),
		'old dispute data shows no Disputes part and no dispute metrics',
		metrics
	);
	const shown = wc(p, ['metrics']);
	must(
		!/disputes:/.test(text(shown)),
		'old dispute data shows no Disputes part and no dispute metrics: no line',
		shown
	);
});

test('A7: the red step proved the criteria', () => {
	const p = begin({ config: MANY_ROUNDS });
	const prompt = toReview(p);
	const line = 'COVERAGE: the red step proved the criteria (RED: green)';
	must(text(prompt).includes(line), 'the red step proved the criteria: the review prompt', prompt);
	must(
		!text(prompt).includes('acceptance criteria have a test'),
		'the red step proved the criteria: no ID-text count in the prompt',
		prompt
	);
	const out = answer(p, prompt, cleanFor);
	const report = readFileSync(text(out).match(/Details: (.+)/)[1], 'utf8');
	must(report.includes(line), 'the red step proved the criteria: the report', report);
	must(
		!report.includes('acceptance criteria have a test'),
		'the red step proved the criteria: no ID-text count in the report',
		report
	);
});

test('A8: a run without tests first keeps the ID-text coverage', () => {
	const p = begin({
		plan: plan({ tests: false, tasks: false }),
		config: { ...CONFIG, process: { testsFirst: 'off' } },
	});
	const [name] = names(nx(p));
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	result(p, name, impl());
	const r = nx(p);
	must(
		text(r).includes('COVERAGE: 0/3 acceptance criteria have a test'),
		'a run without tests first keeps the ID-text coverage',
		r
	);
});

test('A9: the version is 0.29.0', () => {
	const version = JSON.parse(read('.claude-plugin/plugin.json')).version;
	must(version === '0.29.0', `the version is 0.29.0 (plugin.json has ${version})`, '');
	must(
		/^## 0\.29\.0\b/m.test(read('CHANGELOG.md')),
		'the version is 0.29.0: the CHANGELOG heading',
		''
	);
});

test('A10: the docs name no dispute', () => {
	const files = [
		'agents/implementer.md',
		'agents/reviewer.md',
		'templates/prompts/reviewer.md',
		'docs/reference.md',
		'docs/design.md',
		'README.md',
		'skills/feature-workflow/SKILL.md',
	];
	for (const file of files) {
		const body = read(file);
		must(
			!/disput/i.test(body) && !body.includes('(confirms'),
			`the docs name no dispute (${file})`,
			''
		);
	}
	must(
		read('agents/implementer.md').includes('Stop: wrong finding'),
		'the docs name no dispute: implementer.md has Stop: wrong finding',
		''
	);
});
