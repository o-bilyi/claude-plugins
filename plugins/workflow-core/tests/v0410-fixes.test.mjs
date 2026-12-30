import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
	appendFileSync,
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	symlinkSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { after, test } from 'node:test';
import { tagFailures } from '../scripts/lib/failures.mjs';
import { itemsOf } from '../scripts/lib/items.mjs';
import { metricsFile, projectState, readMetrics, recordMetrics } from '../scripts/lib/runstate.mjs';
import { saveBuilds, withCopy } from '../scripts/lib/replay.mjs';
import {
	cleanup,
	createProject,
	modelOf,
	patchRun,
	plan,
	results,
	runOf,
	runScript,
	stubOutput,
	wc,
	writeFile,
} from './helpers.mjs';
import {
	answer,
	begin,
	blockingFor,
	cleanFor,
	CONFIG,
	decide,
	finishCode,
	GREEN,
	impl,
	ITEM_PLAN,
	itemImpl,
	names,
	nx,
	RED,
	result,
	shouldFor,
	SUMMARY_I1,
	text,
	toCode,
	toReview,
} from './next-helpers.mjs';

after(cleanup);

// The Expect text goes into the message of each assertion of a test.
const must = (cond, want, out) =>
	assert.ok(cond, `Expect: ${want}\n${typeof out === 'object' ? text(out) : (out ?? '')}`);

const I1_FILES = 'Files: `tests/a.test.mjs` (new), `a.ts`';
const planWith = stepLine => ITEM_PLAN.replace(I1_FILES, `${I1_FILES}\n${stepLine}`);

// A run at the start of I1, whose step is `stepLine`, in a project that also has `files`.
const project = (stepLine, files) => begin({ plan: planWith(stepLine), files });

// I1 gives its tests and its code, and the checks pass. `change` edits the project with the code, and
// `extra` is in the code report. Returns the output of the next action.
function toAfterCode(p, { change, extra } = {}) {
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, { A1: RED.A1, A2: RED.A2 });
	result(p, 'implementer-I1', itemImpl());
	nx(p);
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	change?.();
	results(p, { A1: GREEN.A1, A2: GREEN.A2 });
	result(p, 'implementer-I1', itemImpl(SUMMARY_I1, extra));
	return nx(p);
}

// The review has a blocking finding, and the fix round gives a report with no `No change:` line.
// Returns the output of the next action.
function afterFixRound(p, out) {
	answer(p, out, blockingFor);
	writeFile(p.root, 'a.ts', 'export const fixed = 1;\n');
	result(p, 'implementer-I1', itemImpl());
	return nx(p);
}

const isReview = out => text(out).includes('ACTION: agents');

test('A1: a moved file gives no question and no round', () => {
	const want = 'a moved file gives no question';
	const content = 'export const one = 1;\nexport const two = 2;\nexport const three = 3;\n';
	const p = project(
		'- S7. Move `src/old.js` to `src/new.js` (new). Files: `src/old.js`, `src/new.js`',
		{ 'src/old.js': content }
	);
	const r = toAfterCode(p, {
		change: () => {
			writeFile(p.root, 'src/new.js', content);
			rmSync(join(p.root, 'src/old.js'));
		},
	});
	must(!text(r).includes('ACTION: ask'), want, r);
	must(isReview(r), want, r);
	must(!runOf(p).round, want, r);
});

test('A2: after keep, a missing file starts no implementer and is not asked again', () => {
	const want = 'a kept file is not asked again';
	const p = project('- S7. Add the parser (new). Files: `a.ts`, `src/gone.js`');
	const asked = toAfterCode(p);
	must(text(asked).includes('src/gone.js'), want, asked);
	const kept = decide(p, 'keep', 'the parser needs no file');
	must(isReview(kept), want, kept);
	must(!names(kept).some(name => name.startsWith('implementer')), want, kept);
	const again = afterFixRound(p, kept);
	must(isReview(again), want, again);
});

test('A3: a file with a No change line goes to the reviewer and to the report', () => {
	const want = 'a file with no change goes to the reviewer';
	const reason = 'the generator gives the same file';
	const p = project('- S7. Change `src/keep.js`. Files: `a.ts`, `src/keep.js`', {
		'src/keep.js': 'export const keep = 1;\n',
	});
	const r = toAfterCode(p, { extra: `No change: src/keep.js — ${reason}` });
	must(isReview(r), want, r);
	must(!runOf(p).round, want, r);
	must(text(r).includes('src/keep.js') && text(r).includes(reason), want, r);
	const again = afterFixRound(p, r);
	must(isReview(again), want, again);
	must(text(again).includes(reason), want, again);
	answer(p, again, shouldFor);
	const done = decide(p, 'stop', '');
	const file = done.stdout.match(/^Details: (\S+)$/m)?.[1];
	must(file, want, done);
	const report = readFileSync(file, 'utf8');
	const section = report.split('## Files with no change')[1]?.split('\n## ')[0] ?? '';
	must(section.includes('src/keep.js') && section.includes(reason), want, report);
});

test('A4: only a No change line for a file that exists stops the round', () => {
	const want = 'the round names the No change line';
	const existing = project('- S7. Change `src/keep.js`. Files: `a.ts`, `src/keep.js`', {
		'src/keep.js': 'export const keep = 1;\n',
	});
	const round = toAfterCode(existing);
	must(text(round).includes('Steps not done'), want, round);
	must(text(round).includes('No change:'), want, round);
	for (const path of ['src/gone.js', 'gone.js']) {
		const gone = project(`- S7. Add the parser (new). Files: \`a.ts\`, \`${path}\``);
		const asked = toAfterCode(gone, { extra: `No change: ${path} — it is not needed` });
		must(/^QUESTION: .*does not exist/m.test(text(asked)), want, asked);
	}
});

// A workspace package with an ignored `dist`, as pnpm links it: a relative link in `node_modules`.
const WORKSPACE = {
	'.gitignore': 'node_modules/\ndist/\n.env\n',
	'packages/contracts/package.json': '{ "name": "@x/contracts", "main": "dist/index.js" }\n',
};
const build = (root, value) =>
	writeFile(root, 'packages/contracts/dist/index.js', `module.exports = ${value};\n`);
function link(root, from, target) {
	mkdirSync(dirname(join(root, from)), { recursive: true });
	symlinkSync(target, join(root, from));
}
function workspace(root, value) {
	build(root, value);
	link(root, 'node_modules/@x/contracts', '../../packages/contracts');
}

test('A5: a test in the copy reads the saved builds', async () => {
	const want = 'the copy has the saved builds';
	const p = createProject({ files: { ...WORKSPACE, 'packages/app/package.json': '{}\n' } });
	workspace(p.root, 1);
	link(p.root, 'packages/app/node_modules/@x/contracts', '../../../contracts');
	writeFile(p.root, 'node_modules/third/index.js', "module.exports = 'third';\n");
	const saved = join(p.sandbox, 'builds');
	saveBuilds(p.root, saved);
	build(p.root, 2);
	const read = builds =>
		withCopy(
			p.root,
			'HEAD',
			[],
			copy => {
				const at = dir => createRequire(join(copy, dir, 'x.js'));
				return [at('.')('@x/contracts'), at('packages/app')('@x/contracts'), at('.')('third')];
			},
			builds
		);
	const withBuilds = await read(saved);
	must(String(withBuilds) === '1,1,third', want, String(withBuilds));
	const without = await read();
	must(String(without) === '2,2,third', want, String(without));
});

// A plan whose tests run with the real `node --test`.
const realCommand = text =>
	text.replace('sh runner.sh {id}', "node --test --test-name-pattern '^{id}\\b'");

// A test file in which each test of `ids` needs the flag of the built package.
const flagTests = ids =>
	[
		"import assert from 'node:assert/strict';",
		"import test from 'node:test';",
		"import contracts from '@x/contracts';",
		...ids.map(
			([id, message]) =>
				`test('${id}: reads the flag', () => assert.ok(contracts.flag, '${message}'));`
		),
		'',
	].join('\n');

// A run with the built workspace package, before the first `next`.
function builtRun(planText) {
	// The real `node --test` of the project must not report to this runner.
	delete process.env.NODE_TEST_CONTEXT;
	const p = begin({ plan: planText, clear: false, files: WORKSPACE });
	workspace(p.root, '{ flag: false }');
	nx(p);
	return p;
}

test('A6: a rebuilt package does not change the red copy', () => {
	const want = 'a rebuilt package does not change the red copy';
	const p = builtRun(realCommand(plan()).replace('- A3 (holds)', '- A3 Expect: boom'));
	const tests = flagTests([
		['A1', 'boom'],
		['A2', 'bang'],
		['A3', 'boom'],
	]);
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', tests);
	result(p, 'implementer', itemImpl());
	const code = nx(p);
	must(runOf(p).red?.status === 'red', want, code);
	build(p.root, '{ flag: true }');
	writeFile(p.root, 'tests/a.test.mjs', `${tests}// changed\n`);
	const green = wc(p, ['red'], '');
	must(/RED: green/.test(green.stdout), want, green);
});

test('A7: red accepts a criterion that the rebuilt package of an earlier item made true', () => {
	const want = 'red accepts the rebuilt package of an earlier item';
	const p = builtRun(realCommand(ITEM_PLAN));
	nx(p);
	writeFile(
		p.root,
		'tests/a.test.mjs',
		flagTests([
			['A1', 'boom'],
			['A2', 'bang'],
		])
	);
	result(p, 'implementer-I1', itemImpl());
	nx(p);
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	build(p.root, '{ flag: true }');
	result(p, 'implementer-I1', itemImpl());
	const next = answer(p, nx(p), cleanFor);
	must(runOf(p).item === 'I2', want, next);
	writeFile(p.root, 'tests/b.test.mjs', flagTests([['A3', 'boom']]));
	result(p, 'implementer-I2', itemImpl('none'));
	const red = wc(p, ['red'], '');
	must(/RED: red/.test(red.stdout) && /- A3: .*an earlier step/.test(red.stdout), want, red);
});

// The files and folders under `dir`, relative to it.
const under = dir =>
	readdirSync(dir, { recursive: true, withFileTypes: true }).map(e =>
		relative(dir, join(e.parentPath, e.name))
	);

test('A8: the saved builds have only build folders, and they go at the end of the run', () => {
	const want = 'the saved builds have only build folders';
	const alone = createProject({ files: WORKSPACE });
	workspace(alone.root, 1);
	writeFile(alone.root, 'packages/contracts/.env', 'SECRET=1\n');
	writeFile(alone.root, 'packages/contracts/node_modules/dep/index.js', '');
	writeFile(alone.root, 'packages/contracts/dist/node_modules/dep/index.js', '');
	const saved = join(alone.sandbox, 'builds');
	saveBuilds(alone.root, saved);
	const paths = existsSync(saved) ? under(saved) : [];
	must(
		paths.some(path => path.endsWith(join('dist', 'index.js'))),
		want,
		paths.join('\n')
	);
	must(!paths.some(path => /\.env|node_modules/.test(path)), want, paths.join('\n'));

	const run = () => {
		const p = begin({ clear: false, files: WORKSPACE });
		workspace(p.root, 1);
		nx(p);
		toCode(p);
		const builds = join(projectState(modelOf(p)), 'builds');
		must(existsSync(builds), want, builds);
		return { p, builds };
	};
	const reported = run();
	finishCode(reported.p);
	const report = answer(reported.p, nx(reported.p), cleanFor);
	must(text(report).includes('ACTION: report'), want, report);
	must(!existsSync(reported.builds), want, reported.builds);

	const cleared = run();
	wc(cleared.p, ['state', 'clear'], '');
	must(!existsSync(cleared.builds), want, cleared.builds);
});

const EPERM = 'Error: connect EPERM 127.0.0.1:5433';
const LINT_SH = `cat "$STUB_DIR/l.out" 2>/dev/null
exit "$(cat "$STUB_DIR/l.code" 2>/dev/null || echo 0)"
`;

test('A9: a sandbox failure of a touched spec and of a lint check is environment', () => {
	const want = 'a sandbox failure is environment';
	const checks = [
		{ kind: 'test', run: 'sh check.sh' },
		{ kind: 'lint', run: 'sh lint.sh' },
	];
	const p = begin({ config: { ...CONFIG, app: { checks } }, files: { 'lint.sh': LINT_SH } });
	const spec = error => `test at tests/a.test.mjs:1:1\n✖ boom (1ms)\n${error}\n`;
	stubOutput(p, 't', spec(EPERM), 1);
	stubOutput(p, 'l', 'Error: EMFILE: too many open files, watch\n', 2);
	const r = toReview(p);
	const tester = runOf(p).results?.tester;
	must(tester?.environment === 2 && !tester.caused && !tester.unsure, want, r);
	must(text(r).includes('ACTION: ask'), want, r);
	must(text(r).includes('Some checks did not run: the environment stopped them.'), want, r);
	must(!runOf(p).round, want, r);

	const refused = spec('Error: connect ECONNREFUSED 127.0.0.1:5433');
	const tagOf = paths => tagFailures(refused, p.root, paths)[0].tag;
	must(tagOf(['tests/a.test.mjs']) === 'caused', want, tagOf(['tests/a.test.mjs']));
	must(tagOf([]) === 'pre-existing', want, tagOf([]));
});

test('A10: red reports tests that fail in the sandbox as environment, and continue turns it off', () => {
	const want = 'red reports a sandbox failure as environment';
	const p = begin();
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, { A1: [EPERM, 1], A2: [EPERM, 1], A3: ['ok', 0] });
	const red = wc(p, ['red'], '');
	must(/RED: environment/.test(red.stdout), want, red);
	must(!runOf(p).red, want, red);
	result(p, 'implementer', impl());
	const asked = nx(p);
	must(runOf(p).ask?.kind === 'environment', want, asked);
	const again = decide(p, 'continue', 'turn the sandbox off');
	must(/^SANDBOX:/m.test(text(again)), want, again);
});

// Puts a `git` first on the PATH for this test. It fails for each command in `commands` and calls the
// real git for all others.
function failGit(t, p, commands) {
	const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
	const patterns = commands.map(command => `"${command}"*`).join('|');
	writeFile(
		p.sandbox,
		'bin/git',
		`#!/bin/sh
case "$1 $2" in
  ${patterns}) echo "fatal: stub git $1 failed" >&2; exit 128 ;;
esac
exec '${real}' "$@"
`
	);
	chmodSync(join(p.sandbox, 'bin/git'), 0o755);
	const path = process.env.PATH;
	process.env.PATH = `${join(p.sandbox, 'bin')}:${path}`;
	t.after(() => (process.env.PATH = path));
}

// The stub runner for a copy that is not a worktree: in the copy it prints the results of the red state.
const COPY_RUNNER = `f="$STUB_DIR/$1"
case "$(pwd -P)" in */wc-copy-*) f="$f.red" ;; esac
[ -f "$f.out" ] && cat "$f.out"
exit "$(cat "$f.code" 2>/dev/null || echo 0)"
`;

test('A11: when git cannot add a worktree, the copy has the files of the commit', t => {
	const want = 'the copy works without a worktree';
	const p = begin({ files: { 'runner.sh': COPY_RUNNER } });
	toCode(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n// a better test\n');
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	results(p, GREEN);
	failGit(t, p, ['worktree add']);
	const green = wc(p, ['red'], '');
	must(/RED: green/.test(green.stdout), want, green);
});

test('A12: when the copy cannot run, the question has the error of git', t => {
	const want = 'the question has the error of git';
	const p = begin();
	toCode(p);
	finishCode(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n// changed\n');
	failGit(t, p, ['worktree add', 'checkout-index']);
	const asked = nx(p);
	for (const part of [
		'stub git worktree failed',
		'stub git checkout-index failed',
		'could not check the changed tests',
	]) {
		must(text(asked).includes(part), want, asked);
	}
	must(!text(asked).includes('do not fail as the plan expects'), want, asked);
	const accepted = decide(p, 'accept', 'the change is right');
	must(isReview(accepted), want, accepted);
});

// The transcript of a planner. `work` adds one turn that uses `tokens` in `seconds`, and then the
// planner stops.
function planner(p) {
	const dir = join(p.sandbox, 'subagents');
	mkdirSync(dir, { recursive: true });
	const file = join(dir, 'agent-p1.jsonl');
	let turns = 0;
	return (tokens, seconds) => {
		const at = s => new Date(Date.UTC(2026, 0, 1, ++turns, 0, s)).toISOString();
		const hour = at(0);
		const end = new Date(Date.parse(hour) + seconds * 1000).toISOString();
		const lines = [
			{ type: 'user', message: { role: 'user', content: 'Plan it.' }, timestamp: hour },
			{
				type: 'assistant',
				message: { id: `m${turns}`, usage: { input_tokens: tokens, output_tokens: 0 } },
				timestamp: end,
			},
		];
		appendFileSync(file, lines.map(l => `${JSON.stringify(l)}\n`).join(''));
		const r = runScript('agent-hook.mjs', [], {
			root: p.root,
			input: JSON.stringify({
				hook_event_name: 'SubagentStop',
				last_assistant_message: 'Done.',
				agent_id: 'p1',
				agent_type: 'workflow-core:planner',
				agent_transcript_path: file,
			}),
		});
		assert.equal(r.status, 0, r.stderr);
	};
}

const startPlan = p => wc(p, ['state', 'start', '--plan', '-'], plan());
const plannerUsage = p => {
	const { tokens, seconds } = runOf(p).agents?.planner ?? {};
	return { tokens, seconds };
};
const usageIs = (p, tokens, seconds, want) =>
	assert.deepEqual(plannerUsage(p), { tokens, seconds }, `Expect: ${want}`);

test('A13: two plans of one planner count only their own work', () => {
	const want = 'the second run counts only the new planner work';
	const p = createProject({ config: CONFIG, files: { 'a.ts': '' } });
	const work = planner(p);
	work(100, 10);
	startPlan(p);
	patchRun(p, { phase: 'done' });
	work(200, 20);
	startPlan(p);
	usageIs(p, 200, 20, want);
});

test('A14: a planner that works in an open run adds only its new work', () => {
	const want = 'a replan adds only the new planner work';
	const p = createProject({ config: CONFIG, files: { 'a.ts': '' } });
	const work = planner(p);
	work(100, 10);
	startPlan(p);
	work(200, 20);
	usageIs(p, 300, 30, want);
	patchRun(p, { phase: 'done' });
	work(400, 40);
	startPlan(p);
	usageIs(p, 400, 40, want);
});

test('A15: the item file has the whole text of its criteria and steps', () => {
	const want = 'the item file has the full text';
	const planText = ITEM_PLAN.replace(
		'- A1 one\n',
		'- A1 one with `a.ts`, `Expect:` and `- A1 (manual) Expect: x` lines\n  - and its detail\n'
	)
		.replace('- A3 three', '- A3 three (manual)')
		.replace(
			'Uses: none\nCriteria: A1, A2',
			'Uses: `a`, `b`\nCriteria: A1, A2\n- S2 edit `a.ts`. Files: `a.ts`\n  - keep the old name'
		);
	const p = begin({ plan: planText });
	const folder = join(projectState(modelOf(p)), 'items');
	const read = name => readFileSync(join(folder, name), 'utf8');
	const first = read('I1-add-parser.md');
	for (const part of [
		'- A1 Expect: boom\n  Criterion: one with `a.ts`, `Expect:` and `- A1 (manual) Expect: x` lines\n',
		'and its detail',
		'Criterion: two',
		'keep the old name',
		'Uses: `a`, `b`\n',
	]) {
		must(first.includes(part), want, `${part}\n---\n${first}`);
	}
	const second = read('I2-use-parser.md');
	must(/Criterion: .*\(manual\)/.test(second), want, second);
	const [fromFile] = itemsOf(first);
	const [fromPlan] = itemsOf(planText);
	assert.deepEqual(
		fromFile.checks.map(c => [c.id, c.expect]),
		[
			['A1', 'boom'],
			['A2', 'bang'],
		],
		want
	);
	assert.deepEqual(fromFile.steps, fromPlan.steps, want);
	assert.equal(fromFile.command, fromPlan.command, want);
});

test('A16: the metrics count the questions of each kind and the repeated ones', () => {
	const want = 'the metrics count the questions';
	const p = begin();
	const planAsk = { type: 'ask', text: 'plan: Change the plan, or stop?' };
	patchRun(p, {
		events: [planAsk, { type: 'ask', text: 'red: The tests do not fail.' }, planAsk],
	});
	const file = metricsFile(modelOf(p));
	recordMetrics(projectState(modelOf(p)), '', { added: 0, deleted: 0, files: [] }, file);
	const [entry] = readMetrics(file);
	must(entry.asks?.length === 3, want, JSON.stringify(entry));
	const shown = wc(p, ['metrics']).stdout;
	for (const line of [/^ +plan: 2$/m, /^ +red: 1$/m, /^repeated questions: 1$/m]) {
		must(line.test(shown), want, shown);
	}
});

const pluginFile = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('A17: the reference has the saved builds and no limit on sibling packages', () => {
	const want = 'the reference describes 0.41.0';
	const reference = pluginFile('docs/reference.md');
	for (const part of ['saved builds', 'EMFILE', 'No change:', 'planner-counted.json']) {
		must(reference.includes(part), want, part);
	}
	must(!/current\s+code\s+of\s+that\s+package/.test(reference), want, 'the old limit is there');
});

test('A18: the changelog has version 0.41.0 and names the saved builds', () => {
	const want = 'version 0.41.0';
	const entry = pluginFile('CHANGELOG.md')
		.split(/^## /m)
		.find(e => e.startsWith('0.41.0 - 2026-12-30\n'));
	must(/saved builds/i.test(entry ?? ''), want, entry);
});
