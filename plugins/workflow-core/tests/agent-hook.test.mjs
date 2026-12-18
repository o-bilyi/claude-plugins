import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as runstate from '../scripts/lib/runstate.mjs';
import { cleanup, createProject, runScript, wc } from './helpers.mjs';
import { begin, CLEAN, impl, nx, text, toReview } from './next-helpers.mjs';

after(cleanup);

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'agent-hook');
const BAD = 'I looked at it.\n';
const stateDir = p => join(p.root, '.git', 'workflow-core');
const runOf = p => runstate.readRun(stateDir(p));
const runFile = p => join(stateDir(p), 'run.json');
const rawRun = p => (existsSync(runFile(p)) ? readFileSync(runFile(p), 'utf8') : null);
const changeRun = (p, fn) => {
	const run = runOf(p);
	fn(run);
	writeFileSync(runFile(p), JSON.stringify(run));
};

// A subagent: its transcript is a copy of a fixture, and its meta file names it (unless `name` is null).
function agent(p, { fixture = 'plain', name, id = 'a1', type }) {
	const dir = join(p.sandbox, 'subagents');
	mkdirSync(dir, { recursive: true });
	const file = join(dir, `agent-${id}.jsonl`);
	copyFileSync(join(FIXTURES, `${fixture}.jsonl`), file);
	if (name)
		writeFileSync(join(dir, `agent-${id}.meta.json`), JSON.stringify({ name, agentType: type }));
	return { agent_id: id, agent_type: type, agent_transcript_path: file, session_id: 's1' };
}

const hook = (p, payload) =>
	runScript('agent-hook.mjs', [], { root: p.root, input: JSON.stringify(payload) });
const handback = (p, who, message) =>
	hook(p, {
		hook_event_name: 'PreToolUse',
		tool_name: 'SubagentHandback',
		tool_input: { message },
		...who,
	});
const stop = (p, who, message, extra = {}) =>
	hook(p, { hook_event_name: 'SubagentStop', last_assistant_message: message, ...who, ...extra });

describe('agent-hook', () => {
	test('A2: result waits for run.lock until the lock is released', async () => {
		const p = begin();
		toReview(p);
		const lock = join(stateDir(p), 'run.lock');
		mkdirSync(lock);
		const child = spawn(
			process.execPath,
			[join(FIXTURES, '..', '..', '..', 'scripts', 'wc.mjs'), 'result', 'reviewer', '-'],
			{ env: { ...process.env, CLAUDE_PROJECT_DIR: p.root }, stdio: ['pipe', 'ignore', 'ignore'] }
		);
		child.stdin.end(CLEAN);
		const ended = new Promise(done => child.on('exit', done));
		const early = await Promise.race([
			ended,
			new Promise(done => setTimeout(done, 600, 'waiting')),
		]);
		assert.equal(early, 'waiting', 'result waits for run.lock');
		assert.equal(runOf(p).results?.reviewer, undefined);
		rmSync(lock, { recursive: true });
		assert.equal(await ended, 0);
		assert.equal(runOf(p).results.reviewer.verdict, 'CLEAN');
	});

	test('A3: a valid review at SubagentHandback is recorded: Recorded the result of reviewer', () => {
		const p = begin();
		toReview(p);
		const tag = `-${runOf(p).id.slice(0, 4)}`;
		const r = handback(
			p,
			agent(p, { name: `reviewer${tag}`, type: 'workflow-core:reviewer' }),
			CLEAN
		);
		assert.equal(r.status, 0, r.stderr);
		assert.ok(runOf(p).results?.reviewer, 'Recorded the result of reviewer');
		assert.equal(runOf(p).results.reviewer.verdict, 'CLEAN');
		assert.ok(!runOf(p).awaiting.includes('reviewer'));
	});

	test('A4: a report without a REVIEW line is denied: permissionDecision deny', () => {
		const p = begin();
		toReview(p);
		const tag = `-${runOf(p).id.slice(0, 4)}`;
		const before = runOf(p).awaiting;
		const r = handback(
			p,
			agent(p, { name: `reviewer${tag}`, type: 'workflow-core:reviewer' }),
			BAD
		);
		assert.equal(r.status, 0, r.stderr);
		assert.match(r.stdout, /permissionDecision.*deny/, 'permissionDecision deny');
		const out = JSON.parse(r.stdout);
		assert.equal(out.hookSpecificOutput.permissionDecision, 'deny');
		assert.match(
			out.hookSpecificOutput.permissionDecisionReason,
			/the last line is not a REVIEW line/
		);
		assert.deepEqual(runOf(p).awaiting, before);
	});

	test('A5: no config, no open run and an agent that is not awaited give no output: no output and run.json unchanged', () => {
		const none = createProject({});
		const a = handback(
			none,
			agent(none, { name: 'reviewer-abcd', type: 'workflow-core:reviewer' }),
			CLEAN
		);
		assert.deepEqual([a.status, a.stdout], [0, ''], 'no output and run.json unchanged');

		const idle = createProject({
			config: { version: 1, app: { checks: [{ kind: 'test', run: 'true' }] } },
		});
		const b = handback(
			idle,
			agent(idle, { name: 'reviewer-abcd', type: 'workflow-core:reviewer' }),
			CLEAN
		);
		assert.deepEqual([b.status, b.stdout], [0, ''], 'no output and run.json unchanged');
		assert.equal(rawRun(idle), null);

		const p = begin();
		toReview(p);
		const before = rawRun(p);
		const tag = `-${runOf(p).id.slice(0, 4)}`;
		const c = handback(
			p,
			agent(p, { name: `planner${tag}`, type: 'workflow-core:planner' }),
			CLEAN
		);
		assert.deepEqual([c.status, c.stdout], [0, ''], 'no output and run.json unchanged');
		assert.equal(rawRun(p), before, 'no output and run.json unchanged');

		const d = handback(
			p,
			agent(p, { name: `reviewer${tag}`, type: 'workflow-core:reviewer' }),
			CLEAN
		);
		assert.equal(d.status, 0, d.stderr);
		assert.ok(
			runOf(p).results?.reviewer,
			'no output and run.json unchanged: the control agent is recorded'
		);
	});

	test('A6: a SubagentStop without a handback and with a bad report blocks: decision block', () => {
		const p = begin();
		toReview(p);
		const tag = `-${runOf(p).id.slice(0, 4)}`;
		const who = agent(p, { name: `reviewer${tag}`, type: 'workflow-core:reviewer' });
		const r = stop(p, who, BAD);
		assert.equal(r.status, 0, r.stderr);
		assert.match(r.stdout, /"decision".*block/, 'decision block');
		const out = JSON.parse(r.stdout);
		assert.equal(out.decision, 'block');
		assert.match(out.reason, /the last line is not a REVIEW line/);

		const again = stop(p, who, BAD, { stop_hook_active: true });
		assert.deepEqual([again.status, again.stdout], [0, '']);
		assert.ok(runOf(p).awaiting.includes('reviewer'));
	});

	test('A7: a SubagentStop whose transcript has a SubagentHandback call does not read the message and does not block', () => {
		const p = begin();
		toReview(p);
		const tag = `-${runOf(p).id.slice(0, 4)}`;
		const who = agent(p, {
			fixture: 'usage',
			name: `reviewer${tag}`,
			type: 'workflow-core:reviewer',
		});
		const r = stop(p, who, BAD);
		assert.ok(
			runOf(p).agents?.[`reviewer${tag}`],
			'no block after SubagentHandback: the usage is recorded'
		);
		assert.deepEqual([r.status, r.stdout], [0, ''], 'no block after SubagentHandback');
		assert.ok(runOf(p).awaiting.includes('reviewer'));
	});

	test('A8: without a meta file the agent type maps to the one awaited agent: recorded by agent_type', () => {
		const p = begin();
		nx(p);
		const r = stop(p, agent(p, { type: 'workflow-core:implementer' }), impl());
		assert.equal(r.status, 0, r.stderr);
		assert.ok(runOf(p).results?.['implementer'], 'recorded by agent_type');

		const q = begin();
		toReview(q);
		changeRun(q, run => {
			run.awaiting = ['reviewer-a', 'reviewer-b'];
		});
		const before = runOf(q);
		const s = stop(q, agent(q, { type: 'workflow-core:reviewer' }), CLEAN);
		assert.deepEqual([s.status, s.stdout], [0, '']);
		const now = runOf(q);
		assert.deepEqual(now.results, before.results);
		assert.deepEqual(now.awaiting, before.awaiting);
		assert.deepEqual(Object.keys(now.agents ?? {}), ['workflow-core:reviewer-a1']);
	});

	test('A9: the usage of a transcript is recorded: tokens 334 output 34, the gap between prompts not counted', () => {
		const p = begin();
		nx(p);
		const tag = `-${runOf(p).id.slice(0, 4)}`;
		const r = stop(
			p,
			agent(p, {
				fixture: 'usage',
				name: `implementer${tag}`,
				type: 'workflow-core:implementer',
			}),
			BAD
		);
		assert.equal(r.status, 0, r.stderr);
		const entry = runOf(p).agents?.[`implementer${tag}`];
		assert.ok(entry, 'tokens 334 output 34');
		assert.equal(entry.tokens, 334, 'tokens 334 output 34');
		assert.equal(entry.output, 34, 'tokens 334 output 34');
		assert.equal(entry.seconds, 15);
	});

	test('A10: the report has ## Agents and a Total line, and the metrics entry has tokens and agentSeconds', () => {
		const p = begin();
		toReview(p);
		const tag = `-${runOf(p).id.slice(0, 4)}`;
		changeRun(p, run => {
			run.agents = {
				[`implementer${tag}`]: {
					seconds: 192,
					tokens: 412000,
					output: 6000,
					cacheRead: 2000000,
				},
				[`reviewer${tag}`]: { seconds: 60, tokens: 8000, output: 1000 },
			};
		});
		wc(p, ['result', 'reviewer', '-'], CLEAN);
		wc(p, ['result', 'style', '-'], CLEAN);
		const r = nx(p);
		assert.match(text(r), /ACTION: report/);
		const details = readFileSync(join(stateDir(p), 'report.md'), 'utf8');
		assert.match(details, /## Agents/, '## Agents');
		assert.match(
			details,
			new RegExp(`implementer${tag} — 3m 12s — 412k tokens \\(6k output, 2000k cache reads\\)`)
		);
		assert.match(details, /Total/);
		const lines = readFileSync(join(stateDir(p), 'metrics.jsonl'), 'utf8')
			.trim()
			.split('\n');
		const entry = JSON.parse(lines.at(-1));
		assert.equal(entry.tokens, 420000);
		assert.equal(entry.agentSeconds, 252);
	});

	test('A11: the agent prompts have no result line: no result line in prompts', () => {
		const p = begin();
		const first = nx(p);
		assert.match(text(first), /ACTION: agent/);
		assert.doesNotMatch(text(first), /--root "[^"]*" result \S+ -/, 'no result line in prompts');
		const many = toReview(p);
		assert.match(text(many), /ACTION: agents/);
		assert.doesNotMatch(text(many), /--root "[^"]*" result \S+ -/, 'no result line in prompts');
		wc(p, ['result', 'reviewer', '-'], CLEAN);
		const waiting = nx(p);
		assert.match(text(waiting), /ACTION: wait/);
		assert.match(text(waiting), /hook/, 'no result line in prompts');
	});
});
