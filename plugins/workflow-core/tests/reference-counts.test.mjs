import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { normalizeConfig } from '../scripts/lib/config.mjs';
import { preflight } from '../scripts/lib/preflight.mjs';
import { cleanup, createProject, git, modelOf, readLog, runScript, writeFile } from './helpers.mjs';

after(cleanup);

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(PLUGIN, path), 'utf8');

// The check prints errors.txt and fails when it is not empty, and logs the dir that it runs in.
const CHECK_SH = `pwd -P >> "$STUB_LOG"
cat errors.txt
[ ! -s errors.txt ]
`;
const TSC = { kind: 'typecheck', run: 'sh check.sh', parser: 'tsc' };
const CONFIG = { version: 1, app: { triggers: ['src/'], checks: [TSC] } };
const OLD = "src/b.ts(3,1): error TS2304: Cannot find name 'old'.\n";
const NEW = "src/a.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.\n";
const OLD_LINE = "tsc: src/b.ts: TS2304: Cannot find name 'old'.";
const NEW_LINE = "tsc: src/a.ts: TS2322: Type 'string' is not assignable to type 'number'.";
const NOT_A_COMMIT = 'f'.repeat(40);

const sameOld = n =>
	Array.from(
		{ length: n },
		(_, i) => `src/b.ts(${i + 1},1): ${OLD.split(': ').slice(1).join(': ')}`
	).join('');

const env = p => ({ STUB_LOG: p.log });
const wc = (p, args) => runScript('wc.mjs', args, { root: p.root, env: env(p) });
const runFile = p => join(p.root, '.git', 'workflow-core', 'run.json');

// A project whose committed errors.txt is `committed`, in an open run with reference HEAD.
function openRun(committed, { reference, config = CONFIG, files = {} } = {}) {
	const p = createProject({
		config,
		files: {
			'check.sh': CHECK_SH,
			'errors.txt': committed,
			'src/a.ts': 'export const a = 1;\n',
			'src/b.ts': 'export const b = 1;\n',
			...files,
		},
	});
	setReference(p, reference ?? git(p.root, ['rev-parse', 'HEAD']).trim());
	return p;
}

function setReference(p, reference) {
	mkdirSync(dirname(runFile(p)), { recursive: true });
	writeFileSync(runFile(p), JSON.stringify({ phase: 'task', reference: { '.': reference } }));
}

function check(p, args = []) {
	const r = wc(p, ['check', ...args, '--json']);
	const report = JSON.parse(r.stdout);
	const byName = Object.fromEntries(report.units.flatMap(u => u.checks).map(c => [c.name, c]));
	return { status: r.status, report, ...byName };
}

const touchA = p => writeFile(p.root, 'src/a.ts', 'export const a = 2;\n');
const runs = (p, copy) =>
	readLog(p.log)
		.split('\n')
		.filter(line => line && line.includes('wc-copy-') === copy).length;

test('A1: a caused error is the one that is not in the counts at the reference', () => {
	const p = openRun(NEW);
	touchA(p);
	writeFile(p.root, 'errors.txt', NEW + OLD);
	const r = check(p);
	assert.equal(r.status, 1, 'caused by the reference counts');
	assert.deepEqual(r.typecheck.caused, [OLD_LINE], 'caused by the reference counts');
	assert.equal(r.typecheck.preExisting, 1, 'caused by the reference counts');
	assert.equal(r.typecheck.mode, 'run', 'caused by the reference counts');
	assert.equal(r.typecheck.untouched, undefined, 'caused by the reference counts');
	assert.ok(!r.typecheck.caused.includes(NEW_LINE), 'caused by the reference counts');
});

test('A2: the reference run is lazy, and it runs once for each reference commit', () => {
	const p = openRun('');
	touchA(p);
	assert.equal(check(p).typecheck.status, 'pass', 'one run at the reference');
	assert.equal(runs(p, true), 0, 'one run at the reference');

	writeFile(p.root, 'errors.txt', OLD);
	check(p);
	check(p);
	assert.equal(runs(p, true), 1, 'one run at the reference');

	git(p.root, ['add', '-A']);
	git(p.root, ['commit', '-q', '-m', 'next']);
	setReference(p, git(p.root, ['rev-parse', 'HEAD']).trim());
	writeFile(p.root, 'errors.txt', OLD + OLD);
	writeFile(p.root, 'src/a.ts', 'export const a = 3;\n');
	check(p);
	assert.equal(runs(p, true), 2, 'one run at the reference');
});

test('A3: the counts at the reference are a multiset', () => {
	const p = openRun(sameOld(2));
	touchA(p);
	writeFile(p.root, 'errors.txt', sameOld(3));
	const more = check(p);
	assert.equal(more.status, 1, 'counts at the reference are a multiset');
	assert.deepEqual(more.typecheck.caused, [OLD_LINE], 'counts at the reference are a multiset');
	assert.equal(more.typecheck.preExisting, 2, 'counts at the reference are a multiset');

	writeFile(p.root, 'errors.txt', sameOld(5));
	assert.deepEqual(
		check(p).typecheck.caused,
		[`${OLD_LINE} (+3)`],
		'counts at the reference are a multiset'
	);

	writeFile(p.root, 'errors.txt', sameOld(1));
	const fewer = check(p);
	assert.equal(fewer.status, 0, 'counts at the reference are a multiset');
	assert.equal(fewer.typecheck.preExisting, 1, 'counts at the reference are a multiset');
});

test('A4: an error of a dependent unit that is at the reference is pre-existing', () => {
	const unit = dir => ({ dir, checks: [TSC] });
	const p = openRun('', {
		config: { version: 1, units: { lib: unit('lib'), ui: { ...unit('ui'), dependsOn: ['lib'] } } },
		files: {
			'lib/check.sh': CHECK_SH,
			'lib/errors.txt': '',
			'lib/src/a.ts': 'export const a = 1;\n',
			'ui/check.sh': CHECK_SH,
			'ui/errors.txt': NEW,
		},
	});
	writeFile(p.root, 'lib/src/a.ts', 'export const a = 2;\n');
	const r = check(p);
	const ui = r.report.units.find(u => u.name === 'ui').checks[0];
	assert.equal(ui.status, 'pass', 'dependent error at the reference is pre-existing');
	assert.equal(ui.preExisting, 1, 'dependent error at the reference is pre-existing');
	assert.equal(ui.warning, undefined, 'dependent error at the reference is pre-existing');
});

test('A5: a reference that is not a commit falls back to the touched-file rule with a warning', () => {
	const p = openRun('', { reference: NOT_A_COMMIT });
	touchA(p);
	writeFile(p.root, 'errors.txt', OLD);
	const r = wc(p, ['check', '--json']);
	assert.equal(r.status, 0, `reference unavailable: ${r.stderr}`);
	const typecheck = JSON.parse(r.stdout).units[0].checks[0];
	assert.equal(typecheck.status, 'pass', 'reference unavailable');
	assert.match(typecheck.warning, /reference unavailable/, 'reference unavailable');
});

test('A6: a run reference does not prime the Stop cache', () => {
	const p = openRun('');
	touchA(p);
	assert.equal(check(p).typecheck.status, 'pass', 'a run reference does not prime the Stop cache');
	const before = runs(p, false);
	assert.equal(
		wc(p, ['check', 'app', '--stop']).status,
		0,
		'a run reference does not prime the Stop cache'
	);
	assert.ok(runs(p, false) > before, 'a run reference does not prime the Stop cache');
});

test('A7: preflight runs no check and writes the dirty entries', async () => {
	const p = openRun('');
	writeFile(p.root, 'src/b.ts', 'export const b = 2;\n');
	process.env.STUB_LOG = p.log;
	const result = await preflight(modelOf(p));
	assert.equal(readLog(p.log), '', 'preflight runs no check');
	assert.equal('baseline' in result, false, 'preflight runs no check');
	const file = join(p.root, '.git/workflow-core/baseline/dirty');
	assert.ok(existsSync(file), 'preflight runs no check');
	assert.match(readFileSync(file, 'utf8'), /src\/b\.ts/, 'preflight runs no check');
});

test('A8: baseline save is removed', () => {
	const p = openRun('');
	const r = wc(p, ['baseline', 'save']);
	assert.equal(r.status, 2, 'baseline save is removed');
	assert.match(r.stderr, /usage: wc\.mjs/, 'baseline save is removed');
	assert.doesNotMatch(wc(p, []).stderr, /baseline/, 'baseline save is removed');
	assert.equal(
		existsSync(join(PLUGIN, 'scripts/lib/baseline.mjs')),
		false,
		'baseline save is removed'
	);
});

test('A9: session-start prints no baseline', () => {
	const p = createProject({ config: CONFIG, files: { 'src/a.ts': 'export const a = 1;\n' } });
	touchA(p);
	const r = runScript('session-start.mjs', [], { root: p.root });
	assert.equal(r.stdout, '.: branch=main changed=1\n', 'session-start prints no baseline');
});

test('A10: config has no baseline key', () => {
	assert.deepEqual(
		normalizeConfig({ version: 1 }).process,
		{
			maxRounds: 3,
			preflight: { branchTicket: true },
			testsFirst: 'full',
		},
		'config has no baseline key'
	);
});

test('A11: the docs name no baseline store', () => {
	const phrases = ['baseline save', 'meta.json', '.errors', 'preflight.baseline', 'baseline='];
	for (const file of [
		'docs/reference.md',
		'docs/design.md',
		'skills/quick/SKILL.md',
		'README.md',
	]) {
		const text = read(file);
		for (const phrase of phrases)
			assert.ok(!text.includes(phrase), `the docs name no baseline store: ${file} has ${phrase}`);
	}
});

test('A12: the version is 0.28.0', () => {
	assert.equal(
		JSON.parse(read('.claude-plugin/plugin.json')).version,
		'0.28.0',
		'the version is 0.28.0'
	);
	assert.match(read('CHANGELOG.md'), /^## 0\.28\.0/m, 'the version is 0.28.0');
});

test('a broken reference cache file runs the reference again and does not crash', () => {
	const p = openRun('');
	touchA(p);
	writeFile(p.root, 'errors.txt', OLD);
	const first = check(p).typecheck;
	assert.equal(runs(p, true), 1, 'the first check runs at the reference');
	const cache = join(p.root, '.git', 'workflow-core', 'reference', 'app', 'typecheck.json');
	assert.ok(existsSync(cache), 'the cache file exists');
	writeFileSync(cache, '{ broken');
	const again = check(p).typecheck;
	assert.deepEqual(
		[again.status, again.caused],
		[first.status, first.caused],
		'a broken cache does not crash the check'
	);
	assert.equal(runs(p, true), 2, 'a broken cache runs the reference again');
});
