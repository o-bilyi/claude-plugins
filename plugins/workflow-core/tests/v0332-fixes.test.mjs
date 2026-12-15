import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { inPlan, planPaths } from '../scripts/lib/scope.mjs';
import {
	cleanup,
	createWorkspace,
	git,
	plan,
	results,
	runOf,
	runScript,
	start,
	stubOutput,
	wc,
	writeFile,
} from './helpers.mjs';
import { answer, begin, blockingFor, impl, nx, result, toReview } from './next-helpers.mjs';

after(cleanup);

// A fake jest, vitest and node: each logs its dir and its arguments as one JSON line to $FAKE_LOG. The
// jest and vitest bins copy the fixture $FAKE_JSON (or $FAKE_COPY_JSON in a wc-copy worktree) to the
// --outputFile path, and fail when the fixture has a failed suite or test.
const BIN = `#!/usr/bin/env node
const fs = require('fs');
const dir = process.cwd();
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ dir, args: process.argv.slice(2) }) + '\\n');
const out = process.argv.find(a => a.startsWith('--outputFile='));
const fixture = dir.includes('wc-copy-') && process.env.FAKE_COPY_JSON ? process.env.FAKE_COPY_JSON : process.env.FAKE_JSON;
if (!out || !fixture) process.exit(1);
fs.copyFileSync(fixture, out.slice('--outputFile='.length));
const json = JSON.parse(fs.readFileSync(fixture, 'utf8'));
const failed = json.testResults.some(s => s.status === 'failed' || s.assertionResults.some(a => a.status === 'failed'));
process.exit(failed ? 1 : 0);
`;
const FAKE_NODE = `#!/bin/sh
echo "$*" >> "$FAKE_LOG"
echo "ℹ tests 1"
echo "✖ boom bang"
exit 1
`;

function install(p) {
	const bin = join(p.root, 'node_modules', '.bin');
	mkdirSync(bin, { recursive: true });
	for (const name of ['jest', 'vitest']) {
		writeFileSync(join(bin, name), BIN);
		chmodSync(join(bin, name), 0o755);
	}
	const fake = join(p.sandbox, 'bin');
	mkdirSync(fake, { recursive: true });
	writeFileSync(join(fake, 'node'), FAKE_NODE);
	chmodSync(join(fake, 'node'), 0o755);
	return p;
}

const JEST = "./node_modules/.bin/jest --config jest.unit.config.js -t '{id} column:'";
const IDS = ['- A1 Expect: boom', '- A2 Expect: bang', '- A3 Expect: crash'].join('\n');
const tests = (command, lines = IDS) =>
	plan({ tests: false, extra: `## Tests first\nUnit: app\nCommand: \`${command}\`\n${lines}` });

const setup = (command, lines) => install(start(tests(command, lines)));

const spec = p => join(p.realRoot, 'tests', 'a.test.mjs');
const assertion = (id, status, message = '') => ({
	fullName: `${id} column: x`,
	status,
	failureMessages: message ? [message] : [],
});
const suite = (name, assertions, extra = {}) => ({
	name,
	status: assertions.some(a => a.status === 'failed') ? 'failed' : 'passed',
	message: '',
	assertionResults: assertions,
	...extra,
});
const FAILS = [
	assertion('A1', 'failed', 'AssertionError: boom'),
	assertion('A2', 'failed', 'bang failed'),
	assertion('A3', 'failed', 'crash'),
];
const fixture = (p, name, suites) => {
	const file = join(p.sandbox, 'fx', `${name}.json`);
	writeFile(p.sandbox, `fx/${name}.json`, JSON.stringify({ testResults: suites }));
	return file;
};

const wcx = (p, args, env = {}, input = '') =>
	runScript('wc.mjs', args, {
		root: p.root,
		input,
		env: { STUB_DIR: join(p.sandbox, 'out'), FAKE_LOG: p.log, ...env },
	});
const calls = p =>
	existsSync(p.log)
		? readFileSync(p.log, 'utf8')
				.split('\n')
				.filter(Boolean)
				.map(l => JSON.parse(l))
		: [];
const stateDir = p => join(p.root, '.git', 'workflow-core');

test('A1: a jest red call makes one jest run with the ids, --json and the spec file', () => {
	const p = setup(JEST);
	const json = fixture(p, 'fails', [suite(spec(p), FAILS)]);
	const r = wcx(p, ['red'], { FAKE_JSON: json });
	const made = calls(p);
	assert.equal(made.length, 1, `Expect: one jest run\n${r.stdout}`);
	const { args } = made[0];
	assert.equal(
		args[args.indexOf('-t') + 1],
		'(A1|A2|A3) column:',
		'Expect: one jest run, the ids in -t'
	);
	assert.ok(args.includes('--json'), 'Expect: one jest run with --json');
	assert.ok(
		args.some(a => a.startsWith('--outputFile=')),
		'Expect: --outputFile='
	);
	assert.ok(args.includes('tests/a.test.mjs'), 'Expect: the touched spec file path');
	assert.match(r.stdout, /^RED: red\n/, `Expect: RED: red\n${r.stdout}`);
});

test('A2: a vitest red call makes one vitest run with --reporter=json and the spec file', () => {
	const p = setup("./node_modules/.bin/vitest run -t '{id}'");
	const json = fixture(p, 'fails', [suite(spec(p), FAILS)]);
	const r = wcx(p, ['red'], { FAKE_JSON: json });
	const made = calls(p);
	assert.equal(made.length, 1, `Expect: one vitest run\n${r.stdout}`);
	const { args } = made[0];
	assert.ok(args.includes('--reporter=json'), 'Expect: one vitest run with --reporter=json');
	assert.ok(
		args.some(a => a.startsWith('--outputFile=')),
		'Expect: --outputFile='
	);
	assert.ok(args.includes('tests/a.test.mjs'), 'Expect: the spec file');
	assert.match(r.stdout, /^RED: red\n/, `Expect: RED: red\n${r.stdout}`);
});

test('A3: a failure without the Expect text is red with a warning; a pass and a (holds) failure are not red', () => {
	const lines = '- A1 Expect: boom\n- A2 Expect: bang\n- A3 (holds)';
	const run = a => {
		const p = setup(JEST, lines);
		const json = fixture(p, 'x', [suite(spec(p), a)]);
		return wcx(p, ['red'], { FAKE_JSON: json });
	};
	const warned = run([
		assertion('A1', 'failed', 'AssertionError: other'),
		assertion('A2', 'failed', 'bang failed'),
		assertion('A3', 'passed'),
	]);
	assert.match(warned.stdout, /^RED: red\n/, `Expect: red with a warning\n${warned.stdout}`);
	assert.match(warned.stdout, /warning: the failure does not contain the Expect text: boom/);
	assert.match(warned.stdout, /NEXT: continue\n$/);

	const passes = run([
		assertion('A1', 'failed', 'boom'),
		assertion('A2', 'passed'),
		assertion('A3', 'passed'),
	]);
	assert.match(passes.stdout, /A2: the test passes before the code/, passes.stdout);
	assert.match(passes.stdout, /NEXT: fix\n$/);

	const holds = run([
		assertion('A1', 'failed', 'boom'),
		assertion('A2', 'failed', 'bang'),
		assertion('A3', 'failed', 'broken'),
	]);
	assert.match(holds.stdout, /A3: a \(holds\) test fails before the code/, holds.stdout);
});

test('A4: a load error in the spec file is not red and gives NEXT: fix', () => {
	const p = setup(JEST);
	const json = fixture(p, 'load', [
		suite(spec(p), [], {
			status: 'failed',
			message: "Cannot find module './stub'",
			testExecError: { message: "Cannot find module './stub'" },
		}),
	]);
	const r = wcx(p, ['red'], { FAKE_JSON: json });
	assert.match(r.stdout, /the test fails with a load error/, `Expect: load error\n${r.stdout}`);
	assert.match(r.stdout, /NEXT: fix\n$/);
});

test('A5: a load error in another file, or no JSON file, asks with the reason environment', () => {
	const noRed = p => {
		assert.equal(runOf(p).red, undefined, 'Expect: environment, no red state');
		assert.equal(runOf(p).round ?? 0, 0, 'Expect: environment, no round used');
	};
	const p = setup(JEST);
	const other = fixture(p, 'other', [
		suite(spec(p), FAILS),
		suite(join(p.realRoot, 'other.test.js'), [], {
			status: 'failed',
			message: "Cannot find module 'missing'",
			testExecError: { message: "Cannot find module 'missing'" },
		}),
	]);
	const a = wcx(p, ['red'], { FAKE_JSON: other });
	assert.match(a.stdout, /NEXT: ask \(.*environment/, `Expect: environment\n${a.stdout}`);
	noRed(p);

	const q = setup(JEST);
	const b = wcx(q, ['red']);
	assert.match(b.stdout, /NEXT: ask \(.*environment/, `Expect: environment\n${b.stdout}`);
	noRed(q);
});

test('A6: a node --test command with no file gets the spec file; a command with a file stays', () => {
	const lines = '- A1 Expect: boom\n- A2 Expect: bang\n- A3 Expect: boom';
	const env = p => ({ PATH: `${join(p.sandbox, 'bin')}:${process.env.PATH}` });
	const bare = setup("node --test --test-name-pattern '^{id}\\b'", lines);
	wcx(bare, ['red'], env(bare));
	const lines1 = readFileSync(bare.log, 'utf8').trim().split('\n');
	assert.equal(lines1.length, 3, 'Expect: spec files appended, one call for each criterion');
	for (const line of lines1) {
		assert.ok(line.endsWith(' tests/a.test.mjs'), `Expect: spec files appended\n${line}`);
	}

	const named = setup("node --test tests/a.test.mjs --test-name-pattern '^{id}\\b'", lines);
	wcx(named, ['red'], env(named));
	for (const line of readFileSync(named.log, 'utf8').trim().split('\n')) {
		assert.equal(line.split('tests/a.test.mjs').length, 2, `Expect: the command stays\n${line}`);
	}
});

test('A7: (holds) a runner with no count still needs the Expect text', () => {
	const p = start();
	results(p, { A1: ['something else', 1], A2: ['bang failed', 1], A3: ['ok', 0] });
	const r = wcx(p, ['red']);
	assert.match(r.stdout, /A1: the output does not contain the Expect text: boom/, r.stdout);
	assert.match(r.stdout, /NEXT: fix\n$/);
});

// A red call with the failing fixture; the test then gets its code.
function redThenGreen(change, expect) {
	const p = setup(JEST);
	const fails = fixture(p, 'fails', [suite(spec(p), FAILS)]);
	wcx(p, ['red'], { FAKE_JSON: fails });
	assert.equal(runOf(p).red?.status, 'red', `Expect: ${expect}, after a red call`);
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	if (change) writeFile(p.root, 'tests/a.test.mjs', 'changed tests\n');
	writeFileSync(p.log, '');
	const passes = fixture(p, 'passes', [
		suite(
			spec(p),
			FAILS.map(a => assertion(a.fullName.split(' ')[0], 'passed'))
		),
	]);
	return { p, fails, passes };
}

test('A8: a green call with the same test files runs the real tree only, with no copy', () => {
	const { p, passes } = redThenGreen(false, 'no copy replay');
	const r = wcx(p, ['red'], { FAKE_JSON: passes });
	const made = calls(p);
	assert.equal(made.length, 1, `Expect: no copy replay\n${r.stdout}`);
	assert.ok(!made[0].dir.includes('wc-copy-'), 'Expect: no copy replay, the call runs in the tree');
	assert.match(r.stdout, /^RED: green\n/, r.stdout);
});

test('A9: a green call with a changed test file runs the copy, then the real tree', () => {
	const { p, fails, passes } = redThenGreen(true, 'copy replay');
	const r = wcx(p, ['red'], { FAKE_JSON: passes, FAKE_COPY_JSON: fails });
	const made = calls(p);
	assert.equal(made.length, 2, `Expect: copy replay, then the real tree\n${r.stdout}`);
	assert.ok(made[0].dir.includes('wc-copy-'), 'Expect: copy replay first');
	assert.ok(!made[1].dir.includes('wc-copy-'), 'Expect: the real tree second');

	const again = redThenGreen(true, 'passes without the code');
	const q = wcx(again.p, ['red'], { FAKE_JSON: again.passes, FAKE_COPY_JSON: again.passes });
	assert.match(q.stdout, /passes without the code/, `Expect: passes without the code\n${q.stdout}`);
});

// The check logs each run to $STUB_LOG and passes (or fails, with out/t.code).
const CHECK_LOG = `echo check >> "$STUB_LOG"
[ -f "$STUB_DIR/t.out" ] && cat "$STUB_DIR/t.out"
exit "$(cat "$STUB_DIR/t.code" 2>/dev/null || echo 0)"
`;
function withCheckLog() {
	const p = begin();
	process.env.STUB_LOG = p.log;
	writeFile(p.root, 'check.sh', CHECK_LOG);
	git(p.root, ['add', '-A']);
	git(p.root, ['commit', '-q', '-m', 'check']);
	return p;
}
const checkRuns = p =>
	(existsSync(p.log) ? readFileSync(p.log, 'utf8') : '').split('check').length - 1;

test('A10: a fix round with no file change after a pass runs no check and no red call', () => {
	const p = withCheckLog();
	answer(p, toReview(p), blockingFor);
	const before = checkRuns(p);
	assert.ok(before > 0, 'the checks must have run once');
	const events = runOf(p).events.filter(e => e.type === 'red').length;
	result(p, 'implementer-fix', impl());
	const r = nx(p);
	assert.equal(checkRuns(p), before, `Expect: checks skipped\n${r.stdout}`);
	const after = runOf(p).events;
	assert.ok(
		after.some(e => e.type === 'check' && e.text === 'unchanged'),
		'Expect: checks skipped, the event check: unchanged'
	);
	assert.equal(after.filter(e => e.type === 'red').length, events, 'Expect: no red call');
	assert.match(r.stdout, /ACTION: agents/, 'Expect: the review starts again');
});

test('A11: (holds) after a failing check, a fix round with no file change runs the checks again', () => {
	const p = withCheckLog();
	stubOutput(p, 't', 'test at tests/a.test.mjs:1:1\n✖ boom (1ms)\n', 1);
	toReview(p);
	const before = checkRuns(p);
	result(p, 'implementer', impl());
	nx(p);
	assert.ok(checkRuns(p) > before, 'the checks must run again after a failure');
});

test('A12: a long fix prompt goes to a -prompt file; the findings file keeps the findings', () => {
	// Three repos: the repo lines make the fix prompt longer than 20 lines.
	const unit = dir => ({ dir, checks: [{ kind: 'test', run: 'true' }] });
	const p = createWorkspace({
		config: {
			version: 1,
			units: { a: unit('a'), b: unit('b'), c: unit('c') },
			models: { implementer: 'sonnet', tester: 'haiku' },
			reviewers: [{ agent: 'acme:style', paths: ['a/'] }],
		},
		repos: { a: { 'a.ts': '' }, b: { 'b.ts': '' }, c: { 'c.ts': '' } },
	});
	const started = wc(p, ['state', 'start', '--plan', '-'], plan({ mode: 'quick', tests: false }));
	assert.equal(started.status, 0, started.stdout + started.stderr);
	nx(p);
	nx(p);
	writeFile(p.root, 'a/a.ts', 'export const x = 1;\n');
	result(p, 'implementer', impl());
	const first = answer(p, nx(p), blockingFor);
	const out = first.stdout + first.stderr;
	const promptFile = out.match(/Read the file (\S+)\. It has your full prompt/)?.[1];
	assert.ok(promptFile, `Expect: the fix prompt is in a file\n${out}`);
	assert.match(
		promptFile,
		/implementer-fix.*-\d+-prompt\.md$/,
		'Expect: findings file, the prompt file name'
	);
	const prompt = readFileSync(promptFile, 'utf8');
	const findings = prompt.match(/Read the file (\S+)\. It has the full message/)?.[1];
	assert.ok(findings, `Expect: findings file named in the prompt\n${prompt}`);
	assert.ok(
		!findings.endsWith('-prompt.md') && /implementer-fix.*-\d+\.md$/.test(findings),
		findings
	);
	assert.ok(!prompt.includes(promptFile), 'Expect: the prompt file does not name itself');
	assert.ok(
		/B1 \[correctness\] a\.ts/.test(readFileSync(findings, 'utf8')),
		'Expect: findings file with the blocking findings word for word'
	);
});

test('A13: a directory in a checks part is not in the plan; on a Files line or a files part it is', () => {
	const file = 'src/services/x.ts';
	const base = lines => ['## Steps', '- S1 edit `src/a.ts`.', ...lines, ''].join('\n');
	const check = 'A full run is needed, because `src/services/` changes.';
	const notIn = planPaths(base(['## Checks', check]));
	assert.ok(!inPlan(file, notIn.paths), `Expect: not in the plan: ${file}`);
	const filesLine = planPaths(base(['  Files: `src/services/`']));
	assert.ok(inPlan(file, filesLine.paths), 'Expect: a Files line puts the file in the plan');
	const filesPart = planPaths(base(['## Units, repos and files', '- `src/services/`']));
	assert.ok(inPlan(file, filesPart.paths), 'Expect: a files part puts the file in the plan');
});

test('A14: (holds) a file path in prose in a Steps line is in the plan', () => {
	const { paths } = planPaths('## Steps\n- S1 Edit `src/a.ts`.\n');
	assert.ok(inPlan('src/a.ts', paths), 'a path in prose must count');
});
