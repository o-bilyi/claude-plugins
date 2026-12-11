import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as failures from '../scripts/lib/failures.mjs';
import { projectState } from '../scripts/lib/runstate.mjs';
import { cleanup, createProject, modelOf, patchRun, plan, runOf, wc } from './helpers.mjs';
import { begin, ITEM_PLAN } from './next-helpers.mjs';

after(cleanup);

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const itemsDir = p => join(projectState(modelOf(p)), 'items');
const ok = (cond, expect, shown = '') => assert.ok(cond, `Expect: ${expect}\n${shown}`);

test('A1: a plan for two units needs an Items part', () => {
	const config = {
		version: 1,
		units: {
			be: { dir: 'be', checks: [{ kind: 'test', run: 'true' }] },
			ui: { dir: 'ui', checks: [{ kind: 'test', run: 'true' }] },
		},
	};
	const p = createProject({ config, files: { 'be/a.ts': '', 'ui/b.ts': '' } });
	const file = join(p.sandbox, 'two-units.md');
	writeFileSync(
		file,
		plan({ tests: false, tasks: false, manual: true }).replace(
			'- S2 edit `a.ts`',
			'- S2 edit both. Files: `be/a.ts`, `ui/b.ts`'
		)
	);
	const r = wc(p, ['plan', 'check', file]);
	const shown = r.stdout + r.stderr;
	ok(r.status === 1, 'a plan for two units needs an Items part', shown);
	ok(
		shown.includes('a plan for two units needs an Items part'),
		'a plan for two units needs an Items part',
		shown
	);
});

test('A2: state start writes the item files', () => {
	const p = begin({ plan: ITEM_PLAN });
	const dir = itemsDir(p);
	const want = 'state start writes the item files';
	ok(existsSync(dir), want, 'no items folder');
	const files = readdirSync(dir);
	ok(
		['index.md', 'I1-add-parser.md', 'I2-use-parser.md'].every(f => files.includes(f)),
		want,
		files.join(', ')
	);
	for (const file of ['I1-add-parser.md', 'I2-use-parser.md']) {
		const text = readFileSync(join(dir, file), 'utf8');
		for (const part of ['Goal', 'Files', 'Uses', 'Criteria', 'Expect', 'Out of scope']) {
			ok(text.includes(part), want, `${file} has no ${part}\n${text}`);
		}
	}
});

test('A3: index.md marks I1 done and I2 open', () => {
	const p = begin({ plan: ITEM_PLAN });
	const items = runOf(p).items ?? [];
	patchRun(p, {
		items: items.map(item => ({ ...item, state: item.id === 'I1' ? 'done' : 'open' })),
	});
	const file = join(itemsDir(p), 'index.md');
	const want = 'index.md marks I1 done and I2 open';
	ok(existsSync(file), want, 'no index.md');
	const index = readFileSync(file, 'utf8');
	ok(index.includes('- [x] I1'), want, index);
	ok(index.includes('- [ ] I2'), want, index);
});

test('A14: lib/tasks.mjs must not exist', () => {
	const want = 'lib/tasks.mjs must not exist';
	ok(!existsSync(join(PLUGIN, 'scripts/lib/tasks.mjs')), want);
	ok(!('importsOf' in failures), `${want}, and failures.mjs must not export importsOf`);
});

test('A17: plan check reads the file argument', () => {
	const p = begin();
	const file = join(p.sandbox, 'bad.md');
	writeFileSync(file, 'nothing here\n');
	const r = wc(p, ['plan', 'check', file]);
	ok(r.status === 1, 'plan check reads the file argument', r.stdout + r.stderr);
});
