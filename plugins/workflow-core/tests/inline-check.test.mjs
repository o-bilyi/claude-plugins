import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { normalizeConfig } from '../scripts/lib/config.mjs';
import { duplicates, unusedExports } from '../scripts/lib/duplicates.mjs';
import { buildModel } from '../scripts/lib/model.mjs';
import { touched } from '../scripts/lib/touched.mjs';
import {
	APP,
	cleanup,
	createProject,
	git,
	plan,
	results,
	RUNNER,
	stubOutput,
	wc,
	writeFile,
} from './helpers.mjs';
import {
	answer,
	cleanFor,
	decide,
	GREEN,
	impl,
	names,
	nx,
	result,
	text,
	toCode,
} from './next-helpers.mjs';

after(cleanup);

// The test check of these projects is a script: it counts its runs in out/count, prints out/t.out and
// exits with out/t.code. A spec b with the text `broken` in flag.txt fails, so a test can change the
// result of an untouched spec between two trees.
const CHECK_SH = `echo x >> "$STUB_DIR/count"
if grep -q broken flag.txt 2>/dev/null; then
  echo "test at tests/b.test.mjs:1:1"
  echo "✖ b fails (1ms)"
  exit 1
fi
[ -f "$STUB_DIR/t.out" ] && cat "$STUB_DIR/t.out"
exit "$(cat "$STUB_DIR/t.code" 2>/dev/null || echo 0)"
`;
const FILES = {
	'a.ts': '',
	'runner.sh': RUNNER,
	'check.sh': CHECK_SH,
	'flag.txt': 'ok\n',
	'tests/b.test.mjs': 'x\n',
};
const CONFIG = {
	version: 1,
	baseBranch: 'main',
	process: { testsFirst: 'off' },
	app: { checks: [{ kind: 'test', run: 'sh check.sh' }] },
};
const ONE = plan({ tests: false, tasks: false });
const BOOM = 'test at tests/a.test.mjs:1:1\n✖ boom (1ms)\n';

// Fails with a message that holds the Expect text and the output.
const must = (condition, expectText, out) =>
	assert.ok(condition, `Expect: ${expectText}\n${typeof out === 'string' ? out : text(out)}`);

function open({ planText = ONE, config = CONFIG, files = {} } = {}) {
	const p = createProject({ config, files: { ...FILES, ...files } });
	const r = wc(p, ['state', 'start', '--plan', '-'], planText);
	assert.equal(r.status, 0, text(r));
	wc(p, ['next'], '');
	stubOutput(p, 't', '', 0);
	return p;
}

const runFile = p => join(p.root, '.git', 'workflow-core', 'run.json');
const readRun = p => JSON.parse(readFileSync(runFile(p), 'utf8'));
const checkRuns = p => {
	const file = join(p.sandbox, 'out', 'count');
	return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).length : 0;
};

// The implementer of a one-task plan gives its result after it changed `files`. Returns the next action.
function implement(p, files = { 'a.ts': 'export const x = 1;\n' }) {
	const [name] = names(nx(p));
	for (const [path, body] of Object.entries(files)) writeFile(p.root, path, body);
	result(p, name, impl());
	return nx(p);
}

const TOTAL = `	const n = items.length;
	let sum = 0;
	for (const item of items) sum += item.price;
	sum = Math.round(sum * 100) / 100;
	return n ? sum : 0;
`;
const total = name => `export function ${name}(items) {\n${TOTAL}}\n`;
const SHORT = TOTAL.split('\n').slice(1).join('\n');
const short = name => `export function ${name}(items) {\n${SHORT}}\n`;

// `committed` files are in HEAD; `changed` files are the change. Returns the facts of the change.
function facts({ committed, changed }, fn) {
	const p = createProject({ config: APP, files: committed });
	for (const [path, body] of Object.entries(changed)) writeFile(p.root, path, body);
	const model = buildModel(p.root, normalizeConfig(APP));
	return fn(model, touched(model));
}

test('A1: a passing test check goes to the reviewer with no tester agent', () => {
	const p = open();
	const out = implement(p);
	must(!text(out).includes('workflow-core:tester'), 'no tester agent', out);
	must(
		text(out).includes('AGENT: workflow-core:reviewer'),
		'no tester agent: the reviewer starts',
		out
	);
	must(
		readRun(p).results.tester?.result === 'PASS',
		'no tester agent: the script records PASS',
		out
	);
});

test('A2: a failing touched spec goes to the implementer inline with the caused line', () => {
	const p = open();
	stubOutput(p, 't', BOOM, 1);
	const out = implement(p, { 'a.ts': 'export const x = 1;\n', 'tests/a.test.mjs': 'x\n' });
	must(
		text(out).includes('ACTION: agent') &&
			text(out).includes('round 1 of') &&
			text(out).includes('[caused]'),
		'inline failure goes to the implementer',
		out
	);
	assert.equal(readRun(p).results.tester.caused, 1);
});

test('A3: a tests-first run runs no check at the tests stage; the checks run after the code', () => {
	const p = createProject({
		config: { ...CONFIG, process: { testsFirst: 'always' } },
		files: FILES,
	});
	assert.equal(wc(p, ['state', 'start', '--plan', '-'], plan()).status, 0);
	wc(p, ['next'], '');
	stubOutput(p, 't', BOOM, 1);
	toCode(p);
	must(readRun(p).results.tester === undefined, 'no check at the tests stage', '');
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	results(p, GREEN);
	result(p, 'implementer', impl());
	const out = nx(p);
	must(
		text(out).includes('ACTION: agent') && text(out).includes('[caused]'),
		'the checks run after the code',
		out
	);
});

test('A4: also check adds the unit web to the table of the tester result', () => {
	const config = {
		version: 1,
		process: { testsFirst: 'off' },
		units: {
			app: { dir: 'app', checks: [{ kind: 'test', run: 'sh ../check.sh' }] },
			web: { dir: 'web', checks: [{ kind: 'test', run: 'sh ../check.sh' }] },
		},
	};
	const p = open({
		planText: plan({ tests: false, tasks: false, extra: 'Also check: web' }),
		config,
		files: { 'app/a.ts': '', 'web/w.ts': '' },
	});
	implement(p, { 'app/a.ts': 'export const x = 1;\n' });
	const table = readRun(p).results.tester?.table ?? '';
	must(table.includes('| web |'), 'also check adds web', table);
});

test('A5: result tester exits 1: the script records the tester result', () => {
	const p = open();
	nx(p);
	const r = wc(p, ['result', 'tester', '-'], '| unit | check | result |\n\nRESULT: PASS\n');
	assert.equal(r.status, 1, text(r));
	must(
		text(r).includes('the script records the tester result'),
		'the script records the tester result',
		r
	);
});

test('A6: check --report prints the report with the RESULT line and saves no summary', () => {
	const p = open();
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	const r = wc(p, ['check', '--report'], '');
	const last = r.stdout.trim().split('\n').at(-1);
	must(/^RESULT: /.test(last), 'check --report prints the report', r);
	must(
		!existsSync(join(p.root, '.git', 'workflow-core', 'tester-summary.json')),
		'check --report prints the report: no summary file',
		r
	);
});

test('A7: an untouched spec that passes at the preflight snapshot is unsure and fails the run', () => {
	const p = open();
	const out = implement(p, { 'a.ts': 'export const x = 1;\n', 'flag.txt': 'broken\n' });
	must(
		text(out).includes('[unsure]') && text(out).includes('passes at the reference'),
		'passes at the reference',
		out
	);
	must(
		readRun(p).results.tester?.result === 'FAIL',
		'passes at the reference: the run does not end PASS',
		out
	);
});

test('A8: an untouched spec that fails at the preflight snapshot is pre-existing', () => {
	const p = open({ files: { 'flag.txt': 'broken\n' } });
	implement(p);
	const lines = (readRun(p).results.tester?.failures ?? []).map(f => `${f.tag} ${f.line}`);
	must(
		lines.some(l => l.startsWith('pre-existing') && l.includes('fails at the reference')),
		'fails at the reference',
		lines.join('\n')
	);
});

test('A9: outside a run, check --since-base compares with the merge base', () => {
	const p = createProject({ config: CONFIG, files: FILES });
	git(p.root, ['checkout', '-q', '-b', 'feat']);
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	writeFile(p.root, 'flag.txt', 'broken\n');
	git(p.root, ['add', '-A']);
	git(p.root, ['commit', '-q', '-m', 'change']);
	stubOutput(p, 't', '', 0);
	const r = wc(p, ['check', '--since-base', '--report'], '');
	must(
		text(r).includes('[unsure]') && text(r).includes('passes at the reference'),
		'merge base reference',
		r
	);
});

// A project on branch feat whose change breaks the untouched spec b, with a run.json of `phase`.
function brokenFeat(phase, reference) {
	const p = createProject({ config: CONFIG, files: FILES });
	git(p.root, ['checkout', '-q', '-b', 'feat']);
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	writeFile(p.root, 'flag.txt', 'broken\n');
	git(p.root, ['add', '-A']);
	git(p.root, ['commit', '-q', '-m', 'change']);
	stubOutput(p, 't', '', 0);
	mkdirSync(dirname(runFile(p)), { recursive: true });
	writeFileSync(runFile(p), JSON.stringify({ phase, reference: { '.': reference } }));
	return p;
}

test('R1: check after a done run uses the merge base, not the old run snapshot', () => {
	const p = brokenFeat('done', 'f'.repeat(40));
	const r = wc(p, ['check', '--since-base', '--report'], '');
	assert.match(text(r), /\[unsure\].*passes at the reference/s);
});

test('R2: a reference that cannot be copied makes the failure unsure, and check does not crash', () => {
	const p = brokenFeat('task', 'f'.repeat(40));
	const r = wc(p, ['check', '--since-base', '--report'], '');
	assert.match(text(r), /\[unsure\].*reference unavailable/s);
	assert.doesNotMatch(text(r), /\[pre-existing\]/);
});

test('R3: two changed files that add the same body give one duplicate', () => {
	const found = facts(
		{
			committed: { 'src/main.js': 'x\n' },
			changed: { 'src/a.js': total('one'), 'src/b.js': total('two') },
		},
		duplicates
	);
	assert.equal(found.length, 1, JSON.stringify(found));
});

test('A10: a duplicate of a body of 5 lines is found; short, old, test and fixture bodies are not', () => {
	const found = facts(
		{ committed: { 'src/old.js': total('total') }, changed: { 'src/new.js': total('sumOf') } },
		duplicates
	);
	const json = JSON.stringify(found);
	must(
		json.includes('src/new.js') && json.includes('src/old.js') && json.includes('sumOf'),
		'duplicate body found',
		json
	);
	const none = (committed, changed) => facts({ committed, changed }, duplicates);
	assert.deepEqual(none({ 'src/old.js': short('total') }, { 'src/new.js': short('sumOf') }), []);
	assert.deepEqual(
		none(
			{ 'src/a.js': total('total'), 'src/b.js': total('sumOf') },
			{ 'src/a.js': `${total('total')}// edit\n` }
		),
		[]
	);
	assert.deepEqual(
		none({ 'tests/old.test.js': total('total') }, { 'src/new.js': total('sumOf') }),
		[]
	);
	assert.deepEqual(
		none({ 'fixtures/old.js': total('total') }, { 'src/new.js': total('sumOf') }),
		[]
	);
});

test('A11: an added export that no other file names is unused; a test that names it makes it used', () => {
	const unused = facts(
		{
			committed: {
				'tests/lib.test.js': "import { used } from '../src/lib.js';\n",
				'src/main.js': 'x\n',
			},
			changed: {
				'src/lib.js': 'export function lonely() {}\nexport function used() {}\n',
			},
		},
		unusedExports
	);
	const json = JSON.stringify(unused);
	must(json.includes('lonely'), 'unused export found', json);
	assert.ok(!json.includes('"used"') && !json.includes('used()'), json);
});

const DUP_FILES = { 'src/old.js': total('total') };

test('A12: a clean review of a change that adds a duplicate body gets a fix round with script D1', () => {
	const p = open({ files: DUP_FILES });
	const out = implement(p, { 'a.ts': 'export const x = 1;\n', 'src/new.js': total('sumOf') });
	const fix = answer(p, out, cleanFor);
	must(text(fix).includes('script D1') && text(fix).includes('[reuse]'), 'script D1', fix);
});

test('A13: the reviewer prompt lists an unused export under the facts', () => {
	const p = open({ files: { 'src/main.js': 'x\n' } });
	const out = implement(p, {
		'a.ts': 'export const x = 1;\n',
		'src/lib.js': 'export function lonely() {}\n',
	});
	must(text(out).includes('lonely'), 'unused exports facts', out);
});

test('A14: a config that names the removed simplifier starts no simplifier, and doctor warns', () => {
	const config = { ...CONFIG, reviewers: [{ agent: 'workflow-core:simplifier', paths: ['a.ts'] }] };
	const p = open({ config });
	const doctor = wc(p, ['doctor'], '');
	must(
		text(doctor).includes('workflow-core:simplifier is removed'),
		'simplifier is removed',
		doctor
	);
	const out = implement(p);
	must(
		text(out).includes('workflow-core:reviewer') && !text(out).includes('workflow-core:simplifier'),
		'simplifier is removed: no simplifier agent starts',
		out
	);
});

test('A16: the tester and simplifier agents and the tester prompt do not exist, and no file names the tester', () => {
	const plugin = join(import.meta.dirname, '..');
	const gone = ['agents/tester.md', 'agents/simplifier.md', 'templates/prompts/tester.md'];
	const present = gone.filter(f => existsSync(join(plugin, f)));
	must(present.length === 0, 'tester agent removed', `still there: ${present.join(', ')}`);
	const files = ['agents/implementer.md', 'agents/reviewer.md', 'agents/planner.md'];
	for (const skill of ['verify', 'feature-workflow', 'quick'])
		files.push(`skills/${skill}/SKILL.md`);
	const naming = files.filter(f =>
		readFileSync(join(plugin, f), 'utf8').includes('workflow-core:tester')
	);
	must(naming.length === 0, 'tester agent removed', `these name it: ${naming.join(', ')}`);
});

test('A17: a check that started and did not end asks the user; decide continue runs it again', () => {
	const p = open();
	const [name] = names(nx(p));
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	result(p, name, impl());
	const run = readRun(p);
	writeFileSync(runFile(p), JSON.stringify({ ...run, checkStartedAt: new Date().toISOString() }));
	const before = checkRuns(p);
	const out = nx(p);
	must(
		text(out).includes('ACTION: ask') &&
			text(out).includes('the checks did not end') &&
			checkRuns(p) === before,
		'the checks did not end',
		out
	);
	const again = decide(p, 'continue', 'run the checks again');
	assert.equal(again.status, 0, text(again));
	assert.ok(checkRuns(p) > before, text(again));
});
