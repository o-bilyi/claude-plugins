import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { planPaths } from '../scripts/lib/scope.mjs';
import {
	cleanup,
	createProject,
	createWorkspace,
	git,
	readLog,
	runScript,
	writeFile,
} from './helpers.mjs';

after(cleanup);

const APP = {
	version: 1,
	app: {
		checks: [
			{ kind: 'typecheck', run: './node_modules/.bin/tsc --noEmit' },
			{ kind: 'test', run: './node_modules/.bin/vitest run' },
		],
	},
};

const wc = (p, args, input) => runScript('wc.mjs', args, { root: p.root, input });
const json = r => JSON.parse(r.stdout);

const finding = (over = {}) => ({
	reviewer: 'reviewer',
	id: 'reviewer B1',
	severity: 'blocking',
	category: 'correctness',
	path: 'a.ts:3',
	summary: "the user's input is not checked",
	...over,
});
// A plan with every part that `plan check` needs.
const plan = ({
	mode = 'full',
	kind = 'feature',
	files = ['a.ts'],
	extra = '',
	cause = kind === 'bug' ? '## Root cause\nHypothesis: the loop ends too early' : '',
} = {}) =>
	[
		'## Interview',
		'Why: the task needs it',
		'Approach: the smallest change',
		'- Q: Which files? — A: a.ts',
		'## Steps',
		`- S1 edit ${files.map(f => `\`${f}\``).join(', ')}`,
		extra,
		'## Reuse map',
		'- none found',
		'## Acceptance criteria',
		'- A1 it works (manual)',
		'## Out of scope',
		'- nothing',
		'## Size estimate',
		'10 lines',
		cause,
		'## Execution',
		`Mode: ${mode}`,
		`Kind: ${kind}`,
		'',
	].join('\n');

const review = (p, findings) => wc(p, ['state', 'review', '-', '--json'], JSON.stringify(findings));

describe('wc.mjs state', () => {
	test('set several pairs, get and clear', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.deepEqual(json(wc(p, ['state', '--json'])), {});
		assert.equal(wc(p, ['state', 'set', 'phase=implement', 'round=2']).status, 0);
		const run = json(wc(p, ['state', '--json']));
		assert.equal(run.phase, 'implement');
		assert.equal(run.round, 2);
		assert.equal(wc(p, ['state', 'get', 'phase']).stdout, 'implement\n');
		assert.equal(wc(p, ['state', 'get', 'missing']).status, 1);
		assert.equal(wc(p, ['state', 'set', 'phase']).status, 2);
		wc(p, ['state', 'clear']);
		assert.deepEqual(json(wc(p, ['state', '--json'])), {});
	});

	test('start keeps the mode, the branch and a copy of the plan', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const run = json(wc(p, ['state', 'start', '--plan', '-', '--json'], plan({ mode: 'quick' })));
		assert.equal(run.mode, 'quick');
		assert.equal(run.kind, 'feature');
		assert.equal(run.phase, 'preflight');
		assert.equal(run.round, 0);
		assert.deepEqual(Object.keys(run.branches), ['.']);
		assert.equal(json(wc(p, ['state', 'start', 'full', '--json'])).mode, 'full');
		assert.equal(wc(p, ['state', 'start', 'slow']).status, 2);
	});

	test('preflight moves the run to implement', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		wc(p, ['state', 'start', 'full']);
		wc(p, ['preflight', '--json']);
		assert.equal(wc(p, ['state', 'get', 'phase']).stdout, 'implement\n');
	});

	test('round counts up to process.maxRounds, then exits 1', () => {
		const p = createProject({
			config: { ...APP, process: { maxRounds: 2 } },
			files: { 'a.ts': '' },
		});
		wc(p, ['state', 'start', 'full']);
		assert.match(wc(p, ['state', 'round']).stdout, /round 1 of 2/);
		assert.equal(wc(p, ['state', 'round']).status, 0);
		const r = wc(p, ['state', 'round']);
		assert.equal(r.status, 1);
		assert.match(r.stdout, /NEXT: ask \(no round left/);
		assert.equal(wc(p, ['state', 'get', 'phase']).stdout, 'fix\n');
	});

	test('review decides the next step from the findings', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		wc(p, ['state', 'start', 'full']);
		const first = json(
			review(p, [finding(), finding({ id: 'reviewer F1', severity: 'should-fix' })])
		);
		assert.equal(first.pass, 1);
		assert.equal(first.blocking, 1);
		assert.equal(first.shouldFix, 1);
		assert.equal(first.next, 'fix');
		wc(p, ['state', 'round']);
		assert.equal(json(review(p, [])).next, 'report');
		assert.equal(wc(p, ['state', 'get', 'phase']).stdout, 'report\n');
		const run = json(wc(p, ['state', '--json']));
		assert.equal(run.findings.length, 2);
		assert.equal(run.findings[0].pass, 1);
	});

	test('review asks the user when the same blocking finding is in three passes', () => {
		const p = createProject({
			config: { ...APP, process: { maxRounds: 5 } },
			files: { 'a.ts': '' },
		});
		wc(p, ['state', 'start', 'full']);
		assert.equal(json(review(p, [finding()])).next, 'fix');
		wc(p, ['state', 'round']);
		assert.equal(json(review(p, [finding({ id: 'reviewer B2', path: 'a.ts:9' })])).next, 'fix');
		wc(p, ['state', 'round']);
		const r = review(p, [finding({ id: 'reviewer B1', summary: 'other words' })]);
		assert.equal(json(r).next, 'ask');
		assert.deepEqual(json(r).repeated, ['reviewer | a.ts | correctness']);
		const text = wc(p, ['state', 'review', '-'], '[]');
		assert.match(text.stdout, /NEXT: report/);
	});

	test('review asks the user when no round is left', () => {
		const p = createProject({
			config: { ...APP, process: { maxRounds: 1 } },
			files: { 'a.ts': '' },
		});
		wc(p, ['state', 'start', 'full']);
		wc(p, ['state', 'round']);
		const r = json(review(p, [finding()]));
		assert.equal(r.next, 'ask');
		assert.match(r.reason, /no round left/);
	});

	test('review rejects findings without the needed fields, and a value that is not stdin', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		wc(p, ['state', 'start', 'full']);
		assert.equal(review(p, [{ id: 'B1' }]).status, 2);
		assert.equal(wc(p, ['state', 'review', '-'], 'not json').status, 2);
		assert.equal(wc(p, ['state', 'review', '[]']).status, 2);
	});

	test('a workspace keeps the state in the first repo', () => {
		const p = createWorkspace({
			config: { version: 1, units: { a: { dir: 'a' }, b: { dir: 'b' } } },
			repos: { a: { 'x.ts': '' }, b: { 'y.ts': '' } },
		});
		wc(p, ['state', 'set', 'phase=review']);
		assert.equal(wc(p, ['state', 'get', 'phase']).stdout, 'review\n');
	});

	test('session start reports a run in progress, and the branch of another run', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		wc(p, ['state', 'start', 'full']);
		wc(p, ['state', 'set', 'phase=review', 'round=1']);
		const r = runScript('session-start.mjs', [], { root: p.root });
		assert.match(r.stdout, /workflow run in progress: mode=full phase=review round=1/);
		wc(p, ['state', 'set', 'branches={".":"feature/old"}']);
		assert.match(
			runScript('session-start.mjs', [], { root: p.root }).stdout,
			/in progress on another branch \(\.: feature\/old\)/
		);
		wc(p, ['state', 'set', 'phase=done']);
		assert.doesNotMatch(runScript('session-start.mjs', [], { root: p.root }).stdout, /in progress/);
	});

	test('an unknown action is a usage error', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.equal(wc(p, ['state', 'drop', 'x']).status, 2);
	});
});

describe('wc.mjs metrics', () => {
	test('record adds what the run and the diff know, and ends the run', () => {
		const p = createProject({ config: APP, files: { 'a.ts': 'one\n' } });
		assert.match(wc(p, ['metrics']).stdout, /No workflow runs recorded/);
		wc(p, ['state', 'start', 'quick']);
		writeFile(p.root, 'a.ts', 'one\ntwo\n');
		review(p, [finding({ category: 'reuse' })]);
		wc(p, ['state', 'round']);
		review(p, []);
		const entry = json(
			wc(p, ['metrics', 'record', '-', '--json'], '{"result":"PASS","caused":3,"estimate":5}')
		);
		assert.equal(entry.mode, 'quick');
		assert.equal(entry.rounds, 1);
		assert.equal(entry.passes, 2);
		assert.equal(entry.added, 1);
		assert.equal(entry.kind, 'feature');
		assert.equal(entry.ratio, 0.2);
		assert.equal(entry.asked, false);
		assert.equal(typeof entry.seconds, 'number');
		assert.deepEqual(Object.keys(entry.times).sort(), ['fix', 'preflight', 'report', 'review']);
		assert.equal(entry.findings.length, 1);
		assert.match(entry.findings[0].summary, /user's input/);
		assert.equal(wc(p, ['state', 'get', 'phase']).stdout, 'done\n');

		assert.equal(wc(p, ['metrics', 'record', '-'], '').status, 2);
		wc(p, ['state', 'clear']);
		wc(p, ['metrics', 'record', '-'], '');
		const out = json(wc(p, ['metrics', '--json']));
		assert.equal(out.entries.length, 2);
		assert.equal(out.summary.meanRounds, 0.5);
		assert.equal(out.summary.caused, 3);
		assert.deepEqual(out.summary.blockingByReviewer, { reviewer: 1 });
		assert.deepEqual(out.summary.categories, { reuse: 1 });
		assert.deepEqual(out.summary.kinds, { feature: 2 });
		assert.equal(out.summary.medianRatio, 0.2);
		const text = wc(p, ['metrics']).stdout;
		assert.match(text, /mean rounds: 0\.5/);
		assert.match(text, /stopped to ask: 0 of 2/);
		assert.match(text, /size against the estimate \(median\): 0\.20x/);
		assert.match(text, /mean time by phase:\n  preflight: /);
	});

	test('the metrics of a worktree go to the git dir that all worktrees share', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const tree = join(p.sandbox, 'tree');
		git(p.root, ['worktree', 'add', '-q', '-b', 'side', tree]);
		const inTree = { ...p, root: tree };
		assert.equal(wc(inTree, ['metrics', 'record', '-'], '{"result":"PASS"}').status, 0);
		wc(p, ['metrics', 'record', '-'], '{"result":"FAIL"}');
		const file = join(p.realRoot, '.git/workflow-core/metrics.jsonl');
		assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 2);
		git(p.root, ['worktree', 'remove', '--force', tree]);
		assert.equal(json(wc(p, ['metrics', '--json'])).entries.length, 2);
	});

	test('record takes only the fields that the script does not know', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.equal(wc(p, ['metrics', 'record', '-'], 'oops').status, 2);
		assert.equal(wc(p, ['metrics', 'record', '-'], '{"rounds":9}').status, 2);
		assert.equal(wc(p, ['metrics', 'record', '{}']).status, 2);
	});
});

describe('wc.mjs plan check', () => {
	const check = (p, text) => wc(p, ['plan', 'check', '--plan', '-'], text);

	test('a full plan passes, and the problems of a short plan are listed', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const ok = check(p, plan());
		assert.equal(ok.status, 0, ok.stdout);
		assert.match(ok.stdout, /Plan check: ok \(mode=full, kind=feature\)/);
		const r = check(p, '## Steps\n- S1 edit `a.ts`\n- S1 again\n');
		assert.equal(r.status, 1);
		for (const re of [
			/no `## Execution` part/,
			/no acceptance criteria/,
			/the ID S1 is used two times/,
			/no Reuse map/,
			/no Out of scope/,
			/no Size estimate/,
			/NEXT: fix the plan/,
		]) {
			assert.match(r.stdout, re);
		}
	});

	test('a quick plan needs no size estimate; a missing file needs "(new)"', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const quick = plan({ mode: 'quick' }).replace('## Size estimate\n10 lines\n', '');
		assert.equal(check(p, quick).status, 0);
		const missing = check(p, plan({ files: ['a.ts', 'src/b.ts'] }));
		assert.match(missing.stdout, /`src\/b\.ts` does not exist/);
		const added = plan().replace('- S1 edit `a.ts`', '- S1 edit `a.ts`\n- S2 add `src/b.ts` (new)');
		assert.equal(check(p, added).status, 0);
	});

	test('a bug plan needs a reproduction with a command of a known unit', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.match(check(p, plan({ kind: 'bug' })).stdout, /needs a `## Reproduction` part/);
		const repro = cmd => `## Reproduction\n${cmd}`;
		assert.equal(
			check(p, plan({ kind: 'bug', extra: repro('Unit: app\nCommand: `false`') })).status,
			0
		);
		assert.equal(check(p, plan({ kind: 'bug', extra: repro('Command: `false`') })).status, 0);
		assert.match(
			check(p, plan({ kind: 'bug', extra: repro('Unit: web\nCommand: `false`') })).stdout,
			/unit web is not a unit/
		);
		assert.equal(check(p, plan({ kind: 'bug', extra: repro('Manual: open the page') })).status, 0);
		assert.match(check(p, plan({ kind: 'chore' })).stdout, /Kind must be one of feature, bug/);
	});

	test('A1: a bug plan needs a Root cause part', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const text = plan({ kind: 'bug', cause: '', extra: '## Reproduction\nManual: open the page' });
		const r = check(p, text);
		assert.equal(r.status, 1);
		assert.match(r.stdout, /needs a `## Root cause` part/);
	});

	test('A2: a cause needs evidence with a path and a line; a hypothesis needs none', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const bug = cause =>
			check(p, plan({ kind: 'bug', cause, extra: '## Reproduction\nManual: open the page' }));
		assert.match(
			bug('## Root cause\nCause: the loop').stdout,
			/needs an `Evidence: <path>:<line>`/
		);
		assert.match(
			bug('## Root cause\nCause: the loop\nEvidence: the loop is wrong').stdout,
			/needs an `Evidence: <path>:<line>`/
		);
		assert.equal(bug('## Root cause\nCause: the loop\nEvidence: a.ts:12').status, 0);
		assert.equal(bug('## Root cause\nCause: the loop\nEvidence: `a.ts:12`').status, 0);
		assert.equal(bug('## Root cause\nHypothesis: the loop').status, 0);
		assert.match(bug('## Root cause\nNotes: none').stdout, /needs a `Cause:` line/);
	});

	test('A3: a feature plan needs no Root cause part', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const r = check(p, plan());
		assert.equal(r.status, 0);
		assert.doesNotMatch(r.stdout, /Root cause/);
	});

	const auto = (opts = {}) => plan(opts).replace(' (manual)', '');
	const FIRST =
		'## Tests first\nCommand: `node --test --test-name-pattern {id}`\n- A1 Expect: boom';
	const withTasks = text => text.replace('## Execution', '## Tasks\n- T1: S1\n## Execution');

	test('A2: a full feature plan with an automatic criterion needs a Tests first part', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.match(check(p, auto()).stdout, /needs a `## Tests first` part/);
		assert.equal(check(p, withTasks(auto({ extra: FIRST }))).status, 0);
		assert.equal(check(p, auto({ mode: 'quick' })).status, 0);
		assert.equal(check(p, plan()).status, 0);
		const bug = auto({ kind: 'bug', extra: '## Reproduction\nManual: open the page' });
		assert.doesNotMatch(check(p, bug).stdout, /Tests first/);
	});

	test('A3: plan check reports a command with no {id}, a criterion with no line, no Tasks', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const r = check(p, auto({ extra: '## Tests first\nCommand: `node --test`' }));
		for (const re of [
			/Command:` line with `\{id\}`/,
			/needs `A1 Expect: <text>` or `A1 \(holds\)`/,
			/needs a `## Tasks` part/,
		]) {
			assert.match(r.stdout, re);
		}
		const holds = FIRST.replace('A1 Expect: boom', 'A1 (holds)');
		assert.equal(check(p, withTasks(auto({ extra: holds }))).status, 0);
	});

	test('state start does not start a run with a plan that misses parts', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const r = wc(p, ['state', 'start', '--plan', '-'], '## Steps\n- S1 edit `a.ts`\n');
		assert.equal(r.status, 1);
		assert.match(r.stdout, /Plan check: \d+ problem/);
		assert.deepEqual(json(wc(p, ['state', '--json'])), {});
	});
});

describe('wc.mjs repro', () => {
	const bug = command =>
		plan({ kind: 'bug', extra: `## Reproduction\nUnit: app\nCommand: \`${command}\`` });

	test('fails first, then passes after the fix; a changed test stops the run', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.equal(wc(p, ['repro']).status, 2);
		assert.equal(
			wc(p, ['state', 'start', '--plan', '-'], bug('grep -q weaker a.test.ts || test -f fixed.txt'))
				.status,
			0
		);
		writeFile(p.root, 'a.test.ts', 'the test\n');
		const first = wc(p, ['repro']);
		assert.equal(first.status, 0);
		assert.match(first.stdout, /REPRO: reproduced[\s\S]*NEXT: fix/);
		writeFile(p.root, 'fixed.txt', 'yes\n');
		assert.match(wc(p, ['repro']).stdout, /REPRO: fixed\nNEXT: continue/);
		writeFile(p.root, 'a.test.ts', 'a weaker test\n');
		const changed = wc(p, ['repro']);
		assert.match(changed.stdout, /REPRO: test-changed\nNEXT: ask \(.*a\.test\.ts/);
		const entry = json(wc(p, ['metrics', 'record', '-', '--json'], '{"result":"FAIL"}'));
		assert.equal(entry.kind, 'bug');
		assert.equal(entry.asked, true);
		assert.deepEqual(entry.repro, { status: 'fixed', changed: ['a.test.ts'] });
	});

	test('a command that passes before the fix does not reproduce the bug', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		wc(p, ['state', 'start', '--plan', '-'], bug('true'));
		assert.match(wc(p, ['repro']).stdout, /REPRO: not-reproduced\nNEXT: ask/);
		assert.equal(wc(p, ['state', 'get', 'asked']).stdout, 'true\n');
	});

	test('a fix that does not work exits 1 with the output', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		wc(p, ['state', 'start', '--plan', '-'], bug('echo still broken; false'));
		wc(p, ['repro']);
		const r = wc(p, ['repro']);
		assert.equal(r.status, 1);
		assert.match(r.stdout, /REPRO: still-failing\nstill broken\nNEXT: fix/);
	});

	test('a manual reproduction asks the user', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const text = plan({ kind: 'bug', extra: '## Reproduction\nManual: open the page' });
		wc(p, ['state', 'start', '--plan', '-'], text);
		assert.match(wc(p, ['repro']).stdout, /NEXT: ask \(manual reproduction: open the page\)/);
	});
});

describe('wc.mjs coverage', () => {
	const criteria = list => plan().replace('- A1 it works (manual)', list);

	test('lists the criteria that no touched test names, and always exits 0', () => {
		const config = { ...APP, process: { testsFirst: 'off' } };
		const p = createProject({ config, files: { 'a.ts': '' } });
		assert.equal(wc(p, ['coverage']).status, 2);
		const text = criteria('- A1 adds\n- **A2** rounds\n- A3 (manual) looks right\n- A10 big');
		assert.equal(wc(p, ['state', 'start', '--plan', '-'], text).status, 0);
		writeFile(p.root, 'a.ts', 'A2 in code is not a test\n');
		writeFile(p.root, 'test/a.test.ts', "test('A1: adds', () => {});\n");
		const r = wc(p, ['coverage']);
		assert.equal(r.status, 0);
		assert.match(r.stdout, /COVERAGE: 1\/3 acceptance criteria have a test/);
		assert.match(r.stdout, /- A1: test\/a\.test\.ts/);
		assert.match(r.stdout, /- A2: no touched test names A2/);
		assert.match(r.stdout, /- A10: no touched test names A10/);
		assert.match(r.stdout, /Manual \(no test needed\): A3/);
		assert.match(r.stdout, /The reviewer checks/);
		assert.doesNotMatch(r.stdout, /NEXT:/);
		writeFile(p.root, 'a_test.go', '// A2 and A10\n');
		const ok = json(wc(p, ['coverage', '--json']));
		assert.equal(ok.ok, true);
		assert.deepEqual(ok.missing, []);
		assert.deepEqual(ok.manual, ['A3']);
	});

	test('--plan reads the plan without a run', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		writeFile(p.root, 'spec/a.spec.ts', "it('A1', () => {});\n");
		const r = wc(p, ['coverage', '--plan', '-'], plan().replace(' (manual)', ''));
		assert.equal(r.status, 0, r.stdout);
		assert.match(r.stdout, /COVERAGE: 1\/1/);
	});
});

describe('wc.mjs scope', () => {
	test('planPaths takes backticked files and dirs, and not identifiers', () => {
		assert.deepEqual(
			planPaths(
				'Edit `src/a.ts`, `./lib/` and `README.md` with `Array.isArray`; run `npm test` and `src/*.ts`.'
			),
			{ paths: ['src/a.ts', 'lib/', 'README.md'], forbidden: [] }
		);
	});

	test('planPaths keeps the out-of-scope paths apart', () => {
		const plan = [
			'## Steps',
			'- S1 edit `src/a.ts`',
			'## Out of scope',
			'- do not touch `src/config.ts` or `src/a.ts`',
			'## Tests',
			'- `test/a.test.ts`',
		].join('\n');
		assert.deepEqual(planPaths(plan), {
			paths: ['src/a.ts', 'test/a.test.ts'],
			forbidden: ['src/config.ts'],
		});
		assert.deepEqual(
			planPaths('- **Steps:** `a.ts`\n- **Out of scope:** `b.ts`\n- **Tests:** `c.ts`'),
			{
				paths: ['a.ts', 'c.ts'],
				forbidden: ['b.ts'],
			}
		);
	});

	test('lists touched files outside the plan and in its out of scope, and exits 1', () => {
		const p = createProject({
			config: APP,
			files: { 'src/a.ts': '', 'src/b.ts': '', 'lib/c.ts': '', 'src/config.ts': '' },
		});
		for (const f of ['src/a.ts', 'src/b.ts', 'lib/c.ts', 'src/config.ts'])
			writeFile(p.root, f, 'x\n');
		const r = wc(
			p,
			['scope', '--plan', '-', '--json'],
			'Change `src/a.ts` and the files in `lib/`.\n## Out of scope\n- `src/config.ts`'
		);
		assert.equal(r.status, 1);
		assert.deepEqual(json(r).extra, ['src/b.ts']);
		assert.deepEqual(json(r).forbidden, ['src/config.ts']);
		assert.deepEqual(json(r).planned.sort(), ['lib/c.ts', 'src/a.ts']);
	});

	test('without --plan it uses the plan of the run', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.equal(wc(p, ['scope']).status, 2);
		assert.equal(wc(p, ['scope', '--plan']).status, 2);
		wc(p, ['state', 'start', 'full', '--plan', '-'], plan());
		writeFile(p.root, 'a.ts', 'x\n');
		const r = wc(p, ['scope']);
		assert.equal(r.status, 0, r.stderr);
		assert.match(r.stdout, /Every touched file is in the plan/);
	});

	test('a quick run past the limits changes to full mode', () => {
		const p = createProject({
			config: APP,
			files: { 'a.ts': '', 'b.ts': '', 'c.ts': '', 'd.ts': '' },
		});
		wc(p, ['state', 'start', 'quick', '--plan', '-'], plan({ mode: 'quick' }));
		writeFile(p.root, 'a.ts', 'x\n');
		assert.doesNotMatch(wc(p, ['scope']).stdout, /MODE/);
		for (const f of ['b.ts', 'c.ts', 'd.ts']) writeFile(p.root, f, 'x\n');
		assert.match(
			wc(p, ['scope']).stdout,
			/MODE: full \(quick limits exceeded: 1 unit\(s\), 4 file/
		);
		assert.equal(wc(p, ['state', 'get', 'mode']).stdout, 'full\n');
	});

	test('lists the dependency changes that the plan does not name', () => {
		const pkg = deps => JSON.stringify({ name: 'app', scripts: {}, ...deps });
		const p = createProject({
			config: APP,
			files: {
				'package.json': pkg({ dependencies: { lodash: '^4.0.0', left: '1.0.0' } }),
				'go.mod': 'module x\n\nrequire (\n\tgithub.com/a/b v1.0.0\n)\n',
				'requirements.txt': 'requests==2.31\n',
			},
		});
		writeFile(
			p.root,
			'package.json',
			pkg({
				dependencies: { lodash: '^4.1.0', 'date-fns': '^3.0.0' },
				devDependencies: { vitest: '^2.0.0' },
			})
		);
		writeFile(
			p.root,
			'go.mod',
			'module x\n\nrequire (\n\tgithub.com/a/b v1.0.0\n\tgithub.com/c/d v0.2.0\n\tgithub.com/e/f v1.0.0 // indirect\n)\n'
		);
		writeFile(p.root, 'requirements.txt', 'requests==2.31\nPyYAML>=6  # config\n-r dev.txt\n');
		const text = [
			'Edit `package.json`, `go.mod` and `requirements.txt`.',
			'Add `date-fns@3` and `github.com/c/d v0.2.0`. Add `pyyaml`.',
			'## Out of scope',
			'- `vitest`',
		].join('\n');
		const r = wc(p, ['scope', '--plan', '-', '--json'], text);
		assert.equal(r.status, 1, r.stdout);
		const { deps } = json(r);
		const names = list => list.map(d => `${d.change} ${d.name}`).sort();
		assert.deepEqual(names(deps.planned), [
			'added date-fns',
			'added github.com/c/d',
			'added pyyaml',
		]);
		assert.deepEqual(names(deps.extra), ['changed lodash', 'removed left']);
		assert.deepEqual(names(deps.forbidden), ['added vitest']);
		const out = wc(p, ['scope', '--plan', '-'], text).stdout;
		assert.match(
			out,
			/dependency changes not in the plan:\n {2}package\.json: changed lodash \^4\.0\.0 → \^4\.1\.0/
		);
		assert.match(
			out,
			/dependency changes out of scope in the plan:\n {2}package\.json: added vitest devDependencies \^2\.0\.0/
		);
	});

	test('a dependency change in a quick run changes it to full mode', () => {
		const p = createProject({ config: APP, files: { 'package.json': '{}' } });
		const text = plan({ mode: 'quick', files: ['package.json'] }).replace('it works', 'uses `ms`');
		wc(p, ['state', 'start', 'quick', '--plan', '-'], text);
		writeFile(p.root, 'package.json', '{"scripts":{"x":"y"}}');
		assert.doesNotMatch(wc(p, ['scope']).stdout, /MODE/);
		writeFile(p.root, 'package.json', '{"dependencies":{"ms":"^2.0.0"}}');
		const r = wc(p, ['scope']);
		assert.equal(r.status, 0, r.stdout);
		assert.match(r.stdout, /MODE: full \(.*1 dependency change/);
	});

	test('accepts repo-relative plan paths in a workspace', () => {
		const p = createWorkspace({
			config: { version: 1, units: { api: { dir: 'api' } } },
			repos: { api: { 'src/x.ts': '' } },
		});
		writeFile(p.root, 'api/src/x.ts', 'y\n');
		writeFile(p.root, 'plan.md', 'Edit `src/x.ts`.');
		const r = wc(p, ['scope', '--plan', join(p.root, 'plan.md')]);
		assert.equal(r.status, 0, r.stdout);
		assert.match(r.stdout, /Every touched file is in the plan/);
	});
});

describe('wc.mjs writing', () => {
	test('prints the STE rules and the project guide in one call', () => {
		const p = createProject({
			config: { ...APP, writing: { style: 'ste100', guide: 'docs/writing.md' } },
			files: { 'a.ts': '', 'docs/writing.md': 'Say "sign in", not "log in".\n' },
		});
		const out = wc(p, ['writing']).stdout;
		assert.match(out, /Simplified Technical English|STE/);
		assert.match(out, /Project writing guide \(docs\/writing\.md\)/);
		assert.match(out, /sign in/);
	});

	test('plain style and no config print one line', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.equal(wc(p, ['writing']).stdout, 'Writing style: plain. No extra rules.\n');
		const none = createProject({ files: { 'a.ts': '' } });
		assert.equal(wc(none, ['writing']).status, 0);
	});
});

describe('wc.mjs diffstat', () => {
	test('counts added and deleted lines, untracked files included', () => {
		const p = createProject({ config: APP, files: { 'a.ts': 'one\ntwo\nthree\n' } });
		writeFile(p.root, 'a.ts', 'one\nTWO\nthree\nfour\n');
		writeFile(p.root, 'b.ts', 'x\ny\n');
		const out = json(wc(p, ['diffstat', '--json']));
		assert.deepEqual(
			out.files.sort((x, y) => x.file.localeCompare(y.file)),
			[
				{ file: 'a.ts', added: 2, deleted: 1 },
				{ file: 'b.ts', added: 2, deleted: 0 },
			]
		);
		assert.equal(out.added, 4);
		assert.match(wc(p, ['diffstat']).stdout, /total: \+4 -1 in 2 file\(s\)/);
	});

	test('a file dirty before the task counts from the baseline content', () => {
		const p = createProject({ config: APP, files: { 'a.ts': 'one\ntwo\n' } });
		writeFile(p.root, 'a.ts', 'one\ntwo\nthree\n');
		writeFile(p.root, 'c.ts', 'x\n');
		assert.equal(wc(p, ['baseline', 'save', '--force']).status, 0);
		writeFile(p.root, 'a.ts', 'one\nTWO\nthree\n');
		writeFile(p.root, 'c.ts', 'x\ny\n');
		const out = json(wc(p, ['diffstat', '--json']));
		assert.deepEqual(
			out.files.sort((x, y) => x.file.localeCompare(y.file)),
			[
				{ file: 'a.ts', added: 1, deleted: 1 },
				{ file: 'c.ts', added: 1, deleted: 0 },
			]
		);
	});
});

describe('wc.mjs check --kind', () => {
	test('runs only the checks of that kind', () => {
		const p = createProject({
			config: APP,
			files: { 'a.ts': '' },
			stubs: { '.': ['tsc', 'vitest'] },
		});
		writeFile(p.root, 'a.ts', 'x\n');
		const r = runScript('wc.mjs', ['check', '--kind', 'test', '--json'], {
			root: p.root,
			env: { STUB_LOG: p.log },
		});
		assert.equal(r.status, 0, r.stderr);
		const log = readLog(p.log);
		assert.match(log, /vitest/);
		assert.doesNotMatch(log, /tsc/);
		assert.deepEqual(
			json(r).units[0].checks.map(c => c.kind),
			['test']
		);
	});

	test('--retry runs a failed test check one more time', () => {
		const p = createProject({
			config: APP,
			files: { 'a.ts': '' },
			stubs: { '.': ['tsc', 'vitest'] },
		});
		writeFile(p.root, 'a.ts', 'x\n');
		const r = runScript('wc.mjs', ['check', '--kind', 'test', '--retry', '--json'], {
			root: p.root,
			env: { STUB_LOG: p.log, STUB_FAIL: 'vitest' },
		});
		assert.equal(r.status, 1);
		const check = json(r).units[0].checks[0];
		assert.equal(check.status, 'fail');
		assert.equal(check.retry, 'fail');
		assert.equal(readLog(p.log).match(/vitest/g).length, 2);
	});

	test('rejects an unknown kind', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.equal(wc(p, ['check', '--kind', 'build']).status, 2);
	});
});

describe('config writing section', () => {
	test('accepts style and guide, rejects other styles', () => {
		const ok = createProject({
			config: { ...APP, writing: { style: 'ste100', guide: 'docs/writing.md' } },
			files: { 'a.ts': '' },
		});
		assert.equal(wc(ok, ['get', 'writing.style']).stdout, 'ste100\n');
		const bad = createProject({ config: { ...APP, writing: { style: 'fancy' } }, files: {} });
		const r = wc(bad, ['doctor']);
		assert.equal(r.status, 2);
		assert.match(r.stderr, /writing\.style must be one of plain, ste100/);
	});
});

describe('wc.mjs progress ledger', () => {
	const STEPS = '- S2 two\n- S3 three';
	const TASKS = `${STEPS}\n## Tasks\n- T1: S1, S2\n- T2: S3`;
	const startWith = (config, extra) => {
		const p = createProject({ config, files: { 'a.ts': '' } });
		assert.equal(wc(p, ['state', 'start', '--plan', '-'], plan({ extra })).status, 0);
		return p;
	};
	const ledger = p => join(p.realRoot, '.git/workflow-core/progress.md');
	const progress = p => json(wc(p, ['state', 'progress', '--json']));

	test('A1: state step records a step and gives the next step', () => {
		const p = startWith(APP, STEPS);
		const r = wc(p, ['state', 'step', 'S2', 'done']);
		assert.equal(r.status, 0);
		assert.match(r.stdout, /NEXT: S1/);
		const result = progress(p);
		assert.deepEqual(result.done, ['S2']);
		assert.equal(result.next, 'S1');
	});

	test('A2: state step with an unknown step exits 2 and keeps the run', () => {
		const p = startWith(APP, STEPS);
		const before = wc(p, ['state', '--json']).stdout;
		const r = wc(p, ['state', 'step', 'S9', 'done']);
		assert.equal(r.status, 2);
		assert.match(r.stderr, /S9 is not a step/);
		assert.equal(wc(p, ['state', '--json']).stdout, before);
	});

	test('A3: the commands add one event each, and the ledger lists them in order', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const text = plan({ kind: 'bug', extra: '## Reproduction\nManual: open the page' });
		wc(p, ['state', 'start', '--plan', '-'], text);
		wc(p, ['preflight']);
		wc(p, ['state', 'round']);
		review(p, [finding()]);
		wc(p, ['repro']);
		wc(p, ['state', 'note', '-'], 'the user chose B');
		const events = json(wc(p, ['state', '--json'])).events;
		assert.deepEqual(
			events.map(e => e.type),
			['start', 'phase', 'round', 'review', 'repro', 'note']
		);
		assert.equal(events[5].text, 'the user chose B');
		const lines = readFileSync(ledger(p), 'utf8')
			.split('\n')
			.filter(l => /^- \d{4}-\d\d-\d\dT[\d:.]+Z /.test(l));
		assert.deepEqual(
			lines.map(l => l.match(/Z (\w+):/)[1]),
			['start', 'phase', 'round', 'review', 'repro', 'note']
		);
		assert.equal(wc(p, ['state', 'note', '-'], '  \n').status, 2);
	});

	test('A4: the ledger follows each write; clear removes it; metrics record keeps it', () => {
		const p = startWith(APP, STEPS);
		assert.match(readFileSync(ledger(p), 'utf8'), /- \[ \] S1/);
		wc(p, ['state', 'step', 'S1', 'done']);
		assert.match(readFileSync(ledger(p), 'utf8'), /- \[x\] S1/);
		assert.equal(wc(p, ['metrics', 'record', '-'], '{}').status, 0);
		assert.equal(existsSync(ledger(p)), true);
		assert.match(readFileSync(ledger(p), 'utf8'), /phase: done/);
		wc(p, ['state', 'clear']);
		assert.equal(existsSync(ledger(p)), false);
	});

	test('A5: plan check reports task problems', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const extra = `${STEPS}\n## Tasks\n- T1: S1, S2\n- T1: S2, S9`;
		const r = wc(p, ['plan', 'check', '--plan', '-'], plan({ extra }));
		assert.equal(r.status, 1);
		for (const re of [
			/the task T1 is used two times/,
			/the task T1 has the unknown step S9/,
			/the step S3 is in no task/,
			/the step S2 is in two tasks/,
		]) {
			assert.match(r.stdout, re);
		}
	});

	test('A6: a plan without tasks, and a plan with good tasks, have no task problem', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.equal(wc(p, ['plan', 'check', '--plan', '-'], plan({ extra: STEPS })).status, 0);
		assert.equal(wc(p, ['plan', 'check', '--plan', '-'], plan({ extra: TASKS })).status, 0);
	});

	test('A7: state task resets the round, and metrics counts the rounds of all tasks', () => {
		const p = startWith({ ...APP, process: { maxRounds: 2 } }, TASKS);
		wc(p, ['state', 'round']);
		wc(p, ['state', 'round']);
		assert.equal(wc(p, ['state', 'round']).status, 1);
		assert.equal(wc(p, ['state', 'task', 'T2']).status, 0);
		const run = json(wc(p, ['state', '--json']));
		assert.equal(run.round, 0);
		assert.equal(run.task, 'T2');
		assert.equal(run.phase, 'implement');
		assert.equal(wc(p, ['state', 'round']).status, 0);
		assert.equal(wc(p, ['state', 'round']).status, 0);
		wc(p, ['state', 'task', 'final']);
		assert.equal(wc(p, ['state', 'get', 'phase']).stdout, 'review\n');
		wc(p, ['state', 'round']);
		assert.equal(json(wc(p, ['metrics', 'record', '-', '--json'], '{}')).rounds, 5);
	});

	test('A7: state task for the current task keeps the rounds', () => {
		const p = startWith({ ...APP, process: { maxRounds: 2 } }, TASKS);
		wc(p, ['state', 'task', 'T1']);
		wc(p, ['state', 'round']);
		assert.equal(wc(p, ['state', 'task', 'T1']).status, 0);
		assert.equal(wc(p, ['state', 'get', 'round']).stdout, '1\n');
		assert.equal(json(wc(p, ['state', '--json'])).roundsTotal, 0);
	});

	test('A3: a multi-line note is one line in the ledger', () => {
		const p = startWith(APP, STEPS);
		wc(p, ['state', 'note', '-'], 'one\ntwo');
		assert.match(readFileSync(ledger(p), 'utf8'), /note: one; two\n/);
	});

	test('A3: state set without a run writes no ledger', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		wc(p, ['state', 'set', 'k=v']);
		assert.equal(existsSync(ledger(p)), false);
	});

	test('A8: state task with an unknown task exits 2', () => {
		const p = startWith(APP, TASKS);
		const r = wc(p, ['state', 'task', 'T9']);
		assert.equal(r.status, 2);
		assert.match(r.stderr, /T9 is not a task/);
		assert.equal(wc(p, ['state', 'get', 'task']).status, 1);
		const none = startWith(APP, STEPS);
		assert.equal(wc(none, ['state', 'task', 'T1']).status, 2);
		assert.equal(wc(none, ['state', 'task', 'final']).status, 0);
	});

	test('A9: session start shows the steps, the next step, the task and the ledger', () => {
		const p = startWith(APP, TASKS);
		wc(p, ['state', 'step', 'S1', 'done']);
		wc(p, ['state', 'task', 'T1']);
		const out = runScript('session-start.mjs', [], { root: p.root }).stdout;
		assert.match(out, /steps=1\/3 next=S2 task=T1 /);
		assert.ok(out.includes(ledger(p)));
		for (const id of ['S2', 'S3']) wc(p, ['state', 'step', id, 'done']);
		const all = runScript('session-start.mjs', [], { root: p.root }).stdout;
		assert.match(all, /steps=3\/3 task=T1/);
		assert.doesNotMatch(all, /next=/);
	});

	test('A10: progress shows the open blocking findings of the last review pass', () => {
		const p = startWith(APP, STEPS);
		review(p, [finding(), finding({ id: 'reviewer F1', severity: 'should-fix' })]);
		assert.deepEqual(
			progress(p).blocking.map(f => f.id),
			['reviewer B1']
		);
		assert.match(
			wc(p, ['state', 'progress']).stdout,
			/## Open blocking findings\n\n- reviewer B1 a\.ts:3/
		);
		review(p, []);
		assert.deepEqual(progress(p).blocking, []);
	});
});

describe('wc.mjs disputes and root cause', () => {
	const start = (config = APP, kind = 'feature') => {
		const p = createProject({ config, files: { 'a.ts': '' } });
		const extra = kind === 'bug' ? '## Reproduction\nManual: open the page' : '';
		assert.equal(wc(p, ['state', 'start', '--plan', '-'], plan({ kind, extra })).status, 0);
		return p;
	};
	const dispute = (p, list) => wc(p, ['state', 'dispute', '-', '--json'], JSON.stringify(list));
	const ledger = p => readFileSync(join(p.realRoot, '.git/workflow-core/progress.md'), 'utf8');
	const B1 = { id: 'reviewer B1', evidence: 'the input is checked in b.ts:4' };

	test('A4: a dispute of a blocking finding of the last pass records its evidence', () => {
		const p = start();
		review(p, [finding(), finding({ id: 'reviewer F1', severity: 'should-fix' })]);
		const before = wc(p, ['state', '--json']).stdout;
		for (const list of [
			[{ id: 'reviewer F1', evidence: 'x' }],
			[{ id: 'reviewer B9', evidence: 'x' }],
			[B1, { id: 'reviewer B9', evidence: 'x' }],
			[{ id: 'reviewer B1', evidence: ' ' }],
		]) {
			assert.equal(dispute(p, list).status, 2);
		}
		assert.equal(wc(p, ['state', '--json']).stdout, before);
		assert.equal(dispute(p, [B1]).status, 0);
		const run = json(wc(p, ['state', '--json']));
		assert.deepEqual(run.findings[0].disputed, { evidence: B1.evidence, round: 0 });
		assert.equal(run.findings[1].disputed, undefined);
		assert.equal(run.events.filter(e => e.type === 'dispute').length, 1);
		wc(p, ['state', 'round']);
		review(p, [finding({ id: 'reviewer B2' })]);
		assert.equal(dispute(p, [B1]).status, 2);
	});

	test('A5: a blocking finding that confirms a dispute asks the user', () => {
		const p = start();
		review(p, [finding()]);
		dispute(p, [B1]);
		wc(p, ['state', 'round']);
		const r = json(review(p, [finding({ id: 'reviewer B2', confirms: 'reviewer B1' })]));
		assert.equal(r.next, 'ask');
		assert.match(r.reason, /reviewer B1/);
		assert.equal(json(wc(p, ['state', '--json'])).asked, true);
	});

	test('A6: confirms with an ID that nobody disputed exits 2 and keeps the run', () => {
		const p = start();
		review(p, [finding()]);
		const before = wc(p, ['state', '--json']).stdout;
		const r = review(p, [finding({ id: 'reviewer B2', confirms: 'reviewer B1' })]);
		assert.equal(r.status, 2);
		assert.match(r.stderr, /not a disputed finding/);
		assert.equal(review(p, [finding({ confirms: 7 })]).status, 2);
		assert.equal(wc(p, ['state', '--json']).stdout, before);
	});

	test('A7: a disputed finding does not count for the repeat of a blocking finding', () => {
		const p = start({ ...APP, process: { maxRounds: 5 } });
		review(p, [finding()]);
		wc(p, ['state', 'round']);
		review(p, [finding()]);
		dispute(p, [B1]);
		wc(p, ['state', 'round']);
		const r = json(review(p, [finding()]));
		assert.equal(r.next, 'ask');
		assert.match(r.reason, /again without confirms/);
		assert.deepEqual(r.repeated, []);
		assert.doesNotMatch(r.reason, /last 3/);
	});

	test('A8: a relisted disputed finding without confirms asks, and the ledger shows it unanswered', () => {
		const p = start({ ...APP, process: { maxRounds: 5 } });
		review(p, [finding()]);
		dispute(p, [B1]);
		wc(p, ['state', 'round']);
		const r = json(review(p, [finding({ id: 'reviewer B2' })]));
		assert.equal(r.next, 'ask');
		assert.match(r.reason, /disputed finding reviewer B1 again without confirms/);
		assert.equal(json(wc(p, ['state', '--json'])).asked, true);
		assert.match(ledger(p), /- reviewer B1: unanswered - /);
	});

	test('A8: the ledger shows each dispute as open, confirmed or withdrawn', () => {
		const p = start({ ...APP, process: { maxRounds: 5 } });
		assert.doesNotMatch(ledger(p), /## Disputes/);
		review(p, [finding(), finding({ id: 'reviewer B2', path: 'b.ts:1' })]);
		dispute(p, [B1, { id: 'reviewer B2', evidence: 'the path is right' }]);
		assert.match(ledger(p), /reviewer B1 a\.ts:3.*\[disputed\]/);
		assert.match(ledger(p), /## Disputes\n\n- reviewer B1: open - the input is checked/);
		wc(p, ['state', 'round']);
		review(p, [finding({ id: 'reviewer B3', confirms: 'reviewer B1' })]);
		assert.match(ledger(p), /- reviewer B1: confirmed - /);
		assert.match(ledger(p), /- reviewer B2: withdrawn - /);
	});

	test('A9: state cause confirmed gives fix, refuted gives ask; a feature run exits 2', () => {
		const p = start(APP, 'bug');
		assert.equal(wc(p, ['state', 'cause', 'confirmed', '-'], ' ').status, 2);
		assert.equal(wc(p, ['state', 'cause', 'maybe', '-'], 'x').status, 2);
		assert.match(wc(p, ['state', 'cause', 'confirmed', '-'], 'a.ts:3\nloops').stdout, /NEXT: fix/);
		assert.equal(json(wc(p, ['state', '--json'])).asked, undefined);
		const refuted = wc(p, ['state', 'cause', 'refuted', '-'], 'the loop is fine');
		assert.match(refuted.stdout, /NEXT: ask/);
		const run = json(wc(p, ['state', '--json']));
		assert.equal(run.asked, true);
		assert.equal(run.cause.status, 'refuted');
		assert.match(ledger(p), /root cause: refuted - the loop is fine/);
		const feature = start();
		const r = wc(feature, ['state', 'cause', 'confirmed', '-'], 'x');
		assert.equal(r.status, 2);
		assert.match(r.stderr, /bug run/);
	});

	test('A10: metrics keeps the cause, and counts the disputes and the confirmed ones', () => {
		const p = start(APP, 'bug');
		wc(p, ['state', 'cause', 'confirmed', '-'], 'a.ts:3');
		review(p, [finding(), finding({ id: 'reviewer B2', path: 'b.ts:1' })]);
		dispute(p, [B1, { id: 'reviewer B2', evidence: 'fine' }]);
		wc(p, ['state', 'round']);
		review(p, [finding({ id: 'reviewer B3', confirms: 'reviewer B1' })]);
		const entry = json(wc(p, ['metrics', 'record', '-', '--json'], '{}'));
		assert.deepEqual(entry.cause, { status: 'confirmed', evidence: 'a.ts:3' });
		const summary = json(wc(p, ['metrics', '--json'])).summary;
		assert.equal(summary.disputes, 2);
		assert.equal(summary.confirmedDisputes, 1);
		assert.match(wc(p, ['metrics']).stdout, /disputes: 2 \(1 confirmed\)/);
	});
});
