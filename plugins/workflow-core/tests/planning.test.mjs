import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanup, createProject, runScript, writeFile } from './helpers.mjs';

after(cleanup);

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(PLUGIN, path), 'utf8');

const APP = {
	version: 1,
	app: { checks: [{ kind: 'test', run: './node_modules/.bin/vitest run' }] },
};
const INTERVIEW = [
	'## Interview',
	'Why: the task needs it',
	'Approach: the smallest change',
	'- Q: Which files? — A: a.ts',
].join('\n');

const plan = ({
	mode = 'full',
	interview = INTERVIEW,
	steps = '- S1 edit `a.ts`',
	reuse = '- none found',
} = {}) =>
	[
		interview,
		'## Steps',
		steps,
		'## Reuse map',
		reuse,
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

const project = (files = {}) => createProject({ config: APP, files: { 'a.ts': '', ...files } });
const wc = (p, args, input) => runScript('wc.mjs', args, { root: p.root, input });
const check = (p, text) => wc(p, ['plan', 'check', '--plan', '-'], text).stdout;
const json = r => JSON.parse(r.stdout);
const draftsDir = p => join(p.realRoot, '.git/workflow-core/drafts');
const draftCount = p => (existsSync(draftsDir(p)) ? readdirSync(draftsDir(p)).length : 0);

test('A1: a full plan with no Interview part gets the no Interview part problem', () => {
	const out = check(project(), plan({ interview: '' }));
	assert.match(out, /no Interview part/);
});

test('A2: a full plan gets one problem for each missing Interview line', () => {
	const p = project();
	const lines = ['Why: the task needs it', 'Approach: the smallest change'];
	const q = '- Q: Which files? — A: a.ts';
	const body = (...l) => plan({ interview: ['## Interview', ...l].join('\n') });
	assert.match(check(p, body('Why:', lines[1], q)), /Why/);
	assert.match(check(p, body(lines[0], q)), /Approach/);
	assert.match(check(p, body(lines[0], lines[1])), /Q:/);
	assert.equal(wc(p, ['plan', 'check', '--plan', '-'], plan()).status, 0);
});

test('A3: a quick plan needs only the Why line', () => {
	const p = project();
	const quick = interview => plan({ mode: 'quick', interview });
	assert.doesNotMatch(check(p, quick('## Interview\nWhy: the task needs it')), /Interview|Why/);
	assert.match(check(p, quick('## Interview\n- Q: Which files? — A: a.ts')), /Why/);
});

test('A4: plan draft keeps a draft each time, and prints the plan check result', () => {
	const p = project();
	writeFile(p.sandbox, 'plan.md', plan());
	const file = join(p.sandbox, 'plan.md');
	const first = wc(p, ['plan', 'draft', file]);
	assert.match(first.stdout, /Plan check/, 'plan draft prints the plan check result');
	wc(p, ['plan', 'draft', file]);
	assert.equal(draftCount(p), 2, 'the state dir keeps two draft files');
});

const startWithDrafts = (p, file, texts) => {
	for (const text of texts) {
		writeFile(p.sandbox, 'plan.md', text);
		wc(p, ['plan', 'draft', file]);
	}
};

test('A5: start counts the drafts into planChanges and planDiff, and the metrics keep them', () => {
	const p = project();
	const file = join(p.sandbox, 'plan.md');
	const texts = ['first', 'second', 'third'].map(w => plan({ steps: `- S1 edit \`a.ts\` (${w})` }));
	startWithDrafts(p, file, texts);
	const run = json(wc(p, ['state', 'start', '--plan', file, '--json']));
	assert.equal(run.planChanges, 2, 'planChanges is the drafts minus one');
	assert.equal(typeof run.planDiff, 'number', 'planDiff is a number');
	assert.equal(draftCount(p), 0, 'the drafts dir is gone after start (planChanges)');
	const entry = json(wc(p, ['metrics', 'record', '-', '--json'], '{}'));
	assert.equal(entry.planChanges, 2, 'metrics record keeps planChanges');
	assert.equal(entry.planDiff, run.planDiff, 'metrics record keeps planDiff');
	assert.match(wc(p, ['metrics']).stdout, /plan changes[^\n]*2/i, 'metrics prints planChanges');
});

test('A6: start with no drafts, or with drafts of another file, gives planChanges null', () => {
	const p = project();
	const file = join(p.sandbox, 'plan.md');
	writeFile(p.sandbox, 'plan.md', plan());
	assert.equal(json(wc(p, ['state', 'start', '--plan', file, '--json'])).planChanges, null);
	const other = join(p.sandbox, 'other.md');
	writeFile(p.sandbox, 'other.md', plan());
	wc(p, ['plan', 'draft', other]);
	wc(p, ['plan', 'draft', other]);
	assert.equal(
		json(wc(p, ['state', 'start', '--plan', file, '--json'])).planChanges,
		null,
		'planChanges ignores the drafts of another plan file'
	);
});

test('A7: a path that ends a tracked path of a repo does not get does not exist', () => {
	const p = project({ 'tools/scripts/wc.mjs': '' });
	const out = check(p, plan({ steps: '- S1 edit `scripts/wc.mjs`' }));
	assert.doesNotMatch(out, /does not exist/);
});

test('A8: a bare name such as run.json does not get does not exist', () => {
	const out = check(project(), plan({ steps: '- S1 edit `a.ts`, read `run.json`' }));
	assert.doesNotMatch(out, /does not exist/);
});

test('A9: an S1 line in the Reuse map is no used two times problem; two Steps lines are', () => {
	const p = project();
	assert.doesNotMatch(check(p, plan({ reuse: '- S1: the helper' })), /used two times/);
	assert.match(check(p, plan({ steps: '- S1 edit `a.ts`\n- S1 edit `a.ts`' })), /used two times/);
});

test('A10: the planner and the skills describe the phases, plan draft and the two questions', () => {
	const feature = read('skills/feature-workflow/SKILL.md');
	assert.match(feature, /plan draft/);
	assert.match(feature, /three phases/i);
	assert.match(read('agents/planner.md'), /three phases/i);
	assert.match(read('skills/quick/SKILL.md'), /understanding[\s\S]{0,200}two questions/i);
});

test('A11: A typical task names the interview, red and each reason to stop and ask', () => {
	const readme = read('README.md');
	const start = readme.indexOf('### A typical task');
	const section = readme.slice(start, readme.indexOf('\n## ', start));
	const needed = {
		interview: /interview/i,
		red: /`red`/,
		'no more rounds': /no more rounds/i,
		'the same finding three times': /three times/i,
		'a dispute that a reviewer confirms': /dispute/i,
		'a refuted hypothesis': /hypothesis/i,
		'a change of the plan': /changes the plan/i,
		'a changed test file': /test file/i,
		'a wrong test': /test is wrong/i,
	};
	for (const [name, re] of Object.entries(needed)) {
		assert.match(section, re, `A typical task names ${name}`);
	}
});

test('A12: a path with a slash that no file has still gets does not exist', () => {
	const out = check(project(), plan({ steps: '- S1 edit `src/missing.ts`' }));
	assert.match(out, /does not exist/);
});
