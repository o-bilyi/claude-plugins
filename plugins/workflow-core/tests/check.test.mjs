import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { preflight } from '../scripts/lib/preflight.mjs';
import {
	cleanup,
	createProject,
	createWorkspace,
	git,
	modelOf,
	readLog,
	runScript,
	stubOutput,
	writeFile,
} from './helpers.mjs';

after(cleanup);

const BIN = './node_modules/.bin';
const CONFIG = {
	version: 1,
	baseBranch: 'main',
	app: {
		triggers: ['src/'],
		checks: [
			{ kind: 'typecheck', run: `${BIN}/tsc --noEmit`, parser: 'tsc' },
			{
				kind: 'lint',
				run: `${BIN}/eslint -f json src`,
				changed: `${BIN}/eslint -f json {code}`,
				parser: 'eslint-json',
			},
			{
				kind: 'test',
				run: `${BIN}/vitest run`,
				related: `${BIN}/vitest related {files}`,
				fullWhen: ['src/shared/'],
			},
		],
	},
};
const FILES = {
	'src/a.ts': 'export const a = 1;\n',
	'src/b.ts': 'export const b = 1;\n',
	'src/shared/s.ts': 'export const s = 1;\n',
};
const OLD = "src/b.ts(3,1): error TS2304: Cannot find name 'old'.\n";
const NEW = "src/a.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.\n";
const OLD_LINE = "tsc: src/b.ts: TS2304: Cannot find name 'old'.";
const NEW_LINE = "tsc: src/a.ts: TS2322: Type 'string' is not assignable to type 'number'.";

function project(config = CONFIG) {
	const p = createProject({ config, files: FILES, stubs: { '': ['tsc', 'eslint', 'vitest'] } });
	stubOutput(p, 'eslint', '[]\n');
	return p;
}

const env = p => ({ STUB_LOG: p.log, STUB_DIR: join(p.sandbox, 'out') });
const wc = (p, args) => runScript('wc.mjs', args, { root: p.root, env: env(p) });

function check(p, args = []) {
	const r = wc(p, ['check', ...args, '--json']);
	const report = JSON.parse(r.stdout);
	const byName = Object.fromEntries(report.units.flatMap(u => u.checks).map(c => [c.name, c]));
	return { status: r.status, report, ...byName };
}

const calls = p =>
	readLog(p.log)
		.trim()
		.split('\n')
		.filter(Boolean)
		.map(line => line.replace(p.realRoot, '.'));

describe('baseline and caused errors', () => {
	test('outside a run only errors in touched files are caused, and changed is used', () => {
		const p = project();
		stubOutput(p, 'tsc', OLD + NEW, 2);
		writeFile(p.root, 'src/a.ts', 'export const a = 2;\n');
		const r = check(p);
		assert.equal(r.status, 1);
		assert.deepEqual(r.typecheck.caused, [NEW_LINE]);
		assert.equal(r.typecheck.preExisting, 1);
		assert.equal(r.lint.command, `${BIN}/eslint -f json src/a.ts`);

		stubOutput(p, 'tsc', OLD, 2);
		assert.equal(check(p).status, 0);
	});

	test('outside a run, errors in untouched files are returned as untouched lines', () => {
		const p = project();
		stubOutput(p, 'tsc', OLD + OLD.replace('(3,1)', '(8,1)') + NEW, 2);
		writeFile(p.root, 'src/a.ts', 'export const a = 2;\n');
		const r = check(p);
		assert.deepEqual(r.typecheck.caused, [NEW_LINE]);
		assert.deepEqual(r.typecheck.untouched, [OLD_LINE]);
		assert.equal(r.typecheck.untouchedTruncated, 0);
		assert.equal(r.typecheck.preExisting, 2);

		const many = Array.from(
			{ length: 205 },
			(_, i) => `src/b.ts(1,1): error TS2304: Cannot find name 'x${i}'.\n`
		);
		stubOutput(p, 'tsc', many.join(''), 2);
		const capped = check(p);
		assert.equal(capped.typecheck.status, 'pass');
		assert.equal(capped.typecheck.untouched.length, 200);
		assert.equal(capped.typecheck.untouchedTruncated, 5);
	});

	test('simple tsc gets incremental flags in the repo state dir', () => {
		const p = project();
		writeFile(p.root, 'src/a.ts', 'export const a = 2;\n');
		const state = join(p.realRoot, '.git/workflow-core');
		assert.equal(
			check(p).typecheck.command,
			`${BIN}/tsc --noEmit --incremental --tsBuildInfoFile ${state}/tsbuildinfo/app/typecheck`
		);
	});

	test('a file dirty at preflight is not touched until it is edited again', async () => {
		const p = project();
		writeFile(p.root, 'src/b.ts', 'export const b = 2;\n');
		await preflight(modelOf(p));
		assert.equal(wc(p, ['check']).stdout.trim(), 'No units to check.');
		writeFile(p.root, 'src/b.ts', 'export const b = 3;\n');
		assert.deepEqual(
			check(p).report.units.map(u => u.name),
			['app']
		);
	});

	test('unparseable output falls back to the exit code with a warning', () => {
		const p = project();
		writeFile(p.root, 'src/a.ts', 'export const a = 2;\n');
		stubOutput(p, 'tsc', 'Segmentation fault\n', 1);
		const r = check(p);
		assert.equal(r.typecheck.status, 'fail');
		assert.equal(r.typecheck.raw, 'Segmentation fault');
		assert.match(r.typecheck.warning, /app typecheck: unparseable output, judged by exit code/);

		stubOutput(p, 'tsc', '', 2);
		assert.equal(check(p).typecheck.status, 'fail');
	});
});

describe('test checks', () => {
	test('related for touched files, run when fullWhen matches, tail of the output kept', () => {
		const p = project();
		writeFile(p.root, 'src/a.ts', 'export const a = 2;\n');
		assert.equal(check(p).test.command, `${BIN}/vitest related src/a.ts`);

		writeFile(p.root, 'src/shared/s.ts', 'export const s = 2;\n');
		const lines = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`);
		stubOutput(p, 'vitest', `${lines.join('\n')}\n`, 1);
		const r = check(p);
		assert.equal(r.test.command, `${BIN}/vitest run`);
		assert.equal(r.test.status, 'fail');
		assert.equal(r.test.raw, lines.slice(20).join('\n'));
	});

	test('check labels related and full test runs', () => {
		const p = project();
		stubOutput(p, 'vitest', 'boom\n', 1);
		writeFile(p.root, 'src/a.ts', 'export const a = 2;\n');
		assert.match(wc(p, ['check']).stdout, /### app tests \(related\)\n.*\n```\nboom/);
		writeFile(p.root, 'src/shared/s.ts', 'export const s = 2;\n');
		assert.match(wc(p, ['check']).stdout, /### app tests\n.*\n```\nboom/);
	});
});

describe('failure tags', () => {
	const SPEC = 'FAIL  src/a.test.ts > suite > case';
	const failing = () => {
		const p = project();
		writeFile(p.root, 'src/a.ts', 'export const a = 2;\n');
		return p;
	};

	test('A12: the tags come from the full output, not the last 40 lines of raw', () => {
		const p = failing();
		writeFile(p.root, 'src/a.test.ts', "import { a } from './a';\n");
		const lines = [SPEC, ...Array.from({ length: 59 }, (_, i) => `line ${i + 2}`)];
		stubOutput(p, 'vitest', `${lines.join('\n')}\n`, 1);
		const r = check(p);
		assert.deepEqual(
			r.test.failures?.map(f => ({ spec: f.spec })),
			[{ spec: 'src/a.test.ts' }]
		);
		assert.ok(!r.test.raw.includes(SPEC));
	});

	test('A13: a failure with no parser is one unsure failure', () => {
		const config = {
			...CONFIG,
			app: { ...CONFIG.app, checks: [{ kind: 'other', run: `${BIN}/tsc` }, CONFIG.app.checks[0]] },
		};
		const p = project(config);
		writeFile(p.root, 'src/a.ts', 'export const a = 2;\n');
		stubOutput(p, 'tsc', 'Segmentation fault\n', 1);
		const r = check(p);
		const tags = c => c.failures?.map(({ spec, tag, reason }) => ({ spec, tag, reason }));
		const noParser = [{ spec: null, tag: 'unsure', reason: 'no parser' }];
		assert.deepEqual(tags(r.other), noParser);
		assert.deepEqual(tags(r.typecheck), noParser);
	});

	test('A14: a spec of a dependent unit is unsure, an environment failure stays pre-existing', () => {
		const tsc = { kind: 'typecheck', run: `${BIN}/tsc --noEmit`, parser: 'tsc' };
		const config = {
			version: 1,
			units: {
				lib: { dir: 'lib', checks: [tsc] },
				ui: { dir: 'ui', dependsOn: ['lib'], checks: [{ kind: 'test', run: `${BIN}/vitest run` }] },
			},
		};
		const p = createProject({
			config,
			files: { 'lib/src/a.ts': 'export const a = 1;\n', 'ui/src/b.test.ts': '' },
			stubs: { lib: ['tsc'], ui: ['vitest'] },
		});
		writeFile(p.root, 'lib/src/a.ts', 'export const a = 2;\n');
		stubOutput(p, 'vitest', 'FAIL  src/b.test.ts > s > c\nAssertionError\n', 1);
		const ui = () => JSON.parse(wc(p, ['check', '--json']).stdout).units.find(u => u.name === 'ui');
		const tags = () =>
			ui()
				.checks.find(c => c.kind === 'test')
				.failures?.map(({ spec, tag, reason }) => ({ spec, tag, reason }));
		assert.deepEqual(tags(), [{ spec: 'src/b.test.ts', tag: 'unsure', reason: 'dependent unit' }]);

		stubOutput(p, 'vitest', 'FAIL  src/b.test.ts > s > c\nError: DATABASE_URL is not set\n', 1);
		assert.deepEqual(tags(), [
			{
				spec: 'src/b.test.ts',
				tag: 'pre-existing',
				reason: 'environment: missing env var DATABASE_URL',
			},
		]);
	});

	test('A15: a passing check and a parser check with caused lines have no failures field', () => {
		const p = failing();
		stubOutput(p, 'tsc', NEW, 2);
		const r = check(p);
		assert.equal(r.test.status, 'pass');
		assert.equal(r.test.failures, undefined);
		assert.equal(r.typecheck.status, 'fail');
		assert.equal(r.typecheck.failures, undefined);
	});
});

describe('multi-repo workspace', () => {
	const config = {
		version: 1,
		units: {
			be: { dir: 'be', checks: [{ kind: 'typecheck', run: `${BIN}/tsc --noEmit`, parser: 'tsc' }] },
			ui: { dir: 'ui', checks: [{ kind: 'typecheck', run: `${BIN}/tsc --noEmit`, parser: 'tsc' }] },
		},
	};
	const workspace = () =>
		createWorkspace({
			config,
			repos: { be: { 'a.ts': '' }, ui: { 'b.ts': '' } },
			stubs: { be: ['tsc'], ui: ['tsc'] },
		});

	test('check runs only the touched repo; state lands in its git dir', () => {
		const w = workspace();
		writeFile(w.root, 'ui/b.ts', 'export const b = 1;\n');
		const r = runScript('wc.mjs', ['check'], { root: w.root, env: { STUB_LOG: w.log } });
		assert.equal(r.status, 0, r.stderr);
		assert.deepEqual(
			calls(w).map(line => line.split(' --incremental')[0]),
			['./ui tsc --noEmit']
		);
		assert.ok(existsSync(join(w.root, 'ui/.git/workflow-core/tsbuildinfo')));
		assert.ok(!existsSync(join(w.root, 'be/.git/workflow-core')));
	});

	test('session-start prints one line per repo', () => {
		const w = workspace();
		writeFile(w.root, 'ui/b.ts', 'export const b = 1;\n');
		const r = runScript('session-start.mjs', [], { root: w.root });
		assert.equal(r.stdout, 'be: branch=main changed=0\nui: branch=main changed=1\n');
	});
});

describe('dependent units', () => {
	const tsc = { kind: 'typecheck', run: `${BIN}/tsc --noEmit`, parser: 'tsc' };
	const lint = {
		kind: 'lint',
		run: `${BIN}/eslint -f json src`,
		changed: `${BIN}/eslint -f json {code}`,
		parser: 'eslint-json',
	};
	const config = {
		version: 1,
		units: {
			lib: { dir: 'lib', checks: [tsc] },
			ui: { dir: 'ui', dependsOn: ['lib'], checks: [tsc] },
			web: { dir: 'web', dependsOn: ['ui'], checks: [tsc, lint] },
			other: { dir: 'other', checks: [tsc] },
		},
	};
	const files = Object.fromEntries(
		['lib', 'ui', 'web', 'other'].map(dir => [`${dir}/src/a.ts`, 'export const a = 1;\n'])
	);
	const setup = (before = () => {}) => {
		const p = createProject({
			config,
			files,
			stubs: { lib: ['tsc'], ui: ['tsc'], web: ['tsc', 'eslint'], other: ['tsc'] },
		});
		stubOutput(p, 'eslint', '[]\n');
		before(p);
		writeFile(p.root, 'lib/src/a.ts', 'export const a = 2;\n');
		return p;
	};
	const ERR = "src/a.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.\n";

	test('a change in lib also checks its direct and indirect dependents with full commands', () => {
		const p = setup();
		const r = check(p);
		assert.equal(r.status, 0, JSON.stringify(r.report));
		assert.deepEqual(
			r.report.units.map(u => [u.name, u.dependentOf]),
			[
				['lib', undefined],
				['ui', 'lib'],
				['web', 'lib'],
			]
		);
		const web = r.report.units.find(u => u.name === 'web');
		const webLint = web.checks.find(c => c.kind === 'lint');
		assert.equal(webLint.mode, 'run');
		assert.equal(webLint.command, `${BIN}/eslint -f json src`);

		const md = wc(p, ['check']).stdout;
		assert.match(md, /^## ui \(depends on lib\)$/m);
		assert.match(md, /^## web \(depends on lib\)$/m);
		assert.doesNotMatch(md, /## other/);

		assert.deepEqual(
			check(p, ['other']).report.units.map(u => u.name),
			['other']
		);
	});

	test('outside a run every dependent error counts, with a warning', () => {
		const p = setup();
		stubOutput(p, 'tsc', ERR, 2);
		const r = check(p);
		assert.equal(r.status, 1);
		const ui = r.report.units.find(u => u.name === 'ui').checks[0];
		assert.equal(ui.status, 'fail');
		assert.equal(ui.caused.length, 1);
		assert.match(ui.warning, /no reference/);
		assert.ok(r.report.warnings.some(w => w.startsWith('ui typecheck: no reference')));
	});
});

describe('preflight', () => {
	const TICKETS = {
		...CONFIG,
		pr: { titleFormat: '{summary}: {ticket}', ticketPattern: 'PROJ-[0-9]+' },
	};

	test('reports the branch ticket, dirty files, and saves the dirty entries', async () => {
		const p = project(TICKETS);
		writeFile(p.root, 'src/b.ts', 'export const b = 2;\n');
		stubOutput(p, 'tsc', OLD, 2);
		const missing = await preflight(modelOf(p));
		assert.equal(missing.repos['.'].branch, 'main');
		assert.equal(missing.repos['.'].ticket, null);
		assert.equal(missing.repos['.'].ticketChecked, true);
		assert.deepEqual(missing.repos['.'].dirty, ['src/b.ts']);
		assert.ok(existsSync(join(p.root, '.git/workflow-core/baseline/dirty')));

		git(p.root, ['checkout', '-q', '-b', 'feature/proj-12-login']);
		const found = await preflight(modelOf(p));
		assert.equal(found.repos['.'].ticket, 'PROJ-12');
		assert.equal(found.repos['.'].branch, 'feature/proj-12-login');
	});

	test('an uncommitted lessons file is not a dirty file, and its baseline is kept', async () => {
		const p = project(TICKETS);
		writeFile(p.root, '.claude/workflow-lessons.md', '- [all] Keep the tests short (r1)\n');
		writeFile(p.root, 'src/b.ts', 'export const b = 2;\n');
		const result = await preflight(modelOf(p));
		assert.deepEqual(result.repos['.'].dirty, ['src/b.ts']);
		const baseline = readFileSync(join(p.root, '.git/workflow-core/baseline/dirty'), 'utf8');
		assert.match(baseline, /workflow-lessons\.md/);
	});

	test('branchTicket false skips the ticket line', async () => {
		const p = project({ ...TICKETS, process: { preflight: { branchTicket: false } } });
		assert.equal((await preflight(modelOf(p))).repos['.'].ticketChecked, false);
	});
});

describe('session-start', () => {
	test('silent without a config', () => {
		const p = createProject({ files: FILES });
		const r = runScript('session-start.mjs', [], { root: p.root });
		assert.equal(r.status, 0);
		assert.equal(r.stdout, '');
	});
});

describe('wc.mjs check output', () => {
	test('markdown shows icons, caused lines and pre-existing counts', () => {
		const p = project();
		stubOutput(p, 'tsc', OLD + NEW, 2);
		writeFile(p.root, 'src/a.ts', 'export const a = 2;\n');
		rmSync(join(p.sandbox, 'out/eslint.out'));
		const r = wc(p, ['check']);
		assert.equal(r.status, 1);
		assert.match(
			r.stdout,
			/## app\n- ❌ typecheck \(1 in untouched files\)\n- ✅ lint\n- ✅ tests \(related\)/
		);
		assert.match(r.stdout, /### app typecheck\n`[^`]+`\n```\ntsc: src\/a\.ts: TS2322/);
		assert.match(r.stdout, /untouched-file errors: 1 \(see --json\)/);
		assert.match(r.stdout, /Warnings:\n- app lint: unparseable output/);
	});
});
