import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { renderReport, summarize, testerResult } from '../scripts/lib/summary.mjs';
import { cleanup, createProject, git, runScript, stubOutput, writeFile } from './helpers.mjs';
import { begin, CLEAN, nx as nextOf, result as resultOf, text, toReview } from './next-helpers.mjs';

after(cleanup);

const TSC = { kind: 'typecheck', run: './node_modules/.bin/tsc --noEmit', parser: 'tsc' };
const env = p => ({ STUB_LOG: p.log, STUB_DIR: join(p.sandbox, 'out') });
const wc = (p, args, input) => runScript('wc.mjs', args, { root: p.root, input, env: env(p) });
const check = (p, ...args) => {
	const r = wc(p, ['check', ...args, '--json']);
	return { status: r.status, report: JSON.parse(r.stdout) };
};
const tagsOf = report => report.units.flatMap(u => u.checks).flatMap(c => c.tags ?? []);
const tagOf = (report, text) => tagsOf(report).find(t => t.line.includes(text));
const tscLines = (...lines) =>
	lines.map(([file, code]) => `${file}(1,1): error ${code}: m\n`).join('');
const touch = (p, path) => writeFile(p.root, path, `// changed\n`);
const savedFile = p => join(p.root, '.git', 'workflow-core', 'tester-summary.json');

const APP = { version: 1, app: { triggers: ['src/'], checks: [TSC] } };
const USER_FILES = {
	'src/user.ts': 'export const user = 1;\n',
	'src/card.ts': "import { user } from './user';\n",
	'src/legacy.ts': '',
};
const appProject = (files = USER_FILES, config = APP) =>
	createProject({ config, files, stubs: { '': ['tsc'] } });

function monorepo(webDependsOn) {
	const p = createProject({
		config: {
			version: 1,
			units: {
				lib: { dir: 'packages/lib', checks: [{ kind: 'test', run: 'true' }] },
				web: {
					dir: 'apps/web',
					...(webDependsOn && { dependsOn: ['lib'] }),
					checks: [TSC],
				},
			},
		},
		files: {
			'packages/lib/package.json': '{ "name": "@shop/lib" }\n',
			'packages/lib/src/index.ts': 'export const price = 1;\n',
			'apps/web/src/cart.tsx': "import { price } from '@shop/lib';\n",
			'apps/web/src/legacy.tsx': '',
			'apps/web/src/page.tsx': '',
		},
		stubs: { 'apps/web': ['tsc'] },
	});
	touch(p, 'packages/lib/src/index.ts');
	return p;
}

test('A1: an untouched file that imports a touched file is unsure', () => {
	const p = appProject();
	touch(p, 'src/user.ts');
	stubOutput(
		p,
		'tsc',
		tscLines(['src/card.ts', 'TS2339'], ['src/legacy.ts', 'TS2304'], ['src/legacy.ts', 'TS2305']),
		2
	);
	const { report } = check(p);
	const card = tagOf(report, 'src/card.ts');
	assert.equal(card?.reason, 'imports touched src/user.ts');
	assert.equal(card.tag, 'unsure');
	assert.equal(tagOf(report, 'src/legacy.ts').tag, 'pre-existing');
	const { caused, unsure, preExisting } = report.summary;
	assert.deepEqual({ caused, unsure, preExisting }, { caused: 0, unsure: 1, preExisting: 2 });
});

test('A2: a bare import of a touched workspace package is unsure', () => {
	const p = monorepo(false);
	touch(p, 'apps/web/src/page.tsx');
	stubOutput(p, 'tsc', tscLines(['src/cart.tsx', 'TS2339']), 2);
	const { report } = check(p);
	const line = tagOf(report, 'src/cart.tsx');
	assert.equal(line?.reason, 'imports touched unit lib');
	assert.equal(line.tag, 'unsure');
});

test('A3: lines of a dependent unit without a reference are never caused', () => {
	const p = monorepo(true);
	stubOutput(p, 'tsc', tscLines(['src/cart.tsx', 'TS2339'], ['src/legacy.tsx', 'TS2304']), 2);
	const { report } = check(p);
	const web = report.units.find(u => u.name === 'web').checks[0];
	assert.equal(web.caused.length, 2);
	const { caused, unsure, preExisting } = report.summary ?? {};
	assert.deepEqual(
		{ caused, unsure, preExisting },
		{ caused: 0, unsure: 1, preExisting: 1 },
		'dependent lines are never caused'
	);
});

test('A4: the tags cover all untouched lines, not only the first 200', () => {
	const files = { ...USER_FILES };
	const lines = [];
	for (let i = 0; i <= 200; i++) {
		const name = `src/f${String(i).padStart(3, '0')}.ts`;
		files[name] = i === 200 ? "import { user } from './user';\n" : '';
		lines.push([name, 'TS2339']);
	}
	const p = appProject(files);
	touch(p, 'src/user.ts');
	stubOutput(p, 'tsc', tscLines(...lines), 2);
	const { report } = check(p);
	const typecheck = report.units[0].checks[0];
	assert.equal(typecheck.tags?.length, 201, '201 tagged lines');
	assert.equal(typecheck.untouched.length, 200);
	assert.equal(report.summary.unsure, 1);
});

function flakyProject(touched) {
	const p = createProject({
		config: {
			version: 1,
			app: {
				triggers: ['src/', 'test/'],
				checks: [{ kind: 'test', run: 'sh flaky.sh' }],
			},
		},
		files: {
			'flaky.sh':
				'[ -f "$STUB_DIR/seen" ] && exit 0\ntouch "$STUB_DIR/seen"\ncat "$STUB_DIR/out.txt"\nexit 1\n',
			'test/cart.test.ts': "import { cartTotal } from '../src/cart';\n",
			'src/cart.ts': '',
		},
	});
	writeFile(p.sandbox, 'out/out.txt', 'FAIL  test/cart.test.ts > suite > case\nAssertionError\n');
	touch(p, touched);
	return p;
}

test('A5: an unsure failure that passes on retry is flaky; a caused one stays caused', () => {
	const flaky = check(flakyProject('src/cart.ts'), '--retry').report.summary;
	assert.equal(flaky.flaky.length, 1, 'flaky');
	assert.deepEqual([flaky.caused, flaky.unsure, flaky.preExisting], [0, 0, 0]);
	assert.equal(flaky.report.trimEnd().split('\n').at(-1), 'RESULT: PASS');

	const caused = check(flakyProject('test/cart.test.ts'), '--retry').report.summary;
	assert.equal(caused.caused, 1);
	assert.equal(caused.flaky.length, 0);
	assert.match(caused.report, /passed on retry/);
});

test('A6: the report has the table, the failure lines, the skipped tools and the RESULT line', () => {
	const config = {
		version: 1,
		app: {
			triggers: ['src/'],
			checks: [
				TSC,
				{ kind: 'lint', run: './node_modules/.bin/eslint -f json src', parser: 'eslint-json' },
			],
		},
	};
	const p = appProject(
		{ ...USER_FILES, 'src/a.ts': '', 'src/card.ts': "import { a } from './a';\n" },
		config
	);
	touch(p, 'src/a.ts');
	stubOutput(
		p,
		'tsc',
		tscLines(
			['src/a.ts', 'TS2322'],
			['src/card.ts', 'TS2339'],
			['src/legacy.ts', 'TS2304'],
			['src/legacy.ts', 'TS2305']
		),
		2
	);
	const { report } = check(p);
	const text = report.summary?.report ?? '';
	assert.equal(
		text.trimEnd().split('\n').at(-1),
		'RESULT: FAIL (1 caused, 1 unsure, 2 pre-existing)'
	);
	assert.match(text, /^\| unit \| check \| result \|/m);
	assert.match(text, /^\| app \| typecheck \|/m);
	assert.match(text, /^\| app \| lint \|/m);
	assert.match(text, /^- \[caused\] app — /m);
	assert.match(text, /^- \[unsure\] app — /m);
	assert.match(text, /^## Skipped$/m);
	assert.equal(renderReport(summarize(report), report), text);

	const clean = appProject();
	stubOutput(clean, 'tsc', '', 0);
	assert.equal(check(clean).report.summary.report.trimEnd().split('\n').at(-1), 'RESULT: PASS');
});

test('A7: --also adds the named units to the checked units', () => {
	const p = createProject({
		config: {
			version: 1,
			units: {
				api: { dir: 'packages/api', checks: [{ kind: 'test', run: 'true' }] },
				web: { dir: 'apps/web', checks: [{ kind: 'test', run: 'true' }] },
			},
		},
		files: { 'packages/api/src/a.ts': '', 'apps/web/src/w.ts': '' },
	});
	touch(p, 'packages/api/src/a.ts');
	const { report } = check(p, '--also', 'web');
	assert.deepEqual(report.units.map(u => u.name).sort(), ['api', 'web']);
	const named = check(p, 'api', '--also', 'web').report;
	assert.deepEqual(named.units.map(u => u.name).sort(), ['api', 'web'], 'also with a named unit');
	assert.equal(wc(p, ['check', '--also', 'nope', '--json']).status, 2);
});

test('A8: check saves no summary file, and testerResult gives the tester result of the report', () => {
	const p = appProject();
	touch(p, 'src/user.ts');
	stubOutput(p, 'tsc', tscLines(['src/card.ts', 'TS2339']), 2);
	const { report } = check(p);
	assert.ok(!existsSync(savedFile(p)), 'tester-summary.json');
	const tester = testerResult(report.summary);
	assert.deepEqual(
		{ kind: tester.kind, result: tester.result, caused: tester.caused, unsure: tester.unsure },
		{ kind: 'tester', result: 'FAIL', caused: 0, unsure: 1 }
	);
	assert.match(tester.failures[0].line, /^- \[unsure\] app — .*src\/card\.ts/);
	assert.equal(tester.failures[0].tag, 'unsure');
	assert.match(tester.table, /^\| unit \| check \| result \|/);
	assert.deepEqual(testerResult({ ...report.summary, failures: [], unsure: 0 }).failures, []);
});

test('A14: a repeated pre-existing line of a dependent unit counts each time', () => {
	const report = {
		missing: [],
		units: [
			{
				name: 'web',
				dependentOf: 'lib',
				checks: [
					{
						name: 'typecheck',
						status: 'fail',
						caused: ['a', 'b'],
						tags: [
							{ line: 'a', tag: 'unsure', reason: 'imports touched unit lib', count: 1 },
							{ line: 'b', tag: 'pre-existing', reason: 'no touched import', count: 3 },
						],
					},
				],
			},
		],
	};
	const { caused, unsure, preExisting } = summarize(report);
	assert.deepEqual({ caused, unsure, preExisting }, { caused: 0, unsure: 1, preExisting: 3 });
});

test('A15: the reviewer gets the pre-existing failures, and the report counts them', () => {
	const p = begin();
	nextOf(p);
	writeFile(p.root, 'test/docs.test.mjs', 'x\n');
	git(p.root, ['add', '-A']);
	git(p.root, ['commit', '-q', '-m', 'docs test']);
	stubOutput(p, 't', 'test at test/docs.test.mjs:1:1\n✖ docs (1ms)\n', 1);
	const review = toReview(p);
	assert.match(text(review), /- \[pre-existing\] app — test — test\/docs\.test\.mjs: ✖ docs/);
	for (const name of review.stdout.match(/^NAME: \S+/gm).map(n => n.slice(6))) {
		resultOf(p, name, CLEAN);
	}
	assert.match(
		nextOf(p).stdout,
		/Tests: PASS, 0 caused, 0 unsure, 1 pre-existing \(app test: 1\)\./
	);
});
