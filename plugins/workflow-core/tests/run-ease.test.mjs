import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { stepLines } from '../scripts/lib/plan.mjs';
import { agentUsage } from '../scripts/lib/usage.mjs';
import {
	APP,
	cleanup,
	createProject,
	patchRun,
	plan,
	results,
	runOf,
	wc,
	writeFile,
} from './helpers.mjs';
import {
	answer,
	begin,
	cleanFor,
	decide,
	FEW_ROUNDS,
	impl,
	nx,
	RED,
	result,
	toFailure,
	toReview,
} from './next-helpers.mjs';

after(cleanup);

const raw = r => r.stdout + r.stderr;
// The Expect text is the message, so that a failure shows what the output must have.
const must = (ok, want, out) => assert.ok(ok, `Expect: ${want}\n${out}`);
// The line after a label such as `MESSAGE:`.
const lineAfter = (out, label) => out.match(new RegExp(`^${label}:\\n(.*)$`, 'm'))?.[1] ?? '';
const firstQuestion = out => out.match(/^QUESTION: (.*)$/m)?.[1] ?? '';
const readLine = /^Read the file (\S+)\. It has the full message\.$/;
const check = (p, text) => raw(wc(p, ['plan', 'check', '--plan', '-'], text));
const withReuse = line => plan().replace('- none found', line);

function toWrongTest(p) {
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, RED);
	result(p, 'implementer', impl('Stop: wrong test — A2 checks the wrong file'));
	return nx(p);
}

test('A1: the open message of a round is one Read line, and the file has the round text', () => {
	const out = raw(toFailure(begin()));
	const prompt = out.match(/Read the file (\S+)\. It has your full prompt\./)?.[1];
	const line =
		readFileSync(prompt, 'utf8').match(/^The open message for you:\n\n(.*)$/m)?.[1] ?? '';
	must(readLine.test(line), 'message body is one Read line', out);
	const file = line.match(readLine)[1];
	must(
		existsSync(file) && readFileSync(file, 'utf8').includes('boom'),
		'the file has the failure',
		out
	);
});

test('A2: a decision message is one Read line, and the file has the words of the user', () => {
	const p = begin();
	toWrongTest(p);
	const out = raw(decide(p, 'continue', 'fix the name'));
	const line = lineAfter(out, 'MESSAGE');
	must(readLine.test(line), 'decision message is one Read line', out);
	must(
		readFileSync(line.match(readLine)[1], 'utf8').includes('User decision: fix the name'),
		'the file has the words of the user',
		out
	);
});

test('A3: each reviewer prompt is one line that names a file', () => {
	const out = raw(toReview(begin()));
	const lines = [...out.matchAll(/^PROMPT:\n(.*)$/gm)].map(m => m[1]);
	const one = /^You are \S+\. Read the file (\S+)\. It has your full prompt\.$/;
	must(lines.length > 0 && lines.every(l => one.test(l)), 'long prompt is one Read line', out);
	for (const l of lines) {
		must(
			readFileSync(l.match(one)[1], 'utf8').includes('Review the current change'),
			'the file has the review prompt',
			out
		);
	}
});

test('A4: the start prompt of the implementer stays inline', () => {
	const out = raw(nx(begin()));
	must(out.includes('Write the tests and the stubs of the plan'), 'the prompt is inline', out);
	must(
		/Run `node "[^"]+" red`, and fix the tests until it prints `RED: red`/.test(out),
		'the prompt tells the implementer to run red',
		out
	);
	must(!out.includes('`next` runs `red`'), 'next no longer runs red after the report', out);
	must(!/Read the file \S+\. It has your full prompt/.test(out), 'the prompt is inline', out);
});

test('A5: implementer.md has the red lessons', () => {
	const file = readFileSync(new URL('../agents/implementer.md', import.meta.url), 'utf8');
	const missing = [
		'first failing assertion',
		'message of that assertion',
		'always passes',
		'git status',
		'git add',
		'Stop: wrong test',
	].filter(s => !file.includes(s));
	must(missing.length === 0, 'implementer.md has the red lessons', `missing: ${missing}`);
});

test('A6: the stop question ends with ?', () => {
	const out = raw(toWrongTest(begin()));
	assert.equal(
		firstQuestion(out),
		'The implementer says that a test is wrong. Do you agree that the test must change?',
		`Expect: stop question ends with ?\n${out}`
	);
});

test('A7: the round question ends with ?, and the old text stays below it', () => {
	const p = begin({ config: FEW_ROUNDS });
	toFailure(p);
	result(p, 'implementer', impl());
	const out = raw(nx(p));
	must(firstQuestion(out).endsWith('?'), 'round question ends with ?', out);
	must(out.includes('no round left'), 'the old text stays below the question', out);
});

test('A8: agentUsage counts the tokens without the cache reads', () => {
	const file = new URL('./fixtures/agent-hook/usage.jsonl', import.meta.url);
	const { tokens, output, cacheRead } = agentUsage(file);
	assert.deepEqual(
		{ tokens, output, cacheRead },
		{ tokens: 334, output: 34, cacheRead: 900 },
		'Expect: tokens 334 without cache reads'
	);
});

test('A9: the report line shows the cache reads', () => {
	const p = begin();
	const out = toReview(p);
	const tag = `-${runOf(p).id.slice(0, 4)}`;
	patchRun(p, {
		agents: {
			[`implementer${tag}`]: { seconds: 192, tokens: 412000, output: 6000, cacheRead: 2000000 },
		},
	});
	answer(p, out, cleanFor);
	const report = readFileSync(join(p.root, '.git', 'workflow-core', 'report.md'), 'utf8');
	must(
		report.includes('412k tokens (6k output, 2000k cache reads)'),
		'cache reads in the report line',
		report
	);
});

test('A10: a Reuse map line that starts with a criterion ID is not a duplicate', () => {
	const p = createProject({ config: APP, files: { 'a.ts': '' } });
	const out = check(p, withReuse('- A1 is read by the new code'));
	must(!out.includes('used two times'), 'no duplicate ID problem', out);
});

test('A11: a path under the state dir counts as existing', () => {
	const p = createProject({ config: APP, files: { 'a.ts': '' } });
	writeFile(p.root, '.git/workflow-core/sessions/x', '');
	const out = check(p, withReuse('- `sessions/` holds the files'));
	must(!out.includes('sessions/'), 'no missing path problem', out);
});

test('A12: the same criterion ID two times in the criteria part is still a problem', () => {
	const p = createProject({ config: APP, files: { 'a.ts': '' } });
	const out = check(p, plan().replace('- A3 three', '- A1 again'));
	must(out.includes('the ID A1 is used two times'), 'the duplicate ID problem stays', out);
});

test('A13: a Files line on the next, indented line counts for the step', () => {
	const [step] = stepLines('## Steps\n- S1 edit `a.ts`\n  Files: `a.ts`\n');
	must(
		step.text.includes('Files: `a.ts`'),
		'Files on the next line counts for the step',
		step.text
	);
});
