import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { snapshotTree, withCopy } from '../scripts/lib/replay.mjs';
import { testCount } from '../scripts/lib/repro.mjs';
import { cleanup, createProject, git, runScript, writeFile } from './helpers.mjs';

after(cleanup);

const APP = { version: 1, app: { checks: [{ kind: 'test', run: 'true' }] } };
const COMMAND = "node --test --test-name-pattern '^{id}\\b' tests/sum.test.mjs";
const STUB = 'export const sum = () => 0;\n';
const REAL = 'export const sum = (a, b) => a + b;\n';
const IGNORED = 'node_modules/\ndist/\n';

const failing = id => `test('${id}: adds', () => { assert.equal(sum(1, 2), 3, 'boom'); });`;
const weak = id => `test('${id}: adds', () => {});`;
const holding = id => `test('${id}: stays', () => { assert.ok(true); });`;
const testFile = (tests, head = '') =>
	[
		"import assert from 'node:assert/strict';",
		"import { test } from 'node:test';",
		"import { sum } from '../src/sum.mjs';",
		head,
		...tests,
		'',
	].join('\n');

const featurePlan = (criteria = ['A1 Expect: boom']) =>
	[
		'## Interview',
		'Why: the task needs it',
		'Approach: the smallest change',
		'- Q: Which files? — A: src/sum.mjs',
		'## Steps',
		'- S1 write the tests',
		'- S2 edit `src/sum.mjs`',
		'## Tasks',
		'- T1: S1',
		'- T2: S2',
		'## Reuse map',
		'- none found',
		'## Acceptance criteria',
		...criteria.map(c => `- ${c.split(' ')[0]} one`),
		'## Tests first',
		'Unit: app',
		`Command: \`${COMMAND}\``,
		...criteria.map(c => `- ${c}`),
		'## Out of scope',
		'- nothing',
		'## Size estimate',
		'10 lines',
		'## Execution',
		'Mode: full',
		'Kind: feature',
		'',
	].join('\n');

const bugPlan = [
	'## Interview',
	'Why: the bug',
	'Approach: the smallest change',
	'- Q: Which files? — A: src/sum.mjs',
	'## Steps',
	'- S1 write the test',
	'- S2 edit `src/sum.mjs`',
	'## Reuse map',
	'- none found',
	'## Acceptance criteria',
	'- A1 one',
	'## Reproduction',
	`Command: \`${COMMAND.replace('{id}', 'A1')}\``,
	'Expect: boom',
	'## Root cause',
	'Hypothesis: the sum',
	'## Out of scope',
	'- nothing',
	'## Size estimate',
	'10 lines',
	'## Execution',
	'Mode: full',
	'Kind: bug',
	'',
].join('\n');

// The child `node --test` must print a readable report, not the format for a parent runner.
const wc = (p, args, input) =>
	runScript('wc.mjs', args, { root: p.root, input, env: { NODE_TEST_CONTEXT: undefined } });

// A run with a plan, the stub code, and the test file that T1 wrote.
function start({ text = featurePlan(), files = {}, tests = testFile([failing('A1')]) } = {}) {
	const p = createProject({
		config: APP,
		files: { '.gitignore': IGNORED, 'src/sum.mjs': STUB, ...files },
	});
	const r = wc(p, ['state', 'start', '--plan', '-'], text);
	assert.equal(r.status, 0, r.stdout + r.stderr);
	writeFile(p.root, 'tests/sum.test.mjs', tests);
	return p;
}

const refOf = (p, name) => {
	try {
		return git(p.root, ['rev-parse', '--verify', '--quiet', name]).trim();
	} catch {
		return null;
	}
};
const runRef = (p, name) =>
	`refs/workflow-core/${JSON.parse(wc(p, ['state', '--json']).stdout).id}/${name}`;
const treeState = p =>
	[
		['status', '--porcelain'],
		['ls-files', '-s'],
		['rev-parse', 'HEAD'],
		['symbolic-ref', 'HEAD'],
	].map(args => git(p.root, args));
const worktrees = p => git(p.root, ['worktree', 'list']).trim().split('\n');
const asked = out => /NEXT: ask/.test(out);

test('A1: red keeps a snapshot commit in refs/workflow-core/red and changes nothing else', () => {
	const p = start();
	const before = treeState(p);
	const r = wc(p, ['red']);
	assert.match(r.stdout, /^RED: red\n/, r.stdout);
	const sha = refOf(p, runRef(p, 'red'));
	assert.ok(sha, 'snapshot: the red ref of the run does not name a commit');
	assert.ok(
		wc(p, ['state', '--json']).stdout.includes(sha),
		'snapshot: the run does not keep the commit'
	);
	assert.deepEqual(treeState(p), before, 'snapshot: the work tree, the index or HEAD changed');
});

test('A2: a test file that still fails on the red code and passes on the new code gives RED: green', () => {
	const p = start();
	wc(p, ['red']);
	writeFile(p.root, 'tests/sum.test.mjs', testFile([failing('A1')], '// a fixture fix'));
	writeFile(p.root, 'src/sum.mjs', REAL);
	const out = wc(p, ['red']).stdout;
	assert.ok(/^RED: green\n/.test(out) && !asked(out), `RED: green expected, no ask: ${out}`);
});

test('A3: a test without its assertion asks: it passes without the code, with the diff', () => {
	const p = start();
	wc(p, ['red']);
	writeFile(p.root, 'tests/sum.test.mjs', testFile([weak('A1')]));
	writeFile(p.root, 'src/sum.mjs', REAL);
	const out = wc(p, ['red']).stdout;
	assert.ok(
		asked(out) && /A1/.test(out) && /passes without the code/.test(out),
		`passes without the code: expected an ask naming A1: ${out}`
	);
	assert.match(
		out,
		/^\s*-.*assert\.equal/m,
		`passes without the code: no diff of the test: ${out}`
	);
});

test('A4: a deleted test of a criterion gives no test ran and an ask', () => {
	const p = start({
		text: featurePlan(['A1 Expect: boom', 'A2 Expect: boom']),
		tests: testFile([failing('A1'), failing('A2')]),
	});
	wc(p, ['red']);
	writeFile(p.root, 'tests/sum.test.mjs', testFile([failing('A1')]));
	writeFile(p.root, 'src/sum.mjs', REAL);
	const out = wc(p, ['red']).stdout;
	assert.ok(
		asked(out) && /A2/.test(out) && /no test ran/.test(out),
		`no test ran: expected an ask naming A2: ${out}`
	);
});

test('A5: at red, a criterion whose filter runs no test gives no test ran and NEXT: fix', () => {
	for (const second of ['A2 Expect: boom', 'A2 (holds)']) {
		const p = start({
			text: featurePlan(['A1 Expect: boom', second]),
			tests: testFile([failing('A1'), holding('A3')]),
		});
		const out = wc(p, ['red']).stdout;
		assert.ok(
			/no test ran/.test(out) && /NEXT: fix/.test(out),
			`no test ran: expected NEXT: fix for ${second}: ${out}`
		);
	}
});

test('A6: the copy links node_modules at the root and in a package, and has no dist', async () => {
	const p = createProject({
		config: APP,
		files: { '.gitignore': IGNORED, 'src/sum.mjs': STUB, 'packages/p/package.json': '{}\n' },
	});
	writeFile(p.root, 'node_modules/dep/index.js', '');
	writeFile(p.root, 'packages/p/node_modules/dep2/index.js', '');
	writeFile(p.root, 'dist/out.js', '');
	const commit = await snapshotTree(p.realRoot, 'refs/workflow-core/a6');
	let seen = null;
	await withCopy(p.realRoot, commit, [], async dir => {
		seen = {
			root: existsSync(join(dir, 'node_modules/dep/index.js')),
			pkg: existsSync(join(dir, 'packages/p/node_modules/dep2/index.js')),
			dist: existsSync(join(dir, 'dist')),
		};
	});
	assert.deepEqual(
		seen,
		{ root: true, pkg: true, dist: false },
		'node_modules: the copy needs the links of both dirs and no dist'
	);
});

test('A7: a copy that cannot run warns, the real tree decides; a changed test asks', () => {
	// dist is ignored: the real tree has it, the copy has not, so the test fails with a load error in the copy.
	const files = { 'dist/gen.mjs': 'export const base = 0;\n' };
	const tests = testFile(
		["test('A1: adds', () => { assert.equal(sum(1, 2) + base, 3, 'boom'); });"],
		"import { base } from '../dist/gen.mjs';"
	);
	const unchanged = start({ tests });
	writeFile(unchanged.root, 'dist/gen.mjs', files['dist/gen.mjs']);
	wc(unchanged, ['red']);
	writeFile(unchanged.root, 'src/sum.mjs', REAL);
	const out = wc(unchanged, ['red']).stdout;
	assert.ok(
		/cannot run the copy/.test(out) && /^RED: green\n/.test(out),
		`cannot run the copy: expected a warning and RED: green: ${out}`
	);

	const changed = start({ tests });
	writeFile(changed.root, 'dist/gen.mjs', files['dist/gen.mjs']);
	wc(changed, ['red']);
	writeFile(changed.root, 'tests/sum.test.mjs', `${tests}// changed\n`);
	writeFile(changed.root, 'src/sum.mjs', REAL);
	const out2 = wc(changed, ['red']).stdout;
	assert.ok(
		asked(out2) && /cannot run the copy/.test(out2) && /^\s*\+\/\/ changed/m.test(out2),
		`cannot run the copy: expected an ask with the diff: ${out2}`
	);
});

test('A8: after a green call and a failing call no worktree stays', () => {
	const p = start();
	wc(p, ['red']);
	assert.ok(refOf(p, runRef(p, 'red')), 'worktree: no snapshot, so no replay ran');
	writeFile(p.root, 'tests/sum.test.mjs', testFile([failing('A1')], '// a fixture fix'));
	assert.match(wc(p, ['red']).stdout, /RED: still-failing/);
	assert.equal(worktrees(p).length, 1, `worktree: a temporary worktree stays: ${worktrees(p)}`);
	writeFile(p.root, 'src/sum.mjs', REAL);
	assert.match(wc(p, ['red']).stdout, /^RED: green\n/);
	assert.equal(worktrees(p).length, 1, `worktree: a temporary worktree stays: ${worktrees(p)}`);
});

test('A8: clearing a run keeps the snapshot refs of another run', () => {
	const p = start();
	wc(p, ['red']);
	const ref = runRef(p, 'red');
	const other = 'refs/workflow-core/other/red';
	git(p.root, ['update-ref', other, refOf(p, ref)]);
	wc(p, ['state', 'clear']);
	assert.equal(refOf(p, ref), null, 'refs: the ref of the cleared run stays');
	assert.ok(refOf(p, other), 'refs: the ref of another run is gone');
});

test('A9: an Expect text only in the test name gives NEXT: fix with the Expect text reason', () => {
	const named = testFile(["test('A1: boom adds', () => { assert.equal(sum(1, 2), 3); });"]);
	const p = start({ tests: named });
	const out = wc(p, ['red']).stdout;
	assert.ok(
		/NEXT: fix/.test(out) && /Expect text/.test(out),
		`Expect text: expected NEXT: fix with the reason: ${out}`
	);
});

test('A10: repro replays the bug test: weaker asks, unchanged that passes is fixed', () => {
	const p = start({ text: bugPlan });
	assert.match(wc(p, ['repro']).stdout, /REPRO: reproduced/);
	assert.ok(refOf(p, runRef(p, 'repro')), 'REPRO: no snapshot ref of the repro call');
	writeFile(p.root, 'tests/sum.test.mjs', testFile([weak('A1')]));
	writeFile(p.root, 'src/sum.mjs', REAL);
	const out = wc(p, ['repro']).stdout;
	assert.ok(
		asked(out) && /passes without the code/.test(out),
		`REPRO: a weaker test must ask, it passes without the code: ${out}`
	);

	const q = start({ text: bugPlan });
	wc(q, ['repro']);
	writeFile(q.root, 'src/sum.mjs', REAL);
	assert.match(wc(q, ['repro']).stdout, /REPRO: fixed/);
});

test('A11: testCount reads vitest, jest and node --test summaries, else null', () => {
	assert.equal(testCount(' Tests  1 failed | 2 passed (3)\n'), 3, 'testCount: vitest');
	assert.equal(testCount('Tests:       1 failed, 2 passed, 3 total\n'), 3, 'testCount: jest');
	assert.equal(testCount('# tests 3\n# pass 2\n# fail 1\n'), 3, 'testCount: node --test');
	assert.equal(testCount('hello\n'), null, 'testCount: another output');
});

test('A10: repro does not take the Expect text from the test name', () => {
	const named = testFile(["test('A1: boom adds', () => { assert.equal(sum(1, 2), 3); });"]);
	const p = start({ text: bugPlan, tests: named });
	const out = wc(p, ['repro']).stdout;
	assert.ok(
		/NEXT: fix/.test(out) && /Expect text/.test(out),
		`Expect text: expected NEXT: fix with the reason: ${out}`
	);
});

test('A11: testCount does not count skipped and todo tests', () => {
	assert.equal(testCount(' Tests  1 skipped | 1 todo | 1 passed (3)\n'), 1, 'testCount: vitest');
	assert.equal(testCount(' Tests  2 skipped (2)\n'), 0, 'testCount: vitest all skipped');
	assert.equal(
		testCount('Tests:       1 skipped, 1 todo, 1 passed, 3 total\n'),
		1,
		'testCount: jest'
	);
	assert.equal(testCount('Tests:       2 skipped, 2 total\n'), 0, 'testCount: jest all skipped');
	const node = skipped => `ℹ tests 3\nℹ pass 1\nℹ skipped ${skipped}\nℹ todo 1\n`;
	assert.equal(testCount(node(1)), 1, 'testCount: node --test');
	assert.equal(testCount('# tests 2\n# pass 0\n# skipped 2\n# todo 0\n'), 0, 'node all skipped');
});

test('A4: a (holds) test skipped after red gives no test ran and an ask', () => {
	const p = start({
		text: featurePlan(['A1 Expect: boom', 'A2 (holds)']),
		tests: testFile([failing('A1'), holding('A2')]),
	});
	wc(p, ['red']);
	writeFile(
		p.root,
		'tests/sum.test.mjs',
		testFile([failing('A1'), holding('A2').replace("', () =>", "', { skip: true }, () =>")])
	);
	writeFile(p.root, 'src/sum.mjs', REAL);
	const out = wc(p, ['red']).stdout;
	assert.ok(
		asked(out) && /A2/.test(out) && /no test ran/.test(out),
		`no test ran: expected an ask naming A2: ${out}`
	);
});

test('A12: red --accept after the ask prints RED: accepted, then green', () => {
	const p = start();
	wc(p, ['red']);
	writeFile(p.root, 'tests/sum.test.mjs', testFile([weak('A1')]));
	writeFile(p.root, 'src/sum.mjs', REAL);
	const out = wc(p, ['red']).stdout;
	assert.ok(/passes without the code/.test(out), `accepted: the ask of A3 is missing: ${out}`);
	assert.match(wc(p, ['red', '--accept']).stdout, /RED: accepted/, 'accepted');
	assert.match(wc(p, ['red']).stdout, /^RED: green\n/);
});

test('A13: a test that fails with Cannot find module still gives NEXT: fix with the load error', () => {
	const p = start({ tests: testFile([failing('A1')], "import '../src/missing.mjs';") });
	const out = wc(p, ['red']).stdout;
	assert.match(out, /load error/, out);
	assert.match(out, /NEXT: fix/, out);
});
