import assert from 'node:assert/strict';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	utimesSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readRun, writeRun } from '../scripts/lib/runstate.mjs';
import { lintProse } from '../scripts/lib/prose.mjs';
import { cleanup, createProject, json, runScript, wc } from './helpers.mjs';
import { begin, BLOCKING, CLEAN, impl, review, toCode, toReview } from './next-helpers.mjs';

after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(HERE, '..');
const COST = join(HERE, 'fixtures', 'cost');
const stateDir = p => join(p.root, '.git', 'workflow-core');
const reports = p => {
	const dir = join(stateDir(p), 'reports');
	return existsSync(dir) ? readdirSync(dir).sort() : [];
};
const hook = (p, message, extra = {}) =>
	runScript('agent-hook.mjs', [], {
		root: p.root,
		input: JSON.stringify({
			hook_event_name: 'PreToolUse',
			tool_name: 'SubagentHandback',
			tool_input: { message, other: 'kept' },
			agent_type: 'workflow-core:reviewer',
			agent_id: 'a1',
			session_id: 's1',
			...extra,
		}),
	});
const out = r => (r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null);
const fullReport = msg => msg.match(/Full report: (\S+)$/)?.[1];

describe('v0.37.0 short hand-back', () => {
	test('A1: a valid report is allowed with a short updatedInput message', () => {
		const p = begin();
		toReview(p);
		const o = out(hook(p, CLEAN));
		assert.ok(o, 'updatedInput: the hook prints no output');
		assert.equal(o.permissionDecision, 'allow', 'updatedInput');
		const message = o.updatedInput?.message;
		assert.ok(message, 'updatedInput: no message');
		assert.ok(message.includes('REVIEW: CLEAN'), message);
		assert.match(message, /Full report: \S+$/);
		assert.ok(message.trim().split('\n').length <= 4, message);
		assert.equal(o.updatedInput.other, 'kept');
	});

	test('A2: the report file holds the full report; a second report goes to a new file', () => {
		const p = begin();
		toReview(p);
		const first = out(hook(p, CLEAN))?.updatedInput?.message ?? '';
		const file = fullReport(first);
		assert.ok(file, 'Full report: no path in the message');
		assert.equal(readFileSync(file, 'utf8'), CLEAN);
		const second = review('none', 'REVIEW: CLEAN').replace('a.ts:1', 'a.ts:2');
		const run = readRun(stateDir(p));
		run.awaiting = ['reviewer'];
		writeRun(stateDir(p), run);
		const again = fullReport(out(hook(p, second))?.updatedInput?.message ?? '');
		assert.ok(again && again !== file, 'Full report: the second report has no new file');
		assert.equal(readFileSync(file, 'utf8'), CLEAN);
		assert.equal(readFileSync(again, 'utf8'), second);
	});

	test('A3: the summary has the counts, the Stop line and the finding IDs', () => {
		const p = begin();
		toCode(p, impl());
		const report = [
			'Done.',
			'',
			'**Steps**',
			'- S1 done',
			'- S2 done',
			'- S3 done',
			'',
			'**Reused**',
			'none',
			'',
			'**Duplication found**',
			'none',
			'',
			'**Uncertainties**',
			'- one',
			'- two',
			'',
			'Stop: plan change — x',
			'',
		].join('\n');
		const o = out(hook(p, report, { agent_type: 'workflow-core:implementer' }));
		const message = o?.updatedInput?.message ?? '';
		assert.ok(message.includes('3 steps'), `3 steps: ${message}`);
		assert.ok(message.includes('Stop: plan change — x'), message);
		assert.ok(message.includes('2 uncertainties'), message);

		const q = begin();
		toReview(q);
		const withShould = BLOCKING.replace(
			'## Should fix\nnone',
			'## Should fix\n- F1 [tests] a.ts:2 — weak — it passes — fix it'
		);
		const m = out(hook(q, withShould))?.updatedInput?.message ?? '';
		assert.ok(m.includes('B1') && m.includes('F1'), `3 steps: ${m}`);
	});

	test('A4: a bad report is denied with no file; a planner hand-back gives no output', () => {
		const p = begin();
		toReview(p);
		const before = reports(p);
		const o = out(hook(p, 'I looked at it.\n'));
		assert.equal(o?.permissionDecision, 'deny');
		assert.deepEqual(reports(p), before);
		const planner = hook(p, 'PLAN: x', { agent_type: 'workflow-core:planner', agent_id: 'p1' });
		assert.equal(planner.stdout.trim(), '');
	});

	test('A5: result prints the report path, and the file exists', () => {
		const p = begin();
		toReview(p);
		const r = wc(p, ['result', 'reviewer', '-'], CLEAN);
		assert.equal(r.status, 0, r.stderr);
		assert.match(r.stdout, /^Recorded the result of reviewer\. Full report: \S+/, 'Full report');
		const file = fullReport(r.stdout.trim());
		assert.ok(file && existsSync(file), 'Full report: the file is missing');
	});
});

describe('v0.37.0 cost command', () => {
	const rowsOf = r => json(r).rows;

	test('A6: rows for main and the named subagent, weighted and shares', () => {
		const p = createProject();
		const r = wc(p, ['cost', join(COST, 'main.jsonl'), '--json'], '');
		assert.equal(r.status, 0, `cost: ${r.stderr}`);
		const rows = rowsOf(r);
		assert.deepEqual(rows.map(x => x.name).sort(), ['main', 'x1-name']);
		const by = Object.fromEntries(rows.map(x => [x.name, x]));
		assert.equal(by.main.weighted, 5000, 'cost: a repeated message.id counts once');
		assert.equal(by['x1-name'].weighted, 5000);
		assert.equal(
			rows.reduce((s, x) => s + x.share, 0),
			100
		);
	});

	test('A7: without a file it reads the newest transcript of the project; a missing file exits 2', () => {
		const p = createProject();
		const home = join(p.sandbox, 'home');
		const dir = join(home, '.claude', 'projects', p.root.replace(/[^a-zA-Z0-9]/g, '-'));
		mkdirSync(dir, { recursive: true });
		copyFileSync(join(COST, 'main.jsonl'), join(dir, 'new.jsonl'));
		copyFileSync(join(COST, 'main.jsonl'), join(dir, 'old.jsonl'));
		utimesSync(join(dir, 'old.jsonl'), 1, 1);
		const r = runScript('wc.mjs', ['cost', '--json'], { root: p.root, env: { HOME: home } });
		assert.equal(r.status, 0, `cost: ${r.stderr}`);
		assert.deepEqual(
			rowsOf(r).map(x => x.name),
			['main']
		);
		const missing = runScript('wc.mjs', ['cost', 'missing.jsonl'], {
			root: p.root,
			env: { HOME: home },
		});
		assert.equal(missing.status, 2, `cost: ${missing.stderr}`);
	});

	test('A8: the skills have the rules, and the prose is STE', () => {
		const feature = readFileSync(join(PLUGIN, 'skills/feature-workflow/SKILL.md'), 'utf8');
		const docs = readFileSync(join(PLUGIN, 'skills/docs/SKILL.md'), 'utf8');
		assert.ok(feature.includes('Full report'), 'Full report: feature-workflow has no rule');
		assert.ok(feature.includes('workflow-core:reviewer'));
		assert.ok(docs.includes('workflow-core:documenter'), 'Full report: docs has no documenter');
		for (const text of [feature, docs]) assert.deepEqual(lintProse(text), []);
	});
});
