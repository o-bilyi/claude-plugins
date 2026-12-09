import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { cleanup, createProject, runScript, stubOutput, writeFile } from './helpers.mjs';

after(cleanup);

const APP = { version: 1, app: { checks: [{ kind: 'test', run: 'true' }] } };

// The stub test runner: prints out/<id>.out and exits with out/<id>.code (0 when there is none). In the
// copy of the red state (a linked worktree, where .git is a file) it uses out/<id>.red.* instead, unless
// the test file was changed: that changed test is a weaker one, and it gets the current results.
const RUNNER = `f="$STUB_DIR/$1"
[ -f .git ] && grep -qx 'the tests' tests/a.test.mjs && f="$f.red"
[ -f "$f.out" ] && cat "$f.out"
exit "$(cat "$f.code" 2>/dev/null || echo 0)"
`;

const plan = ({ mode = 'full', kind = 'feature', extra = '' } = {}) =>
	[
		'## Interview',
		'Why: the task needs it',
		'Approach: the smallest change',
		'- Q: Which files? — A: a.ts',
		'## Steps',
		'- S1 write the tests',
		'- S2 edit `a.ts`',
		'## Tasks',
		'- T1: S1',
		'- T2: S2',
		'## Reuse map',
		'- none found',
		'## Acceptance criteria',
		'- A1 one',
		'- A2 two',
		'- A3 three',
		'## Tests first',
		'Command: `sh runner.sh {id}`',
		'- A1 Expect: boom',
		'- A2 Expect: bang',
		'- A3 (holds)',
		'## Out of scope',
		'- nothing',
		'## Size estimate',
		'10 lines',
		extra,
		'## Execution',
		`Mode: ${mode}`,
		`Kind: ${kind}`,
		'',
	].join('\n');

const RED = { A1: ['AssertionError: boom', 1], A2: ['bang failed', 1], A3: ['ok', 0] };
const GREEN = { A1: ['ok', 0], A2: ['ok', 0], A3: ['ok', 0] };

const env = p => ({ STUB_DIR: join(p.sandbox, 'out') });
const wc = (p, args, input) => runScript('wc.mjs', args, { root: p.root, input, env: env(p) });
const json = r => JSON.parse(r.stdout);
// The first results of a project are the ones of the red state: the copy of the red code gets them too.
const results = (p, map) => {
	for (const [id, [out, code]] of Object.entries(map)) {
		if (!existsSync(join(p.sandbox, 'out', `${id}.red.out`))) stubOutput(p, `${id}.red`, out, code);
		stubOutput(p, id, out, code);
	}
};

// A run with a plan, and the test files that T1 wrote.
function start(text = plan(), { config = APP, tests = true } = {}) {
	const p = createProject({ config, files: { 'a.ts': '', 'runner.sh': RUNNER } });
	const r = wc(p, ['state', 'start', '--plan', '-'], text);
	assert.equal(r.status, 0, r.stdout + r.stderr);
	if (tests) writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	writeFile(p.root, 'a.ts', 'export const stub = 1;\n');
	return p;
}

describe('wc.mjs red', () => {
	test('A4: red tests print RED: red, keep the hashes of the test files only', () => {
		const p = start();
		results(p, RED);
		const r = wc(p, ['red']);
		assert.equal(r.status, 0, r.stdout);
		assert.match(r.stdout, /^RED: red\n/);
		assert.match(r.stdout, /A1: fails with the Expect text/);
		assert.match(r.stdout, /A3: holds/);
		assert.match(r.stdout, /not tests.*a\.ts/);
		assert.match(r.stdout, /NEXT: continue\n$/);
		const red = json(wc(p, ['state', '--json'])).red;
		assert.equal(red.status, 'red');
		assert.equal(red.files.length, 1);
		assert.match(red.files[0], /^[0-9a-f]+ tests\/a\.test\.mjs$/);
	});

	test('A4: red prints a warning when no touched test file exists to guard', () => {
		const p = start(plan(), { tests: false });
		results(p, RED);
		const r = wc(p, ['red']);
		assert.match(r.stdout, /warning: no touched test file to guard.*\nNEXT: continue\n$/);
	});

	test('A5: a test that passes, or fails without its Expect text, prints NEXT: fix', () => {
		const p = start();
		results(p, { ...RED, A1: ['ok', 0], A2: ['something else', 1] });
		const r = wc(p, ['red']);
		assert.equal(r.status, 1);
		assert.match(r.stdout, /RED: not-red/);
		assert.match(r.stdout, /A1: the test passes before the code/);
		assert.match(r.stdout, /A2: the output does not contain the Expect text: bang/);
		assert.match(r.stdout, /NEXT: fix\n$/);
		assert.equal(json(wc(p, ['state', '--json'])).red, undefined);
		results(p, RED);
		assert.match(wc(p, ['red']).stdout, /RED: red/);
	});

	test('A6: a load error is not a right failure, even with the Expect text', () => {
		for (const out of ["Cannot find module './a.ts' boom", 'SyntaxError: boom']) {
			const p = start();
			results(p, { ...RED, A1: [out, 1] });
			const r = wc(p, ['red']);
			assert.equal(r.status, 1);
			assert.match(r.stdout, /A1: the test fails with a load error/);
			assert.match(r.stdout, /NEXT: fix\n$/);
		}
	});

	test('A7: a (holds) test that fails at the red call prints NEXT: fix', () => {
		const p = start();
		results(p, { ...RED, A3: ['broken', 1] });
		const r = wc(p, ['red']);
		assert.equal(r.status, 1);
		assert.match(r.stdout, /A3: a \(holds\) test fails before the code/);
		assert.match(r.stdout, /NEXT: fix\n$/);
	});

	test('A8: after red, passing tests print RED: green; a stub change is not a test change', () => {
		const p = start();
		results(p, RED);
		wc(p, ['red']);
		results(p, GREEN);
		writeFile(p.root, 'a.ts', 'export const real = 2;\n');
		const r = wc(p, ['red']);
		assert.equal(r.status, 0, r.stdout);
		assert.match(r.stdout, /^RED: green\n[\s\S]*NEXT: continue\n$/);
		results(p, { ...GREEN, A2: ['still bad', 1] });
		const failing = wc(p, ['red']);
		assert.equal(failing.status, 1);
		assert.match(
			failing.stdout,
			/RED: still-failing[\s\S]*A2: the test fails\n.*still bad[\s\S]*NEXT: fix/
		);
	});

	test('A9: a changed test file asks; red --accept records it; then green', () => {
		const p = start();
		results(p, RED);
		wc(p, ['red']);
		assert.equal(wc(p, ['red', '--accept']).status, 2);
		results(p, GREEN);
		writeFile(p.root, 'tests/a.test.mjs', 'a weaker test\n');
		const asked = wc(p, ['red']);
		assert.equal(asked.status, 0);
		assert.match(asked.stdout, /RED: test-changed\nNEXT: ask \(.*tests\/a\.test\.mjs/);
		assert.equal(wc(p, ['state', 'get', 'asked']).stdout, 'true\n');
		assert.match(wc(p, ['red', '--accept']).stdout, /RED: accepted\nNEXT: continue/);
		assert.match(wc(p, ['red']).stdout, /^RED: green\n/);
		const events = json(wc(p, ['state', '--json'])).events.map(e => e.text);
		assert.ok(events.some(t => /^accepted: tests\/a\.test\.mjs/.test(t)));
	});

	test('A11: red exits 2 in a quick run, a bug run, and with process.testsFirst off', () => {
		const bug = plan({
			kind: 'bug',
			extra: '## Reproduction\nCommand: `false`\n## Root cause\nHypothesis: the loop',
		});
		for (const p of [
			start(plan({ mode: 'quick' })),
			start(bug),
			start(plan(), { config: { ...APP, process: { testsFirst: 'off' } } }),
		]) {
			const r = wc(p, ['red']);
			assert.equal(r.status, 2);
			assert.match(r.stderr, /red needs a tests-first run/);
		}
	});

	test('A12: the ledger shows the red state; metrics record keeps red', () => {
		const p = start();
		results(p, RED);
		wc(p, ['red']);
		const ledger = join(p.realRoot, '.git/workflow-core/progress.md');
		assert.match(readFileSync(ledger, 'utf8'), /tests first: red - 1 test file/);
		results(p, GREEN);
		wc(p, ['red']);
		const entry = json(wc(p, ['metrics', 'record', '-', '--json'], '{"result":"PASS"}'));
		assert.deepEqual(entry.red, { status: 'green', changed: [] });
	});
});

describe('wc.mjs repro with Expect', () => {
	const bug = (expect = 'boom') =>
		plan({
			kind: 'bug',
			extra: `## Reproduction\nCommand: \`sh runner.sh A1\`\nExpect: ${expect}\n## Root cause\nHypothesis: the loop`,
		});

	test('A10: a failure without the Expect text, or a load error, prints NEXT: fix', () => {
		const p = start(bug('boom'));
		results(p, { A1: ['something else', 1] });
		const r = wc(p, ['repro']);
		assert.equal(r.status, 1);
		assert.match(r.stdout, /REPRO: wrong-failure[\s\S]*Expect text: boom\)\n$/);
		results(p, { A1: ['SyntaxError: boom', 1] });
		assert.match(wc(p, ['repro']).stdout, /NEXT: fix \(the test fails with a load error/);
		assert.equal(json(wc(p, ['state', '--json'])).repro, undefined);
		results(p, { A1: ['AssertionError: boom', 1] });
		assert.match(wc(p, ['repro']).stdout, /REPRO: reproduced/);
	});

	test('A10: repro prints a warning when no touched test file exists to guard', () => {
		const p = start(bug(), { tests: false });
		results(p, { A1: ['boom', 1] });
		assert.match(wc(p, ['repro']).stdout, /REPRO: reproduced[\s\S]*warning: no touched test file/);
	});

	test('A10: repro --accept records the new hashes after a test change', () => {
		const p = start(bug());
		results(p, { A1: ['boom', 1] });
		wc(p, ['repro']);
		assert.equal(wc(p, ['repro', '--accept']).status, 2);
		results(p, { A1: ['ok', 0] });
		writeFile(p.root, 'tests/a.test.mjs', 'a changed test\n');
		assert.match(wc(p, ['repro']).stdout, /REPRO: test-changed\nNEXT: ask/);
		assert.match(wc(p, ['repro', '--accept']).stdout, /REPRO: accepted\nNEXT: continue/);
		assert.match(wc(p, ['repro']).stdout, /REPRO: fixed\nNEXT: continue/);
	});
});
