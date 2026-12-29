import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as close from '../scripts/lib/next-close.mjs';
import {
	cleanup,
	createProject,
	modelOf,
	plan,
	results,
	RUNNER,
	wc,
	writeFile,
} from './helpers.mjs';
import {
	answer,
	CONFIG,
	cleanFor,
	decide,
	finishCode,
	impl,
	names,
	nx,
	RED,
	result,
	text,
} from './next-helpers.mjs';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');

after(cleanup);

// The Expect text goes into the message of each assertion of a test.
const must = (cond, want, out) =>
	assert.ok(cond, `Expect: ${want}\n${typeof out === 'object' ? text(out) : (out ?? '')}`);

const lines = (...list) => `${list.join('\n')}\n`;
const testLine = title => `test('${title}', () => {});`;
// The line `the tests` marks the changed test files of the run for the stub runner.
const MARKER = lines('the tests');

// A plan with the criteria A1 and A2, both with a test. `files` are the test files of the command.
const planWith = (files = '') =>
	plan()
		.replace('- A3 three\n', '')
		.replace('- A3 (holds)\n', '')
		.replace('2 lines', '15 lines')
		.replace('Command: `sh runner.sh {id}`', `Command: \`sh runner.sh {id}${files}\``);

// A PASS run with red, up to the end of its review. `committed` files are in the first commit,
// `untracked` files are written before the start, and `changed` files are written after it. Returns the
// project and the output of the next action.
function toClose({ command, committed = {}, untracked = {}, changed }) {
	const p = createProject({
		config: CONFIG,
		files: { 'a.ts': '', 'runner.sh': RUNNER, 'check.sh': 'exit 0\n', ...committed },
	});
	for (const [path, body] of Object.entries(untracked)) writeFile(p.root, path, body);
	const r = wc(p, ['state', 'start', '--plan', '-'], planWith(command));
	assert.equal(r.status, 0, r.stdout + r.stderr);
	// The preflight, then the start of the implementer: the changed files come after both.
	nx(p);
	nx(p);
	if (Object.keys(untracked).length) decide(p, 'continue', 'keep the dirty files');
	for (const [path, body] of Object.entries(changed)) writeFile(p.root, path, body);
	results(p, { A1: RED.A1, A2: RED.A2 });
	result(p, 'implementer', impl());
	nx(p);
	finishCode(p);
	return { p, out: answer(p, nx(p), cleanFor) };
}

const specPath = p => join(p.root, 'docs', 'specs', 'app.md');

// The spec file of a run that needs no curator.
function specOf({ p, out }, want) {
	must(!names(out).some(n => n.startsWith('curator-spec')), want, out);
	must(existsSync(specPath(p)), want, out);
	return readFileSync(specPath(p), 'utf8');
}

const namesTest = (file, path, title) => file.includes(`Test: ${path} › "${title}"`);
const OLD = lines(testLine('A1 older'));

test('A31: the file of the command comes before an older test', () => {
	const want = 'the entry names the test file of the command';
	const run = toClose({
		command: ' tests/new.test.mjs',
		committed: { 'tests/a-old.test.mjs': OLD },
		changed: {
			'tests/a.test.mjs': MARKER,
			'tests/a-old.test.mjs': `${OLD}${testLine('A1 other')}\n`,
			'tests/new.test.mjs': lines(testLine('A1 new'), testLine('A2 bang')),
		},
	});
	const file = specOf(run, want);
	must(namesTest(file, 'tests/new.test.mjs', 'A1 new'), want, file);
});

test('A32: an older entry with the same ID stays', () => {
	const want = 'the old entry with the same ID does not change';
	const entry = lines(
		'### S1 Alpha behaviour',
		'',
		'Test: tests/a-old.test.mjs › "A1 older"',
		'Run: r0, 2026-01-01'
	);
	const run = toClose({
		command: ' tests/new.test.mjs',
		committed: {
			'tests/a-old.test.mjs': OLD,
			'docs/specs/app.md': `# Spec: app\n\n${entry}`,
		},
		changed: {
			'tests/a.test.mjs': MARKER,
			'tests/a-old.test.mjs': `${OLD}// changed\n`,
			'tests/new.test.mjs': lines(testLine('A1 new'), testLine('A2 bang')),
		},
	});
	const file = specOf(run, want);
	const s1 = file.split(/^(?=### )/m).find(block => block.startsWith('### S1 '));
	must(s1?.trim() === entry.trim(), want, file);
	must(namesTest(file, 'tests/new.test.mjs', 'A1 new'), want, file);
});

test('A33: a fixture string is not a test', () => {
	const want = 'a test call inside a string is not a test';
	const run = toClose({
		changed: {
			'tests/a.test.mjs': lines(
				'the tests',
				`\t"test('A1 fixture', () => {});",`,
				testLine('A1 one fails'),
				testLine('A2 bang fails')
			),
		},
	});
	const file = specOf(run, want);
	must(namesTest(file, 'tests/a.test.mjs', 'A1 one fails'), want, file);
});

test('A34: without a file in the command, the added lines count', () => {
	const want = 'the entry names a test that the run added';
	const run = toClose({
		committed: { 'tests/a-old.test.mjs': OLD },
		changed: {
			'tests/a.test.mjs': MARKER,
			'tests/a-old.test.mjs': `${OLD}// changed\n`,
			'tests/new.test.mjs': lines(testLine('A1 new'), testLine('A2 bang')),
		},
	});
	const file = specOf(run, want);
	must(namesTest(file, 'tests/new.test.mjs', 'A1 new'), want, file);
});

test('A35: an added test comes before an older test of the same file', () => {
	const want = 'the added test comes before the older test';
	const run = toClose({
		command: ' tests/new.test.mjs',
		committed: { 'tests/new.test.mjs': OLD },
		changed: {
			'tests/a.test.mjs': MARKER,
			'tests/new.test.mjs': `${OLD}${lines(testLine('A1 added'), testLine('A2 bang'))}`,
		},
	});
	const file = specOf(run, want);
	must(namesTest(file, 'tests/new.test.mjs', 'A1 added'), want, file);
});

test('A35: an added test comes before an older test of an uncommitted file', () => {
	const want = 'the added test comes before the older test';
	const run = toClose({
		command: ' tests/old.test.mjs',
		untracked: { 'tests/old.test.mjs': OLD },
		changed: {
			'tests/a.test.mjs': MARKER,
			'tests/old.test.mjs': `${OLD}${lines(testLine('A1 added'), testLine('A2 bang'))}`,
		},
	});
	const file = specOf(run, want);
	must(namesTest(file, 'tests/old.test.mjs', 'A1 added'), want, file);
});

test('A35: a file without added lines has no added test', () => {
	const want = 'the added test comes before the older test';
	const cases = [
		// The command names an unchanged file first.
		{ command: ' tests/a-old.test.mjs tests/new.test.mjs', changed: {} },
		// The command names no file, and the run only removes a line of the older file.
		{ changed: { 'tests/a-old.test.mjs': OLD } },
	];
	for (const { command, changed } of cases) {
		const run = toClose({
			command,
			committed: { 'tests/a-old.test.mjs': `${OLD}// removed\n` },
			changed: {
				'tests/a.test.mjs': MARKER,
				...changed,
				'tests/new.test.mjs': lines(testLine('A1 new'), testLine('A2 bang')),
			},
		});
		const file = specOf(run, want);
		must(namesTest(file, 'tests/new.test.mjs', 'A1 new'), want, file);
	}
});

test('A36: the command of the item gives the test of its criterion', () => {
	const want = 'each criterion uses the command of its item';
	const check = { checks: [{ kind: 'test', run: 'true' }] };
	const p = createProject({
		config: {
			version: 1,
			units: { app: { dir: '.', ...check }, web: { dir: 'apps/web', ...check } },
		},
		files: {
			'tests/a-old.test.mjs': lines(testLine('A1 older'), testLine('A2 older')),
			'tests/app.test.mjs': lines(testLine('A1 app'), testLine('A2 decoy')),
			'apps/web/tests/web.test.mjs': lines(testLine('A1 decoy'), testLine('A2 web')),
		},
	});
	const planText = lines(
		'## Acceptance criteria',
		'- A1 one',
		'- A2 two',
		'## Items',
		'### I1 — App part',
		'Criteria: A1',
		'Command: `sh runner.sh {id} tests/app.test.mjs`',
		'### I2 — Web part',
		'Criteria: A2',
		'Unit: web',
		'Command: `sh runner.sh {id} "tests/web.test.mjs"`',
		'## Tests first',
		'Unit: app',
		'Command: `sh runner.sh {id}`'
	);
	must(typeof close.testsOf === 'function', want);
	const run = { red: { files: ['0 tests/a-old.test.mjs'] } };
	const found = close.testsOf(modelOf(p), planText, run);
	const got = found.map(f => `${f.id} ${f.file} ${f.title}`).join('\n');
	must(got === 'A1 tests/app.test.mjs A1 app\nA2 apps/web/tests/web.test.mjs A2 web', want, got);
});

test('A37: 0.40.1', () => {
	const want = 'the changelog has version 0.40.1';
	const changelog = readFileSync(join(PLUGIN, 'CHANGELOG.md'), 'utf8');
	const entry = changelog.split(/^## /m).find(e => e.startsWith('0.40.1 - 2026-12-29\n'));
	must(/spec stage/i.test(entry ?? ''), want, entry);
});
