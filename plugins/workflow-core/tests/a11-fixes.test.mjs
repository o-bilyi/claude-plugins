import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import {
	APP,
	cleanup,
	createProject,
	git,
	plan,
	results,
	runScript,
	wc,
	writeFile,
} from './helpers.mjs';
import {
	begin,
	CLEAN,
	expect,
	FAIL,
	impl,
	MANY_ROUNDS,
	names,
	nx,
	PASS,
	result,
	tester,
	text,
	toReview,
	toTester,
} from './next-helpers.mjs';

after(cleanup);

const nameOf = r => text(r).match(/^NAME: (\S+)/m)[1];

test('F1: result outside a project exits 1 and records nothing; --root records', () => {
	const p = begin();
	const name = nameOf(nx(p));
	const away = mkdtempSync(join(tmpdir(), 'wc-away-'));
	const lost = runScript('wc.mjs', ['result', name, '-'], { root: away, input: impl() });
	assert.equal(lost.status, 1, text(lost));
	assert.match(lost.stderr, /not a project/);
	const kept = runScript('wc.mjs', ['--root', p.root, 'result', name, '-'], {
		root: away,
		input: impl(),
	});
	assert.equal(kept.status, 0, text(kept));
	assert.match(kept.stdout, /Recorded the result of implementer-T1/);
});

test('F1: every result command that next prints has --root with the project', () => {
	const p = begin();
	const r = nx(p);
	assert.ok(text(r).includes(`--root "${p.realRoot}" result implementer-T1-`), text(r));
});

test('F4: state prints a short view; state --json has the full state', () => {
	const p = begin();
	nx(p);
	const short = wc(p, ['state']);
	assert.match(short.stdout, /^run [0-9a-f]{8}: mode=full/);
	assert.match(short.stdout, /awaiting: implementer-T1/);
	assert.match(short.stdout, /state --json/);
	assert.ok(short.stdout.split('\n').length < 20, short.stdout);
	assert.ok(JSON.parse(wc(p, ['state', '--json']).stdout).events.length > 0);
});

test('F5: a prompt names the plan file and does not repeat the plan text', () => {
	const r = nx(begin());
	expect(r, 'workflow-core/plan.md');
	assert.doesNotMatch(text(r), /## Acceptance criteria/);
});

test('F5: a message of more than 60 lines goes to a file, and the message names the file', () => {
	const p = begin({ config: MANY_ROUNDS });
	toTester(p);
	const many = Array.from(
		{ length: 70 },
		(_, i) => `- [caused] app — tsc: a.ts: TS2322: error ${i}`
	);
	result(
		p,
		'tester',
		tester('## Failures', ...many, '', 'RESULT: FAIL (70 caused, 0 unsure, 0 pre-existing)')
	);
	const r = nx(p);
	expect(r, 'ACTION: message');
	const file = text(r).match(
		/The full text \(\d+ lines, with the output of each test\) is in (\S+)\. Read it\./
	)?.[1];
	assert.ok(file && existsSync(file), text(r));
	assert.match(readFileSync(file, 'utf8'), /error 69/);
});

test('F6: a second tester in one run gets a new name', () => {
	const p = begin({ config: MANY_ROUNDS });
	const first = nameOf(toTester(p));
	result(p, 'tester', FAIL);
	nx(p);
	result(p, 'implementer-T2', impl());
	const second = nameOf(nx(p));
	assert.match(first, /^tester-[0-9a-f]{4}$/);
	assert.equal(second, `${first}-2`);
	assert.equal(result(p, second, PASS).status, 0);
});

test('F7: the Stop hook is silent while a run is open', () => {
	const p = begin();
	nx(p);
	writeFile(p.root, 'a.ts', 'broken\n');
	const r = runScript('verify-changed.mjs', [], {
		root: p.root,
		input: '{}',
		env: { STUB_FAIL: 'tsc vitest node sh' },
	});
	assert.equal(r.status, 0, text(r));
	assert.equal(r.stderr, '');
});

test('F3: plan check does not check the paths in the criteria and Tests first parts', () => {
	const p = createProject({ config: APP, files: { 'a.ts': '' } });
	const text = plan().replace(
		'- A1 it works (manual)',
		'- A1 the fixture `src/cart.ts` is read (manual)'
	);
	const r = wc(p, ['plan', 'check', '--plan', '-'], text);
	assert.doesNotMatch(r.stdout, /src\/cart\.ts/);
});

test('F8: coverage counts only the test lines that the change adds', () => {
	const p = createProject({
		config: { ...APP, process: { testsFirst: 'off' } },
		files: { 'a.ts': '' },
	});
	writeFile(p.root, 'test/a.test.ts', "test('A1: an old test of an old plan', () => {});\n");
	git(p.root, ['add', '-A']);
	git(p.root, ['commit', '-q', '-m', 'old tests']);
	const planText = plan().replace('- A1 it works (manual)', '- A1 adds\n- A2 rounds');
	assert.equal(wc(p, ['state', 'start', '--plan', '-'], planText).status, 0);
	writeFile(
		p.root,
		'test/a.test.ts',
		"test('A1: an old test of an old plan', () => {});\ntest('A2: rounds', () => {});\n"
	);
	const r = wc(p, ['coverage']);
	assert.match(r.stdout, /- A1: no touched test names A1/);
	assert.match(r.stdout, /- A2: test\/a\.test\.ts/);
});

test('F2: the planner checks its SAY block with say before it sends it', () => {
	const planner = readFileSync(new URL('../agents/planner.md', import.meta.url), 'utf8');
	assert.match(planner, /Before you send a `SAY:` block, run `node "<wc>" say understand -`/);
});

test('F9: the wait action tells the main session to record a finished agent itself', () => {
	const p = begin();
	const [first] = names(toReview(p));
	const r = nx(p);
	expect(r, 'ACTION: wait');
	expect(r, 'yourself, with the final report of that agent on stdin, word for word');
	expect(r, `--root "${p.realRoot}" result <name> -`);
	assert.equal(result(p, first, CLEAN).status, 0);
});

test('F10: the simplifier uses only the category reuse, and the planner puts a criterion after its code', () => {
	const read = f =>
		readFileSync(new URL(`../agents/${f}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
	assert.match(read('simplifier.md'), /Each finding has the category `reuse`/);
	assert.match(
		read('planner.md'),
		/Name a criterion in the task that adds the last code that its test uses/
	);
});
