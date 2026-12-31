import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ask, resetShown } from '../scripts/lib/next-actions.mjs';
import { metricsFile, projectState, readRun } from '../scripts/lib/runstate.mjs';
import { judgeTests } from '../scripts/lib/test-change.mjs';
import {
	cleanup,
	createProject,
	modelOf,
	patchRun,
	recordRun,
	results,
	runOf,
	runScript,
	stubOutput,
	wc as stubWc,
	writeFile,
} from './helpers.mjs';
import {
	answer,
	begin,
	blockingFor,
	cleanFor,
	decide,
	failChecks,
	GREEN,
	impl,
	ITEM_PLAN,
	names,
	nx,
	RED,
	result,
	text,
	toCode,
	toI2Review,
	toReview,
} from './next-helpers.mjs';

after(cleanup);
// The child `node --test` must print a readable report, not the format for a parent runner.
delete process.env.NODE_TEST_CONTEXT;

const APP = { version: 1, app: { checks: [{ kind: 'test', run: 'true' }] } };
const COMMAND = "node --test --test-name-pattern '^{id}\\b' tests/sum.test.mjs";
const STUB = 'export const sum = () => 0;\n';
const REAL = 'export const sum = (a, b) => a + b;\n';

// The Expect text goes into the message of each assertion of a test.
const must = (cond, want, out) => assert.ok(cond, `Expect: ${want}\n${out}`);

const HEAD = [
	"import assert from 'node:assert/strict';",
	"import { test } from 'node:test';",
	"import { sum } from '../src/sum.mjs';",
];
const testFile = (...tests) => [...HEAD, ...tests, ''].join('\n');
const A1 = [
	"test('A1: adds', () => {",
	'\tconst first = 1;',
	"\tassert.equal(sum(first, 2), 3, 'boom');",
	'});',
].join('\n');

const planOf = (command = COMMAND) =>
	[
		'## Interview',
		'Why: the task needs it',
		'Approach: the smallest change',
		'- Q: Which files? — A: src/sum.mjs',
		'## Steps',
		'- S1 write the tests (new). Files: `tests/sum.test.mjs`',
		'- S2 edit `src/sum.mjs`. Files: `src/sum.mjs`',
		'## Reuse map',
		'- none found',
		'## Acceptance criteria',
		'- A1 one',
		'## Tests first',
		'Unit: app',
		'Steps: S1',
		`Command: \`${command}\``,
		'- A1 Expect: boom',
		'## Out of scope',
		'- nothing',
		'## Size estimate',
		'10 lines',
		'## Execution',
		'Mode: full',
		'Kind: feature',
		'',
	].join('\n');

const wc = (p, args, input) => runScript('wc.mjs', args, { root: p.root, input });

// A run after its red call: the stub code and the test files `tests`. `old` has the test files that are
// older than the run.
function red({ tests, old, command } = {}) {
	const p = createProject({ config: APP, files: { 'src/sum.mjs': STUB, ...old } });
	const started = wc(p, ['state', 'start', '--plan', '-'], planOf(command));
	assert.equal(started.status, 0, started.stdout + started.stderr);
	for (const [path, content] of Object.entries(tests ?? { 'tests/sum.test.mjs': testFile(A1) })) {
		writeFile(p.root, path, content);
	}
	const r = wc(p, ['red']);
	assert.match(r.stdout, /^RED: red\n/, r.stdout + r.stderr);
	return p;
}

// The output of the green check after the code and the new test files.
function green(p, tests, code = REAL) {
	writeFile(p.root, 'src/sum.mjs', code);
	for (const [path, content] of Object.entries(tests)) writeFile(p.root, path, content);
	return wc(p, ['red']).stdout;
}

test('A1: a changed setup of a test of this run goes to the reviewer with no question', () => {
	const want = 'the reviewer gets the changed test';
	const p = begin({ plan: planOf(), files: { 'src/sum.mjs': STUB } });
	nx(p);
	writeFile(p.root, 'tests/sum.test.mjs', testFile(A1));
	result(p, 'implementer', impl());
	nx(p);
	writeFile(p.root, 'src/sum.mjs', REAL);
	writeFile(p.root, 'tests/sum.test.mjs', testFile(A1.replace('first = 1;', 'first = 0 + 1;')));
	result(p, 'implementer', impl());
	const out = text(nx(p));
	const { commit } = runOf(p).red;
	const command = out.match(
		new RegExp(`git -C \\S+ diff ${commit} \\S+ -- tests/sum\\.test\\.mjs`)
	)?.[0];
	must(command, want, out);
	const diff = execFileSync('sh', ['-c', command], { encoding: 'utf8' });
	must(diff.includes('+\tconst first = 0 + 1;'), want, diff);
	must(!/NEXT: ask/.test(out), want, out);
});

test('A2: a changed expected value asks, on one line and inside a call of many lines', () => {
	const want = 'a changed expectation asks the user';
	const many = [
		"test('A1: adds', () => {",
		'\tassert.equal(',
		'\t\tsum(1, 2),',
		'\t\t3,',
		"\t\t'boom'",
		'\t);',
		'});',
	].join('\n');
	for (const [before, changed] of [
		[A1, A1.replace('), 3,', '), 4,')],
		[many, many.replace('\t\t3,', '\t\t4,')],
	]) {
		const p = red({ tests: { 'tests/sum.test.mjs': testFile(before) } });
		const out = green(
			p,
			{ 'tests/sum.test.mjs': testFile(changed) },
			'export const sum = (a, b) => a + b + 1;\n'
		);
		must(/^RED: test-changed\nNEXT: ask /.test(out), want, out);
		const reason = out.split('\n')[1];
		must(reason.includes('tests/sum.test.mjs') && /assert\.equal\(.*3/.test(reason), want, out);
		must(/Diff of the test files since the red call:[\s\S]*^\+.*4/m.test(out), want, out);
	}
});

test('A2: a changed value asks when it is in a string, after a line end or near a quote in a regex', () => {
	const want = 'a changed expectation asks the user';
	for (const [file, before, changed] of [
		['a.test.mjs', "assert.equal(fmt(x), 'a, b');", "assert.equal(fmt(x), 'a,b');"],
		['a.test.mjs', "assert.equal(fmt(x), 'a,)');", "assert.equal(fmt(x), 'a)');"],
		['test_a.py', 'assert x == """\nfoo\n"""\n', 'assert x == """\nbar\n"""\n'],
		['test_a.py', "assert x == '''\nfoo\n'''\n", "assert x == '''\nbar\n'''\n"],
		['test_a.py', 'assert total(x) == \\\n    3\n', 'assert total(x) == \\\n    4\n'],
		['test_a.py', 'assert x // 2 == 3\n', 'assert x // 2 == 4\n'],
		[
			'test_a.py',
			'# a ` here\nassert x == 3\n# and ` here\n',
			'# a ` here\nassert x == 4\n# and ` here\n',
		],
		[
			'a.test.mjs',
			'const s = x.split(/`/g);\nassert.equal(s, 3);\nconst t = `a`;\n',
			'const s = x.split(/`/g);\nassert.equal(s, 4);\nconst t = `a`;\n',
		],
		['a.test.mjs', 'expect(x) // note\n\t.toBe(3);', 'expect(x) // note\n\t.toBe(4);'],
	]) {
		const verdict = judgeTests({
			start: [],
			before: [{ file, text: before }],
			now: [{ file, text: changed }],
		});
		must(verdict?.reason.includes(file), want, `${before}\n${JSON.stringify(verdict)}`);
	}
});

test('A3: a changed setup line of an older test asks; a changed import line does not', () => {
	const want = 'a changed older test asks the user';
	const older = [
		"test('old: sum is a number', () => {",
		'\tconst input = 1;',
		'\tassert.ok(sum(input, 0) >= 0);',
		'});',
	].join('\n');
	const run = () =>
		red({
			old: { 'tests/sum.test.mjs': testFile(older) },
			tests: { 'tests/sum.test.mjs': testFile(older, A1) },
		});
	const changed = testFile(older.replace('input = 1;', 'input = 2;'), A1);
	const out = green(run(), { 'tests/sum.test.mjs': changed });
	must(/^RED: test-changed\nNEXT: ask .*const input = 1;/.test(out), want, out);
	const imports = testFile(older, A1).replace("'node:assert/strict'", "'node:assert'");
	const quiet = green(run(), { 'tests/sum.test.mjs': imports });
	must(/^RED: green\n/.test(quiet), want, quiet);
});

test('A4: a new test, one more assertion, other line breaks and a moved test give no question', () => {
	const second = "test('B1: keeps zero', () => {\n\tassert.equal(sum(0, 0), 0);\n});";
	const other = "test('B2: is a function', () => {\n\tassert.ok(sum);\n});";
	const file = testFile(A1, second);
	const changes = {
		'a new test': testFile(A1, second, "test('B3: new', () => {\n\tassert.ok(true);\n});"),
		'one more assertion': testFile(
			A1.replace('\n});', '\n\tassert.equal(sum(2, 2), 4);\n});'),
			second
		),
		'other line breaks': testFile(
			A1.replace(
				"assert.equal(sum(first, 2), 3, 'boom');",
				"assert.equal(\n\t\tsum(first, 2),\n\t\t3,\n\t\t'boom',\n\t);"
			),
			second
		),
	};
	const command =
		"node --test --test-name-pattern '^{id}\\b' tests/sum.test.mjs tests/more.test.mjs";
	const run = () =>
		red({
			command,
			tests: { 'tests/sum.test.mjs': file, 'tests/more.test.mjs': testFile(other) },
		});
	for (const [name, content] of Object.entries(changes)) {
		const out = green(run(), { 'tests/sum.test.mjs': content });
		assert.match(out, /^RED: green\n/, `${name}: ${out}`);
	}
	const moved = green(run(), {
		'tests/sum.test.mjs': testFile(A1),
		'tests/more.test.mjs': testFile(other, second),
	});
	assert.match(moved, /^RED: green\n/, `a moved test: ${moved}`);
});

// A `next` run whose implementer got the message to write the code: the test files `tests` failed on the
// stub. `files` are older than the run.
function coding({ tests = testFile(A1), files } = {}) {
	const p = begin({ plan: planOf(), files: { 'src/sum.mjs': STUB, ...files } });
	nx(p);
	writeFile(p.root, 'tests/sum.test.mjs', tests);
	result(p, 'implementer', impl());
	nx(p);
	return p;
}

// The implementer changes the expected value and the code, then gives its report.
function changeExpected(p) {
	writeFile(p.root, 'src/sum.mjs', 'export const sum = (a, b) => a + b + 1;\n');
	writeFile(p.root, 'tests/sum.test.mjs', testFile(A1.replace('), 3,', '), 4,')));
	result(p, 'implementer', impl());
	return text(nx(p));
}

test('A5: a changed test with only a throw asks; a changed helper file goes to the reviewer', () => {
	const want = 'a test with no known assertion asks the user';
	const throws = [
		"test('A1: adds', () => {",
		"\tif (sum(1, 2) !== 3) throw new Error('boom');",
		'});',
	].join('\n');
	const p = red({ tests: { 'tests/sum.test.mjs': testFile(throws) } });
	const out = green(
		p,
		{ 'tests/sum.test.mjs': testFile(throws.replace('!== 3', '!== 4')) },
		'export const sum = (a, b) => a + b + 1;\n'
	);
	must(/^RED: test-changed\nNEXT: ask /.test(out), want, out);

	const helped = coding({
		tests: testFile(
			"import { base } from './helpers.mjs';",
			A1.replace('first = 1;', 'first = base;')
		),
		files: { 'tests/helpers.mjs': 'export const base = 1;\n' },
	});
	writeFile(helped.root, 'src/sum.mjs', REAL);
	writeFile(helped.root, 'tests/helpers.mjs', 'export const base = 0 + 1;\n');
	result(helped, 'implementer', impl());
	const prompt = text(nx(helped));
	must(!/NEXT: ask/.test(prompt), want, prompt);
	must(/changed test: tests\/helpers\.mjs /.test(prompt), want, prompt);
});

test('A5: a changed test with assertions of another language asks; a helper does not', () => {
	const want = 'a test with no known assertion asks the user';
	const judge = (file, before) =>
		judgeTests({
			start: [{ file, text: before }],
			before: [{ file, text: before }],
			now: [{ file, text: before.replace('3', '4') }],
		});
	for (const [file, before] of [
		['tests/SumTests.cs', 'Assert.Equal(3, Sum(1, 2));\n'],
		['tests/Sum.cs', '[Fact]\npublic void Adds() { Assert.Equal(3, Sum(1, 2)); }\n'],
		['Tests/Sum.swift', 'func testAdds() {\n\tXCTAssertEqual(sum(1, 2), 3)\n}\n'],
		['tests/sum.ts', "Deno.test('adds', () => {\n\tif (sum(1, 2) !== 3) throw new Error();\n});\n"],
		['test/Sum.java', '@Test\nvoid adds() { verify(mock).add(3); }\n'],
		['tests/sum.rs', '#[test]\nfn adds() { check(sum(1, 2), 3); }\n'],
	]) {
		const verdict = judge(file, before);
		must(verdict?.reason.includes(file), want, `${before}\n${JSON.stringify(verdict)}`);
	}
	assert.equal(judge('tests/helpers.mjs', 'export const base = 3;\n'), null);
});

test('A6: an accepted expectation is the base of the next comparison', () => {
	const want = 'the accepted expectation is the new base';
	const changed = A1.replace('), 3,', '), 4,');
	const p = red();
	const asked = green(
		p,
		{ 'tests/sum.test.mjs': testFile(changed) },
		'export const sum = (a, b) => a + b + 1;\n'
	);
	assert.match(asked, /^RED: test-changed\n/, asked);
	const accepted = wc(p, ['red', '--accept']);
	assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);

	const setup = changed.replace('first = 1;', 'first = 0 + 1;');
	const quiet = wc(p, ['red']).stdout;
	assert.match(quiet, /^RED: green\n/, quiet);
	writeFile(p.root, 'tests/sum.test.mjs', testFile(setup));
	const later = wc(p, ['red']).stdout;
	must(/^RED: green\n/.test(later), want, later);

	const again = green(
		p,
		{ 'tests/sum.test.mjs': testFile(setup.replace('), 4,', '), 5,')) },
		'export const sum = (a, b) => a + b + 2;\n'
	);
	must(/^RED: test-changed\nNEXT: ask /.test(again), want, again);
});

test('A7: after the user agrees to a wrong test, its change brings no second question', () => {
	const want = 'the reviewer gets the agreement of the user';
	const reason = 'the sum has one more here';
	const words = 'yes, 4 is right';
	const p = coding();
	result(p, 'implementer', impl(`Stop: wrong test — ${reason}`));
	const asked = text(nx(p));
	assert.match(asked, /a test is wrong/, asked);
	decide(p, 'continue', words);
	const out = changeExpected(p);
	must(!/NEXT: ask/.test(out), want, out);
	must(out.includes(reason) && out.includes(words), want, out);
});

test('A7: after the user refuses a wrong test, a later changed expectation asks', () => {
	const want = 'a refusal does not agree to a later change';
	const p = coding();
	writeFile(p.root, 'src/sum.mjs', REAL);
	const setup = A1.replace('first = 1;', 'first = 0 + 1;');
	writeFile(p.root, 'tests/sum.test.mjs', testFile(setup));
	const quiet = wc(p, ['red']).stdout;
	assert.match(quiet, /^RED: green\n/, quiet);
	result(p, 'implementer', impl('Stop: wrong test — the sum has one more here'));
	const asked = text(nx(p));
	assert.match(asked, /a test is wrong/, asked);
	decide(p, 'keep', 'no, the test is right');
	result(p, 'implementer', impl());
	const kept = text(nx(p));
	must(!/NEXT: ask|agreed test change/.test(kept), want, kept);
	const later = green(
		p,
		{ 'tests/sum.test.mjs': testFile(setup.replace('), 3,', '), 4,')) },
		'export const sum = (a, b) => a + b + 1;\n'
	);
	must(/^RED: test-changed\nNEXT: ask /.test(later), want, later);
});

const OLDER = "test('old: adds zero', () => {\n\tassert.equal(typeof sum(0, 0), 'number');\n});";
const changeOlder = (p, type) =>
	writeFile(p.root, 'tests/more.test.mjs', testFile(OLDER.replace('number', type)));

// The implementer reports a wrong test, and the user answers with the choice and the words.
function wrongTest(p, reason, words, choice = 'continue') {
	result(p, 'implementer', impl(`Stop: wrong test — ${reason}`));
	const asked = text(nx(p));
	assert.match(asked, /a test is wrong/, asked);
	return text(decide(p, choice, words));
}

test('0.42.1: a refusal of a wrong test sends the words, and the changed expectation asks', () => {
	const p = coding();
	const sent = wrongTest(p, 'the sum has one more here', 'no, 3 is right', 'keep');
	assert.match(sent, /User decision: keep the test as it is\. no, 3 is right/, sent);
	const out = changeExpected(p);
	assert.match(out, /changed an expectation or an older test/, out);
	assert.doesNotMatch(out, /agreed test change/, out);
});

test('0.42.1: a change after a refusal asks, also when an earlier agreement had its change', () => {
	const p = coding({ files: { 'tests/more.test.mjs': testFile(OLDER) } });
	wrongTest(p, 'the sum has one more here', 'yes, 4 is right');
	writeFile(p.root, 'tests/sum.test.mjs', testFile(A1.replace('), 3,', '), 4,')));
	wrongTest(p, 'the type is a text', 'no, keep number', 'keep');
	changeOlder(p, 'string');
	const out = changeExpected(p);
	assert.match(out, /older test: tests\/more\.test\.mjs/, out);
});

test('A7: an agreed change stays agreed when another changed test stops the check', () => {
	const want = 'the reviewer gets the agreement of the user';
	const p = coding({ files: { 'tests/more.test.mjs': testFile(OLDER) } });
	changeOlder(p, 'string');
	wrongTest(p, 'the sum has one more here', 'yes, 4 is right');
	const first = changeExpected(p);
	assert.match(first, /older test: tests\/more\.test\.mjs/, first);

	decide(p, 'continue', 'keep number');
	changeOlder(p, 'object');
	result(p, 'implementer', impl());
	const again = text(nx(p));
	must(/older test: tests\/more\.test\.mjs/.test(again), want, again);

	decide(p, 'continue', 'keep number');
	changeOlder(p, 'number');
	result(p, 'implementer', impl());
	const out = text(nx(p));
	must(!/NEXT: ask/.test(out) && out.includes('yes, 4 is right'), want, out);
});

test('A7: a second agreement keeps the first one, with a check or a change between them or not', () => {
	const want = 'the reviewer gets the agreement of the user';
	const first = ['the sum has one more here', 'yes, 4 is right'];
	const second = ['the sum is a text here', 'yes, string is right'];
	const agreedOnce = (type = 'number') => {
		const p = coding({ files: { 'tests/more.test.mjs': testFile(OLDER) } });
		changeOlder(p, type);
		wrongTest(p, ...first);
		return p;
	};
	const changeCode = p => {
		writeFile(p.root, 'src/sum.mjs', 'export const sum = (a, b) => a + b + 1;\n');
		writeFile(p.root, 'tests/sum.test.mjs', testFile(A1.replace('), 3,', '), 4,')));
	};
	const finish = p => {
		result(p, 'implementer', impl());
		return text(nx(p));
	};

	const checked = agreedOnce('object');
	const stopped = changeExpected(checked);
	assert.match(stopped, /older test: tests\/more\.test\.mjs/, stopped);
	decide(checked, 'continue', 'keep number');
	const unchecked = agreedOnce();
	changeCode(unchecked);
	const unedited = agreedOnce();
	for (const p of [checked, unchecked, unedited]) {
		wrongTest(p, ...second);
		changeCode(p);
		changeOlder(p, 'string');
		const out = finish(p);
		must(!/NEXT: ask/.test(out), want, out);
		must(
			[...first, ...second].every(part => out.includes(part)),
			want,
			out
		);
	}

	const refused = agreedOnce();
	changeCode(refused);
	wrongTest(refused, second[0], 'no, keep number', 'keep');
	const out = finish(refused);
	must(!/NEXT: ask/.test(out) && out.includes(first[1]), want, out);
	must(!out.includes('no, keep number'), want, out);
});

test('A6: a second changed expectation in an agreed file asks after another test stopped the check', () => {
	const want = 'the accepted expectation is the new base';
	const p = coding({ files: { 'tests/more.test.mjs': testFile(OLDER) } });
	changeOlder(p, 'string');
	wrongTest(p, 'the sum has one more here', 'yes, 4 is right');
	const stopped = changeExpected(p);
	assert.match(stopped, /older test: tests\/more\.test\.mjs/, stopped);
	decide(p, 'continue', 'keep number');
	changeOlder(p, 'number');
	writeFile(p.root, 'src/sum.mjs', 'export const sum = (a, b) => a + b + 2;\n');
	writeFile(p.root, 'tests/sum.test.mjs', testFile(A1.replace('), 3,', '), 5,')));
	result(p, 'implementer', impl());
	const out = text(nx(p));
	must(/NEXT: ask[^\n]*tests\/sum\.test\.mjs/.test(out), want, out);
});

test('A8: continue at a changed expectation starts an implementer with the words and the diff', () => {
	const want = 'continue sends the test back';
	const p = coding();
	const asked = changeExpected(p);
	assert.match(asked, /changed an expectation/, asked);
	const out = text(decide(p, 'continue', 'keep the old value'));
	must(/^NAME: implementer/m.test(out) && out.includes('keep the old value'), want, out);
	must(/^\+\s*assert\.equal\(sum\(first, 2\), 4,/m.test(out), want, out);
});

const LESSONS = '.claude/workflow-lessons.md';

test('A9: a lesson of the file goes to the agents of its roles', () => {
	const want = 'a lesson goes to its roles';
	const lessons = [
		'- [app, planner] for the planner (r1)',
		'- [all, reviewer] for the reviewer (r1)',
		'- [app] for all agents (r1)',
		'- [app, other] for an unknown role (r1)',
		'- [web] for another unit (r1)',
		'- [web, implementer] for another unit and a role (r1)',
		'',
	].join('\n');
	const p = begin({ plan: planOf(), files: { 'src/sum.mjs': STUB, [LESSONS]: lessons } });
	const got = out => out.match(/^Lessons of earlier runs: .*$/m)?.[0] ?? '';
	const first = got(text(nx(p)));
	writeFile(p.root, 'tests/sum.test.mjs', testFile(A1));
	result(p, 'implementer', impl());
	nx(p);
	writeFile(p.root, 'src/sum.mjs', REAL);
	result(p, 'implementer', impl());
	const review = got(text(nx(p)));
	const tags = line => [...line.matchAll(/- \[([^\]]+)\]/g)].map(m => m[1]).join(' | ');
	must(tags(first) === 'app | app, other', want, first);
	must(tags(review) === 'all, reviewer | app | app, other', want, review);
});

test('A10: the curator proposes a lesson with a role, and the file gets the tag', () => {
	const want = 'the approved lesson has its role';
	const p = begin();
	const out = toReview(p);
	patchRun(p, {
		signals: [{ kind: 'stop', text: 'plan change: wrong', at: '2026-12-16T00:00:00.000Z' }],
	});
	const started = answer(p, out, cleanFor);
	assert.ok(
		names(started).some(n => n.startsWith('curator-learn')),
		text(started)
	);
	result(
		p,
		'curator-learn',
		'## Ops\nlesson [app, planner]: Read the config first\nlesson [app, tester]: Run it twice\n'
	);
	const asked = text(nx(p));
	must(asked.includes('L1 [app, planner] Read the config first'), want, asked);
	must(!/L\d+ .*Run it twice/.test(asked), want, asked);
	const events = JSON.stringify(runOf(p).events);
	must(/dropped: Run it twice: unknown role tester/.test(events), want, events);
	const { id } = runOf(p);
	const closed = text(decide(p, 'continue', 'L1'));
	const file = readFileSync(join(p.root, LESSONS), 'utf8');
	must(file === `- [app, planner] Read the config first (${id})\n`, want, file);
	const report = readFileSync(closed.match(/Details: (\S+report\.md)/)[1], 'utf8');
	must(report.includes('[app, planner] Read the config first'), want, report);
});

test('A11: the planner and the curator know the roles', () => {
	const want = 'the texts of the agents have the roles';
	const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
	const planner = read('agents/planner.md').replace(/\s+/g, ' ');
	const rule = planner.split(/(?<=\.) /).find(s => /ignore/i.test(s) && /lesson/i.test(s));
	must(/role/i.test(rule ?? '') && rule.includes('planner'), want, planner.slice(0, 200));
	const prompt = read('templates/prompts/curator-learn.md');
	const grammar = prompt.slice(prompt.indexOf('## Ops'));
	must(
		['planner', 'implementer', 'reviewer'].every(role => grammar.includes(role)),
		want,
		grammar
	);
});

const WAITING = '.claude/workflow-lessons-waiting.md';
const lessonsOf = count =>
	Array.from({ length: count }, (_, n) => `- [all] old lesson number ${n} (r1)\n`).join('');
const readProject = (p, file) => readFileSync(join(p.root, file), 'utf8');
const waitingOf = p => (existsSync(join(p.root, WAITING)) ? readProject(p, WAITING) : '');

// The curator of the learn stage starts after a clean review.
function toLearn(p, out = toReview(p)) {
	patchRun(p, {
		signals: [{ kind: 'stop', text: 'plan change: wrong', at: '2026-12-16T00:00:00.000Z' }],
	});
	const started = answer(p, out, cleanFor);
	assert.ok(
		names(started).some(n => n.startsWith('curator-learn')),
		text(started)
	);
	return started;
}

// The curator gives its ops. Returns the output of the next action.
function propose(p, ...ops) {
	result(p, 'curator-learn', `## Ops\n${ops.join('\n') || 'none'}\n`);
	return text(nx(p));
}

const detailsOf = out => readFileSync(out.match(/Details: (\S+report\.md)/)[1], 'utf8');
const sectionOf = (details, title) => details.split(`## ${title}\n`)[1].split('\n## ')[0];

test('A12: a lesson over the cap goes to the waiting file with no question', () => {
	const want = 'a lesson over the cap waits with no question';
	const p = begin({
		files: { [LESSONS]: lessonsOf(30), [WAITING]: '- [all] an earlier one (r1)\n' },
	});
	toLearn(p);
	const out = propose(p, 'lesson [all]: Read the config first');
	must(!/NEXT: ask|ACTION: ask/.test(out), want, out);
	const { id } = runOf(p);
	const waiting = waitingOf(p);
	must(
		waiting === `- [all] an earlier one (r1)\n- [all] Read the config first (${id})\n`,
		want,
		waiting
	);
	must(readProject(p, LESSONS) === lessonsOf(30), want, out);
	const details = detailsOf(out);
	const lessons = sectionOf(details, 'Lessons');
	must(
		lessons.includes('[all] Read the config first') &&
			/(^|\s)2\s/.test(lessons) &&
			lessons.includes('/workflow-core:learn'),
		want,
		lessons
	);
	must(!sectionOf(details, 'Scope').includes(WAITING), want, details);
});

test('A13: the question has the lesson that fits, and only the one over the cap waits', () => {
	const want = 'only the lesson over the cap waits';
	const p = begin({ files: { [LESSONS]: lessonsOf(29) } });
	toLearn(p);
	const asked = propose(p, 'lesson [all]: First lesson', 'lesson [all]: Second lesson');
	must(asked.includes('L1 [all] First lesson') && !asked.includes('Second lesson'), want, asked);
	const { id } = runOf(p);
	must(waitingOf(p) === `- [all] Second lesson (${id})\n`, want, waitingOf(p));

	const kept = '- [all] Second lesson (r1)\n';
	const q = begin({ files: { [LESSONS]: lessonsOf(30), [WAITING]: kept } });
	toLearn(q);
	const out = propose(q, 'lesson [all]: Second lesson', 'lesson [all]: old lesson number 3');
	must(waitingOf(q) === kept, want, `${waitingOf(q)}\n${out}`);
});

test('A14: the waiting file is no question, and only the curator gets its lessons', () => {
	const want = 'the curator gets the lessons that wait';
	const p = begin({ clear: false });
	writeFile(p.root, WAITING, '- [all] the one that waits (r1)\n');
	// The first `next` asks for /clear, and the second one runs the preflight.
	nx(p);
	const first = text(nx(p));
	must(!/NEXT: ask|ACTION: ask/.test(first), want, first);
	const review = toReview(p);
	const curator = text(toLearn(p, review));
	must(curator.includes('the one that waits'), want, curator);
	const others = `${first}\n${text(review)}`;
	must(!others.includes('the one that waits'), want, others);
	const details = detailsOf(propose(p));
	must(!sectionOf(details, 'Scope').includes(WAITING), want, details);
});

test('A15: the learn skill decides on each lesson that waits', () => {
	const want = 'the learn skill decides on the lessons that wait';
	const skill = readFileSync(new URL('../skills/learn/SKILL.md', import.meta.url), 'utf8');
	const step = skill.slice(skill.indexOf('\n0. '), skill.indexOf('\n1. ')).replace(/\s+/g, ' ');
	must(step.includes(WAITING), want, step);
	must(
		[/merge/i, /replace/i, /role/i, /delete/i, /remove[^.]*line/i, /no decision/i].every(word =>
			word.test(step)
		),
		want,
		step
	);
});

test('A16: different questions of one kind are not repeated ones', () => {
	const want = 'different questions do not repeat';
	const p = begin();
	const dir = projectState(modelOf(p));
	for (const failure of ['adds (12ms)', 'keeps zero (12ms)', 'adds (34ms)']) {
		resetShown();
		ask({ dir }, readRun(dir), 'test', `A test is wrong. Continue, or stop?\n✖ ${failure}`);
	}
	recordRun(p, '');
	const shown = () => stubWc(p, ['metrics']).stdout;
	const first = shown();
	must(/^repeated questions: 1$/m.test(first), want, first);

	const asks = ['plan: Change the plan?', 'plan: Change the plan?'];
	appendFileSync(metricsFile(modelOf(p)), `${JSON.stringify({ asks })}\n`);
	const both = shown();
	must(/^repeated questions: 2$/m.test(both), want, both);
});

test('A17: a run with no items reports a file with no change until the run changes it', () => {
	const want = 'a run with no items reports the unchanged file';
	const p = begin();
	toCode(p);
	results(p, GREEN);
	const lines = [
		'No change: check.sh — it already runs the test',
		'No change: a.ts — it has the value',
		'No change: gone.ts — it is not there',
	].join('\n');
	result(p, 'implementer', impl(lines));
	const reviewers = nx(p);
	const prompt = text(reviewers);
	must(/no change: check\.sh .*it already runs the test/.test(prompt), want, prompt);
	must(!/no change: gone\.ts/.test(prompt), want, prompt);

	const fix = answer(p, reviewers, blockingFor);
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	result(p, 'implementer-fix', impl());
	const again = nx(p);
	const later = text(again);
	must(names(again).length > 0, want, `${text(fix)}\n${later}`);
	must(!/no change: a\.ts/.test(later), want, later);

	const done = text(answer(p, again, cleanFor));
	const listed = sectionOf(detailsOf(done), 'Files with no change');
	must(listed.includes('check.sh — it already runs the test'), want, listed);
	must(!listed.includes('a.ts') && !listed.includes('gone.ts'), want, listed);
});

test('A17: the last fix of a run with items reports only a file that the run did not change', () => {
	const want = 'the last fix reports the unchanged file';
	const p = begin({ plan: ITEM_PLAN });
	const reviewers = toI2Review(p);
	failChecks(p);
	const round = answer(p, reviewers, cleanFor);
	must(text(round).includes('NAME: implementer-fix'), want, text(round));
	stubOutput(p, 't', '');
	const lines = [
		'No change: check.sh — it already runs the test',
		'No change: a.ts — it has the value',
		'No change: gone.ts — it is not there',
	].join('\n');
	result(p, 'implementer-fix', impl(lines));
	const listed = sectionOf(detailsOf(text(nx(p))), 'Files with no change');
	must(listed.includes('check.sh — it already runs the test'), want, listed);
	must(!listed.includes('a.ts') && !listed.includes('gone.ts'), want, listed);
});

test('A17: a run that ends with failed checks reports only a file that the run did not change', () => {
	const want = 'a failed run reports the unchanged file';
	const lines = [
		'No change: check.sh — it already runs the test',
		'No change: a.ts — it has the value',
		'No change: gone.ts — it is not there',
	].join('\n');
	const noItems = () => {
		const p = begin();
		failChecks(p);
		return { p, out: toReview(p), name: 'implementer' };
	};
	const withItems = () => {
		const p = begin({ plan: ITEM_PLAN });
		const reviewers = toI2Review(p);
		failChecks(p);
		return { p, out: answer(p, reviewers, cleanFor), name: 'implementer-fix' };
	};
	for (const start of [noItems, withItems]) {
		for (const choice of ['accept', 'stop']) {
			const { p, out, name } = start();
			must(text(out).includes('ACTION: agent'), want, `${start.name}: ${text(out)}`);
			result(p, name, impl(lines));
			const asked = text(nx(p));
			must(asked.includes('no round left'), want, `${start.name}: ${asked}`);
			decide(p, choice, 'as it is');
			const listed = sectionOf(detailsOf(propose(p)), 'Files with no change');
			const shown = `${start.name}, ${choice}: ${listed}`;
			must(listed.includes('check.sh — it already runs the test'), want, shown);
			must(!listed.includes('a.ts') && !listed.includes('gone.ts'), want, shown);
		}
	}
});

// The times of a run differ from the times of the run before it.
const hidden = (start, seconds) =>
	[
		' FAIL  tests/a.test.mjs [ tests/a.test.mjs ]',
		"Error: Cannot find module './lib/ReactPropTypesSecret'",
		'Require stack:',
		'- /p/ui/node_modules/prop-types/factoryWithTypeCheckers.js',
		`   Start at  ${start}`,
		`Time:        ${seconds} s`,
		'',
	].join('\n');

test('A18: the first continue after a load failure in a dependency keeps the sandbox', () => {
	const want = 'a broken install does not turn the sandbox off';
	// The load error of the check is not in a failure message: `red` reads it as a load error of this test.
	const clean = r => text(r).replaceAll('Cannot find module', '(load error)');
	const p = begin();
	stubOutput(p, 't', hidden('10:22:31', '0.842'), 1);
	const asked = clean(toReview(p));
	must(asked.includes('ACTION: ask') && asked.includes('10:22:31'), want, asked);
	stubOutput(p, 't', hidden('10:24:05', '1.107'), 1);
	const first = clean(decide(p, 'continue', 'run it again'));
	must(!first.includes('SANDBOX:'), want, first);
	must(first.includes('ACTION: ask') && first.includes('10:24:05'), want, first);
	const second = clean(decide(p, 'continue', 'run it again'));
	must(second.includes('SANDBOX:'), want, second);
});

test('A19: the first continue after a sandbox error turns the sandbox off', () => {
	const want = 'a sandbox error turns the sandbox off';
	const p = begin();
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, { ...RED, A1: ['Error: connect EPERM 127.0.0.1:5433', 1] });
	result(p, 'implementer', impl());
	const asked = text(nx(p));
	must(asked.includes('ACTION: ask') && asked.includes('connect EPERM'), want, asked);
	const out = text(decide(p, 'continue', 'run it outside'));
	must(out.includes('SANDBOX:'), want, out);
});

const pluginFile = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('A20: the reference describes the comparison, the role and the lessons that wait', () => {
	const want = 'the reference describes 0.42.0';
	const reference = pluginFile('docs/reference.md');
	for (const part of [WAITING, '[app, planner]', 'repeatedAsks']) {
		must(reference.includes(part), want, part);
	}
	must(/compares\s+the\s+assertions/.test(reference), want, 'no comparison of the assertions');
	must(
		!/kind\s+and\s+first\s+line\s+are\s+the\s+same/.test(reference),
		want,
		'the old rule is there'
	);
});

test('A21: the changelog has 0.42.0, and both manifests have its newest version', () => {
	const want = 'version 0.42.0';
	const entries = pluginFile('CHANGELOG.md').split(/^## /m).slice(1);
	const newest = entries[0].split(' ')[0];
	const entry = entries.find(e => e.startsWith('0.42.0 - 2026-12-31\n'));
	must(/lessons?\s+that\s+waits?/i.test(entry ?? ''), want, entry);
	const { version } = JSON.parse(pluginFile('.claude-plugin/plugin.json'));
	assert.equal(version, newest);
	const listed = JSON.parse(pluginFile('../../.claude-plugin/marketplace.json')).plugins;
	const { version: offered } = listed.find(p => p.name === 'workflow-core');
	assert.equal(offered, newest);
});
