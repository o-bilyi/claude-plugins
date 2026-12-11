import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { coverage, renderCoverage } from '../scripts/lib/coverage.mjs';
import { preflight } from '../scripts/lib/preflight.mjs';
import {
	addNote,
	advancePhase,
	nextRound,
	readPlan,
	recordReview,
	startItem,
} from '../scripts/lib/runstate.mjs';
import { diffstat, planPaths, renderDiffstat, renderScope, scope } from '../scripts/lib/scope.mjs';
import { touched } from '../scripts/lib/touched.mjs';
import {
	cleanup,
	createProject,
	createWorkspace,
	git,
	modelOf,
	patchRun,
	readLog,
	recordRun,
	runOf,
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
		`- S1 edit ${files.map(f => `\`${f}\``).join(', ')}. Files: ${files.map(f => `\`${f}\``).join(', ')}`,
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

const stateDir = p => join(p.realRoot, '.git/workflow-core');
const review = (p, findings, maxRounds = 3) => recordReview(stateDir(p), findings, maxRounds);
const round = (p, maxRounds = 3) => nextRound(stateDir(p), maxRounds);

describe('wc.mjs state', () => {
	test('set several fields, read and clear', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.deepEqual(json(wc(p, ['state', '--json'])), {});
		patchRun(p, { phase: 'implement', round: 2 });
		const run = json(wc(p, ['state', '--json']));
		assert.equal(run.phase, 'implement');
		assert.equal(run.round, 2);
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

	test('round counts up to the limit, then stops', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		wc(p, ['state', 'start', 'full']);
		assert.equal(round(p, 2).round, 1);
		assert.equal(round(p, 2).ok, true);
		const r = round(p, 2);
		assert.equal(r.ok, false);
		assert.equal(runOf(p).phase, 'fix');
	});

	test('review decides the next step from the findings', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		wc(p, ['state', 'start', 'full']);
		const first = review(p, [finding(), finding({ id: 'reviewer F1', severity: 'should-fix' })]);
		assert.equal(first.pass, 1);
		assert.equal(first.blocking, 1);
		assert.equal(first.shouldFix, 1);
		assert.equal(first.next, 'fix');
		round(p);
		assert.equal(review(p, []).next, 'report');
		assert.equal(runOf(p).phase, 'report');
		const run = json(wc(p, ['state', '--json']));
		assert.equal(run.findings.length, 2);
		assert.equal(run.findings[0].pass, 1);
	});

	test('review asks the user when no round is left', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		wc(p, ['state', 'start', 'full']);
		round(p, 1);
		const r = review(p, [finding()], 1);
		assert.equal(r.next, 'ask');
		assert.match(r.reason, /no round left/);
	});

	test('a workspace keeps the state in the first repo', () => {
		const p = createWorkspace({
			config: { version: 1, units: { a: { dir: 'a' }, b: { dir: 'b' } } },
			repos: { a: { 'x.ts': '' }, b: { 'y.ts': '' } },
		});
		patchRun(p, { phase: 'review' });
		assert.equal(runOf(p).phase, 'review');
	});

	test('session start reports a run in progress, and the branch of another run', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		wc(p, ['state', 'start', 'full']);
		patchRun(p, { phase: 'review', round: 1 });
		const r = runScript('session-start.mjs', [], { root: p.root });
		assert.match(r.stdout, /workflow run in progress: mode=full phase=review round=1/);
		patchRun(p, { branches: { '.': 'feature/old' } });
		assert.match(
			runScript('session-start.mjs', [], { root: p.root }).stdout,
			/in progress on another branch \(\.: feature\/old\)/
		);
		patchRun(p, { phase: 'done' });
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
		round(p);
		review(p, []);
		const entry = recordRun(p, '{"result":"PASS","caused":3,"estimate":5}');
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
		assert.equal(runOf(p).phase, 'done');

		assert.throws(() => recordRun(p, ''), /already recorded/);
		wc(p, ['state', 'clear']);
		recordRun(p, '');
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
		recordRun(inTree, '{"result":"PASS"}');
		recordRun(p, '{"result":"FAIL"}');
		const file = join(p.realRoot, '.git/workflow-core/metrics.jsonl');
		assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 2);
		git(p.root, ['worktree', 'remove', '--force', tree]);
		assert.equal(json(wc(p, ['metrics', '--json'])).entries.length, 2);
	});

	test('record takes only the fields that the script does not know', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.throws(() => recordRun(p, 'oops'), /needs JSON/);
		assert.throws(() => recordRun(p, '{"rounds":9}'), /takes only/);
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

	test('a plan with an unknown kind is reported', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.match(check(p, plan({ kind: 'chore' })).stdout, /Kind must be one of feature, bug/);
	});

	test('A1: a bug plan needs a Root cause part', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const text = plan({ kind: 'bug', cause: '' });
		const r = check(p, text);
		assert.equal(r.status, 1);
		assert.match(r.stdout, /needs a `## Root cause` part/);
	});

	test('A2: a cause needs evidence with a path and a line; a hypothesis needs none', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const bug = cause => check(p, plan({ kind: 'bug', cause }));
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
		'## Tests first\nSteps: S1\nCommand: `node --test --test-name-pattern {id}`\n- A1 Expect: boom';

	test('A2: a full feature plan with an automatic criterion needs a Tests first part', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.match(check(p, auto()).stdout, /needs a `## Tests first` part/);
		assert.equal(check(p, auto({ extra: FIRST })).status, 0);
		assert.equal(check(p, auto({ mode: 'quick' })).status, 0);
		assert.equal(check(p, plan()).status, 0);
		assert.doesNotMatch(check(p, plan({ kind: 'bug' })).stdout, /Tests first/);
	});

	test('A3: plan check reports a command with no {id} and a criterion with no line', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const r = check(p, auto({ extra: '## Tests first\nCommand: `node --test`' }));
		for (const re of [
			/Command:` line with `\{id\}`/,
			/needs `A1 Expect: <text>` or `A1 \(holds\)`/,
		]) {
			assert.match(r.stdout, re);
		}
		const holds = FIRST.replace('A1 Expect: boom', 'A1 (holds)');
		assert.equal(check(p, auto({ extra: holds })).status, 0);
	});

	test('state start does not start a run with a plan that misses parts', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const r = wc(p, ['state', 'start', '--plan', '-'], '## Steps\n- S1 edit `a.ts`\n');
		assert.equal(r.status, 1);
		assert.match(r.stdout, /Plan check: \d+ problem/);
		assert.deepEqual(json(wc(p, ['state', '--json'])), {});
	});
});

describe('coverage', () => {
	const criteria = list => plan().replace('- A1 it works (manual)', list);

	test('lists the criteria that no touched test names, and always exits 0', () => {
		const config = { ...APP, process: { testsFirst: 'off' } };
		const p = createProject({ config, files: { 'a.ts': '' } });
		const text = criteria('- A1 adds\n- **A2** rounds\n- A3 (manual) looks right\n- A10 big');
		assert.equal(wc(p, ['state', 'start', '--plan', '-'], text).status, 0);
		writeFile(p.root, 'a.ts', 'A2 in code is not a test\n');
		writeFile(p.root, 'test/a.test.ts', "test('A1: adds', () => {});\n");
		const out = renderCoverage(coverage(modelOf(p), text));
		assert.match(out, /COVERAGE: 1\/3 acceptance criteria have a test/);
		assert.match(out, /- A1: test\/a\.test\.ts/);
		assert.match(out, /- A2: no touched test names A2/);
		assert.match(out, /- A10: no touched test names A10/);
		assert.match(out, /Manual \(no test needed\): A3/);
		assert.match(out, /The reviewer checks/);
		assert.doesNotMatch(out, /NEXT:/);
		writeFile(p.root, 'a_test.go', '// A2 and A10\n');
		const quoted = criteria('- A1 a plan with only "(manual)" criteria asks\n- A2 `(manual)` too');
		const q = coverage(modelOf(p), quoted);
		assert.deepEqual(q.manual, [], 'a quoted "(manual)" makes a criterion manual');
		const ok = coverage(modelOf(p), text);
		assert.equal(ok.ok, true);
		assert.deepEqual(ok.missing, []);
		assert.deepEqual(ok.manual, ['A3']);
	});
});

describe('scope', () => {
	const scopeOf = (p, text = readPlan(stateDir(p))) => {
		const model = modelOf(p);
		return scope(model, touched(model, {}), text, { mode: runOf(p).mode });
	};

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

	test('lists touched files outside the plan and in its out of scope', () => {
		const p = createProject({
			config: APP,
			files: { 'src/a.ts': '', 'src/b.ts': '', 'lib/c.ts': '', 'src/config.ts': '' },
		});
		for (const f of ['src/a.ts', 'src/b.ts', 'lib/c.ts', 'src/config.ts'])
			writeFile(p.root, f, 'x\n');
		const r = scopeOf(
			p,
			'Change `src/a.ts` and the files in `lib/`.\n## Out of scope\n- `src/config.ts`'
		);
		assert.equal(r.ok, false);
		assert.deepEqual(r.extra, ['src/b.ts']);
		assert.deepEqual(r.forbidden, ['src/config.ts']);
		assert.deepEqual(r.planned.sort(), ['lib/c.ts', 'src/a.ts']);
	});

	test('a quick run past the limits changes to full mode', () => {
		const p = createProject({
			config: APP,
			files: { 'a.ts': '', 'b.ts': '', 'c.ts': '', 'd.ts': '' },
		});
		wc(p, ['state', 'start', 'quick', '--plan', '-'], plan({ mode: 'quick' }));
		writeFile(p.root, 'a.ts', 'x\n');
		assert.equal(scopeOf(p).quickExceeded, undefined);
		for (const f of ['b.ts', 'c.ts', 'd.ts']) writeFile(p.root, f, 'x\n');
		const r = scopeOf(p);
		assert.deepEqual(r.quickExceeded, { units: 1, files: 4, deps: 0 });
		assert.match(renderScope(r), /MODE: full \(quick limits exceeded: 1 unit\(s\), 4 file/);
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
		const r = scopeOf(p, text);
		assert.equal(r.ok, false);
		const { deps } = r;
		const names = list => list.map(d => `${d.change} ${d.name}`).sort();
		assert.deepEqual(names(deps.planned), [
			'added date-fns',
			'added github.com/c/d',
			'added pyyaml',
		]);
		assert.deepEqual(names(deps.extra), ['changed lodash', 'removed left']);
		assert.deepEqual(names(deps.forbidden), ['added vitest']);
		const out = renderScope(r);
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
		assert.equal(scopeOf(p).quickExceeded, undefined);
		writeFile(p.root, 'package.json', '{"dependencies":{"ms":"^2.0.0"}}');
		const r = scopeOf(p);
		assert.equal(r.ok, true);
		assert.match(renderScope(r), /MODE: full \(.*1 dependency change/);
	});

	test('accepts repo-relative plan paths in a workspace', () => {
		const p = createWorkspace({
			config: { version: 1, units: { api: { dir: 'api' } } },
			repos: { api: { 'src/x.ts': '' } },
		});
		writeFile(p.root, 'api/src/x.ts', 'y\n');
		const r = scopeOf(p, 'Edit `src/x.ts`.');
		assert.equal(r.ok, true);
		assert.match(renderScope(r), /Every touched file is in the plan/);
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

describe('diffstat', () => {
	const diffOf = p => {
		const model = modelOf(p);
		return diffstat(model, touched(model, {}));
	};

	test('counts added and deleted lines, untracked files included', () => {
		const p = createProject({ config: APP, files: { 'a.ts': 'one\ntwo\nthree\n' } });
		writeFile(p.root, 'a.ts', 'one\nTWO\nthree\nfour\n');
		writeFile(p.root, 'b.ts', 'x\ny\n');
		const out = diffOf(p);
		assert.deepEqual(
			out.files.sort((x, y) => x.file.localeCompare(y.file)),
			[
				{ file: 'a.ts', added: 2, deleted: 1 },
				{ file: 'b.ts', added: 2, deleted: 0 },
			]
		);
		assert.equal(out.added, 4);
		assert.match(renderDiffstat(out), /total: \+4 -1 in 2 file\(s\)/);
	});

	test('a file dirty before the task counts from the content at preflight', async () => {
		const p = createProject({ config: APP, files: { 'a.ts': 'one\ntwo\n' } });
		writeFile(p.root, 'a.ts', 'one\ntwo\nthree\n');
		writeFile(p.root, 'c.ts', 'x\n');
		await preflight(modelOf(p));
		writeFile(p.root, 'a.ts', 'one\nTWO\nthree\n');
		writeFile(p.root, 'c.ts', 'x\ny\n');
		const out = diffOf(p);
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

	test('takes a list of kinds with commas, and leaves out the tests', () => {
		const p = createProject({
			config: APP,
			files: { 'a.ts': '' },
			stubs: { '.': ['tsc', 'vitest'] },
		});
		writeFile(p.root, 'a.ts', 'x\n');
		const r = runScript('wc.mjs', ['check', '--kind', 'typecheck,lint,other', '--json'], {
			root: p.root,
			env: { STUB_LOG: p.log },
		});
		assert.equal(r.status, 0, r.stderr);
		assert.doesNotMatch(readLog(p.log), /vitest/);
		assert.ok(!json(r).units[0].checks.some(c => c.kind === 'test'));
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
	const STEPS = ['a.ts', 'b.ts', 'b.ts', 'b.ts', 'b.ts']
		.map((f, i) => `- S${i + 2} step. Files: \`${f}\``)
		.join('\n');
	const ITEMS = [
		'## Items',
		...['I1 — First', 'I2 — Second'].map(
			(title, i) => `### ${title}\nGoal: go on\nFiles: \`a.ts\`\nCriteria: A${i + 1}`
		),
	].join('\n');
	const withItems = text =>
		text.replace('- A1 it works (manual)', '- A1 it works (manual)\n- A2 it too (manual)');
	const startWith = (config, extra) => {
		const p = createProject({ config, files: { 'a.ts': '' } });
		const r = wc(p, ['state', 'start', '--plan', '-'], withItems(plan({ extra })));
		assert.equal(r.status, 0, r.stdout + r.stderr);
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
		const text = plan({ kind: 'bug' });
		wc(p, ['state', 'start', '--plan', '-'], text);
		advancePhase(stateDir(p), 'implement');
		round(p);
		review(p, [finding()]);
		wc(p, ['red']);
		addNote(stateDir(p), 'the user chose B');
		const events = json(wc(p, ['state', '--json'])).events;
		assert.deepEqual(
			events.map(e => e.type),
			['start', 'phase', 'round', 'review', 'red', 'note']
		);
		assert.equal(events[5].text, 'the user chose B');
		const lines = readFileSync(ledger(p), 'utf8')
			.split('\n')
			.filter(l => /^- \d{4}-\d\d-\d\dT[\d:.]+Z /.test(l));
		assert.deepEqual(
			lines.map(l => l.match(/Z (\w+):/)[1]),
			['start', 'phase', 'round', 'review', 'red', 'note']
		);
		assert.throws(() => addNote(stateDir(p), '  \n'), /needs text/);
	});

	test('A4: the ledger follows each write; clear removes it; metrics record keeps it', () => {
		const p = startWith(APP, STEPS);
		assert.match(readFileSync(ledger(p), 'utf8'), /- \[ \] S1/);
		wc(p, ['state', 'step', 'S1', 'done']);
		assert.match(readFileSync(ledger(p), 'utf8'), /- \[x\] S1/);
		recordRun(p, '{}');
		assert.equal(existsSync(ledger(p)), true);
		assert.match(readFileSync(ledger(p), 'utf8'), /phase: done/);
		wc(p, ['state', 'clear']);
		assert.equal(existsSync(ledger(p)), false);
	});

	test('A5: plan check refuses an item without Goal, with an unknown or a shared criterion', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		const extra =
			'## Items\n### I1 — First\nFiles: `a.ts`\nCriteria: A1, A7\n### I2 — Second\nGoal: g\nFiles: `a.ts`\nCriteria: A1';
		const r = wc(p, ['plan', 'check', '--plan', '-'], withItems(plan({ extra })));
		assert.equal(r.status, 1);
		for (const re of [
			/the item I1 needs a `Goal:` line/,
			/the item I1 names the unknown criterion A7/,
			/the criterion A1 belongs to two items/,
		]) {
			assert.match(r.stdout, re);
		}
	});

	test('A6: a plan with many steps and no Items part has no item problem', () => {
		const p = createProject({ config: APP, files: { 'a.ts': '' } });
		assert.equal(wc(p, ['plan', 'check', '--plan', '-'], plan()).status, 0);
		assert.equal(wc(p, ['plan', 'check', '--plan', '-'], plan({ extra: STEPS })).status, 0);
		const items = wc(p, ['plan', 'check', '--plan', '-'], withItems(plan({ extra: ITEMS })));
		assert.equal(items.status, 0, items.stdout);
		assert.match(items.stdout, /I2 — Second: A2/);
	});

	test('A7: starting an item resets the round, and metrics counts the rounds of all items', () => {
		const p = startWith({ ...APP, process: { maxRounds: 2 } }, `${STEPS}\n${ITEMS}`);
		const dir = stateDir(p);
		round(p, 2);
		round(p, 2);
		assert.equal(round(p, 2).ok, false);
		startItem(dir, modelOf(p), 'I2');
		const run = json(wc(p, ['state', '--json']));
		assert.equal(run.round, 0);
		assert.equal(run.item, 'I2');
		assert.equal(run.phase, 'implement');
		assert.equal(round(p, 2).ok, true);
		assert.equal(round(p, 2).ok, true);
		startItem(dir, modelOf(p), 'final');
		assert.equal(runOf(p).phase, 'review');
		round(p, 2);
		assert.equal(recordRun(p, '{}').rounds, 5);
	});

	test('A7: starting the current item again keeps the rounds', () => {
		const p = startWith({ ...APP, process: { maxRounds: 2 } }, `${STEPS}\n${ITEMS}`);
		startItem(stateDir(p), modelOf(p), 'I1');
		round(p, 2);
		startItem(stateDir(p), modelOf(p), 'I1');
		assert.equal(runOf(p).round, 1);
		assert.equal(json(wc(p, ['state', '--json'])).roundsTotal, 0);
	});

	test('A3: a multi-line note is one line in the ledger', () => {
		const p = startWith(APP, STEPS);
		addNote(stateDir(p), 'one\ntwo');
		assert.match(readFileSync(ledger(p), 'utf8'), /note: one; two\n/);
	});

	test('A8: starting an unknown item throws and keeps the run', () => {
		const p = startWith(APP, `${STEPS}\n${ITEMS}`);
		assert.throws(() => startItem(stateDir(p), modelOf(p), 'I9'), /I9 is not an item/);
		assert.equal(runOf(p).item, undefined);
		const none = startWith(APP, '');
		assert.throws(() => startItem(stateDir(none), modelOf(none), 'I1'));
		assert.doesNotThrow(() => startItem(stateDir(none), modelOf(none), 'final'));
	});

	test('A9: session start shows the steps, the next step, the item and the ledger', () => {
		const p = startWith(APP, `${STEPS}\n${ITEMS}`);
		wc(p, ['state', 'step', 'S1', 'done']);
		startItem(stateDir(p), modelOf(p), 'I1');
		const out = runScript('session-start.mjs', [], { root: p.root }).stdout;
		assert.match(out, /steps=1\/6 next=S2 item=I1 /);
		assert.ok(out.includes(ledger(p)));
		for (const id of ['S2', 'S3', 'S4', 'S5', 'S6']) wc(p, ['state', 'step', id, 'done']);
		const all = runScript('session-start.mjs', [], { root: p.root }).stdout;
		assert.match(all, /steps=6\/6 item=I1/);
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

describe('wc.mjs root cause', () => {
	const start = (config = APP, kind = 'feature') => {
		const p = createProject({ config, files: { 'a.ts': '' } });
		assert.equal(wc(p, ['state', 'start', '--plan', '-'], plan({ kind })).status, 0);
		return p;
	};

	test('A10: metrics keeps the cause', () => {
		const p = start(APP, 'bug');
		patchRun(p, { cause: { status: 'confirmed', evidence: 'a.ts:3' } });
		const entry = recordRun(p, '{}');
		assert.deepEqual(entry.cause, { status: 'confirmed', evidence: 'a.ts:3' });
	});
});
