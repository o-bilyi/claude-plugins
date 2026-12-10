import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { APP, cleanup, createProject, json, runScript, wc } from './helpers.mjs';

after(cleanup);

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(PLUGIN, path), 'utf8');

const REMOVED = [
	['config'],
	['reviewers'],
	['diffstat'],
	['coverage'],
	['preflight'],
	['scope'],
	['model', 'planner'],
	['baseline', 'status'],
	['baseline', 'clear'],
	['state', 'get', 'phase'],
	['state', 'set', 'k=v'],
	['state', 'note', '-'],
	['metrics', 'record', '-'],
];

test('A1: each removed command exits 2 with the usage', () => {
	const p = createProject({ config: APP });
	for (const args of REMOVED) {
		const r = wc(p, args, '{}');
		assert.equal(r.status, 2, `${args.join(' ')} exits 2 with the usage`);
		assert.match(r.stderr, /usage: wc\.mjs/, `${args.join(' ')} exits 2 with the usage`);
	}
});

test('A2: USAGE names no removed command', () => {
	const p = createProject({ config: APP });
	const lines = wc(p, []).stderr.split('\n');
	const names = [
		'config',
		'reviewers',
		'diffstat',
		'coverage',
		'preflight',
		'scope',
		'model <agent>',
		'baseline status',
		'state get',
		'state set',
		'state note',
		'metrics record',
	];
	for (const name of names) {
		const re = new RegExp(`(^|[ |])${name.replace(/[<>]/g, '\\$&')}( |$|\\[)`);
		const line = lines.find(l => !l.startsWith('exit codes') && re.test(l));
		assert.equal(line, undefined, `USAGE names a removed command: ${name}`);
	}
});

test('A3: the kept commands still work', () => {
	const p = createProject({ config: APP });
	assert.equal(wc(p, ['get', 'process.maxRounds']).stdout.trim(), '3');
	for (const args of [
		['baseline', 'save', '--force'],
		['state'],
		['state', 'clear'],
		['state', 'progress'],
		['metrics'],
	]) {
		assert.equal(wc(p, args).status, 0, args.join(' '));
	}
	assert.equal(json(wc(p, ['metrics', '--json'])).entries.length, 0);
});

test('A4: the dead lib functions are not exported', async () => {
	const lib = name => import(`../scripts/lib/${name}.mjs`);
	for (const [file, names] of [
		['baseline', ['baselineStatus', 'clearBaseline']],
		['preflight', ['renderPreflight']],
		['runstate', ['setRun']],
	]) {
		const mod = await lib(file);
		for (const name of names) assert.equal(name in mod, false, `${name} is still exported`);
	}
});

test('A5: the version is 0.27.0', () => {
	assert.equal(
		JSON.parse(read('.claude-plugin/plugin.json')).version,
		'0.27.0',
		'plugin.json is 0.27.0'
	);
	assert.match(read('CHANGELOG.md'), /^## 0\.27\.0/m, 'CHANGELOG.md has 0.27.0');
});

test('A6: the docs name no removed command', () => {
	const names = ['config', 'reviewers', 'diffstat', 'coverage', 'preflight', 'scope', 'model'];
	const phrases = ['state get', 'state set', 'state note', 'baseline status', 'metrics record'];
	for (const file of ['docs/reference.md', 'docs/design.md', 'agents/planner.md']) {
		const text = read(file);
		const from = text.indexOf('| Command ');
		const rows = text
			.slice(from < 0 ? 0 : from)
			.split('\n')
			.filter(l => l.startsWith('| `'));
		const found = [
			...names.filter(n => rows.some(r => new RegExp(`^\\| \`${n}[ \`\\[]`).test(r))),
			...phrases.filter(n => rows.some(r => r.startsWith('| `') && r.includes(`\`${n}`))),
			...(text.includes('`wc.mjs scope`') ? ['wc.mjs scope'] : []),
			...(file.endsWith('planner.md')
				? ['reviewers', 'diffstat'].filter(
						n =>
							/only read:[^.]*\./.test(text) &&
							text.match(/only read:[^]*?\.\n/)?.[0].includes(`\`${n}\``)
					)
				: []),
		];
		for (const name of found) assert.fail(`${file} names a removed command: ${name}`);
	}
});
