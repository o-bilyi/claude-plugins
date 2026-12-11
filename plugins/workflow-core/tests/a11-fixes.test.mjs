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
	modelOf,
	plan,
	results,
	runScript,
	stubOutput,
	wc,
	writeFile,
} from './helpers.mjs';
import { coverage, renderCoverage } from '../scripts/lib/coverage.mjs';
import {
	begin,
	CLEAN,
	expect,
	impl,
	MANY_ROUNDS,
	names,
	nx,
	result,
	text,
	toReview,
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
	assert.match(kept.stdout, /Recorded the result of implementer/);
});

test('F1: the result command that next prints has --root with the project', () => {
	const p = begin();
	nx(p);
	assert.ok(text(nx(p)).includes(`--root "${p.realRoot}" result <name> -`));
});

test('F4: state prints a short view; state --json has the full state', () => {
	const p = begin();
	nx(p);
	const short = wc(p, ['state']);
	assert.match(short.stdout, /^run [0-9a-f]{8}: mode=full/);
	assert.match(short.stdout, /awaiting: implementer/);
	assert.match(short.stdout, /state --json/);
	assert.ok(short.stdout.split('\n').length < 20, short.stdout);
	assert.ok(JSON.parse(wc(p, ['state', '--json']).stdout).events.length > 0);
});

test('F5: a prompt names the plan file and does not repeat the plan text', () => {
	const r = nx(begin());
	expect(r, 'workflow-core/plan.md');
	assert.doesNotMatch(text(r), /## Acceptance criteria/);
});

test('F5: a message goes to a file, and the message names the file', () => {
	const p = begin({ config: MANY_ROUNDS });
	nx(p);
	for (let i = 0; i < 70; i++) writeFile(p.root, `tests/s${i}.test.mjs`, 'x\n');
	const many = Array.from(
		{ length: 70 },
		(_, i) => `test at tests/s${i}.test.mjs:1:1\n✖ error ${i} (1ms)\n`
	).join('');
	stubOutput(p, 't', many, 1);
	const r = toReview(p);
	expect(r, 'ACTION: message');
	const file = (r.stdout + r.stderr).match(
		/^Read the file (\S+)\. It has the full message\.$/m
	)?.[1];
	assert.ok(file && existsSync(file), text(r));
	assert.match(readFileSync(file, 'utf8'), /error 69/);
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
	const out = renderCoverage(coverage(modelOf(p), planText));
	assert.match(out, /- A1: no touched test names A1/);
	assert.match(out, /- A2: test\/a\.test\.ts/);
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

test('F10: the planner writes an Items part and no step names in criteria', () => {
	const planner = readFileSync(new URL('../agents/planner.md', import.meta.url), 'utf8');
	assert.match(
		planner.replace(/\s+/g, ' '),
		/write `## Items` when the plan changes two or more units.*no `\(S6\)` step names in the criteria lines/
	);
});
