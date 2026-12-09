import assert from 'node:assert/strict';
import { join, relative } from 'node:path';
import { after, test } from 'node:test';
import { cleanup, createProject, runScript, writeFile } from './helpers.mjs';

after(cleanup);

const APP = {
	version: 1,
	app: { checks: [{ kind: 'test', run: './node_modules/.bin/vitest run' }] },
};

const plan = ({ mode = 'quick', step = 'edit' } = {}) =>
	[
		'## Interview',
		'Why: the task needs it',
		'## Steps',
		`- S1 ${step} \`a.ts\``,
		'## Reuse map',
		'- none found',
		'## Acceptance criteria',
		'- A1 it works (manual)',
		'## Out of scope',
		'- nothing',
		'## Size estimate',
		'10 lines',
		'## Execution',
		`Mode: ${mode}`,
		'Kind: feature',
		'',
	].join('\n');

const project = () => createProject({ config: APP, files: { 'a.ts': '' } });
const wc = (p, args, input) => runScript('wc.mjs', args, { root: p.root, input });
const json = r => JSON.parse(r.stdout);

test('A4: plan draft uses the Mode of the plan, not the mode of a stale run', () => {
	const p = project();
	wc(p, ['state', 'start', 'full']);
	writeFile(p.sandbox, 'plan.md', plan({ mode: 'quick' }));
	const out = wc(p, ['plan', 'draft', join(p.sandbox, 'plan.md')]).stdout;
	assert.doesNotMatch(out, /Approach|Q:/);
});

test('A5: a relative draft path and an absolute start path count the same drafts', () => {
	const p = project();
	const file = join(p.sandbox, 'plan.md');
	writeFile(p.sandbox, 'plan.md', plan());
	// The relative path is relative to the project root, the cwd of the session.
	runScript('wc.mjs', ['plan', 'draft', relative(p.realRoot, file)], {
		root: p.root,
		cwd: p.realRoot,
	});
	wc(p, ['plan', 'draft', file]);
	assert.equal(json(wc(p, ['state', 'start', '--plan', file, '--json'])).planChanges, 1);
});

test('A5: two drafts that differ by one line give planDiff 2', () => {
	const p = project();
	const file = join(p.sandbox, 'plan.md');
	writeFile(p.sandbox, 'plan.md', plan({ step: 'edit' }));
	wc(p, ['plan', 'draft', file]);
	writeFile(p.sandbox, 'plan.md', plan({ step: 'change' }));
	wc(p, ['plan', 'draft', file]);
	assert.equal(json(wc(p, ['state', 'start', '--plan', file, '--json'])).planDiff, 2);
});
