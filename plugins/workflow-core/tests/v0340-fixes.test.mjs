import assert from 'node:assert/strict';
import {
	appendFileSync,
	copyFileSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { apiError } from '../scripts/lib/agent-hook.mjs';
import { findRoot } from '../scripts/lib/config.mjs';
import { itemsOf } from '../scripts/lib/items.mjs';
import * as runstate from '../scripts/lib/runstate.mjs';
import { missingStepFiles } from '../scripts/lib/step-files.mjs';
import { cleanup, modelOf, results, runScript, wc, writeFile } from './helpers.mjs';
import {
	begin,
	CLEAN,
	CONFIG,
	answer,
	blockingFor,
	cleanFor,
	decide,
	expect,
	GREEN,
	impl,
	ITEM_PLAN,
	itemImpl,
	names,
	nx,
	RED,
	result,
	text,
	toFailure,
	toI2,
	toItemAsk,
	toReview,
} from './next-helpers.mjs';

after(cleanup);

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'agent-hook');

function inDir(dir, fn) {
	const before = process.cwd();
	process.chdir(dir);
	try {
		return fn();
	} finally {
		process.chdir(before);
	}
}

describe('v0.34.0 fixes', () => {
	test('A1: findRoot goes up from CLAUDE_PROJECT_DIR to the dir with the config', () => {
		const p = begin();
		const sub = join(p.root, 'apps', 'web');
		mkdirSync(sub, { recursive: true });
		const saved = process.env.CLAUDE_PROJECT_DIR;
		process.env.CLAUDE_PROJECT_DIR = sub;
		try {
			assert.equal(findRoot(), p.root, 'findRoot returns the dir with the config');
		} finally {
			if (saved === undefined) delete process.env.CLAUDE_PROJECT_DIR;
			else process.env.CLAUDE_PROJECT_DIR = saved;
		}
	});

	test('A2: the hook started in a subdirectory records the usage of the agent: tokens 334', () => {
		const p = begin();
		nx(p);
		const state = join(p.root, '.git', 'workflow-core');
		const tag = `-${runstate.readRun(state).id.slice(0, 4)}`;
		const sub = join(p.root, 'apps', 'web');
		mkdirSync(sub, { recursive: true });
		const dir = join(p.sandbox, 'subagents');
		mkdirSync(dir, { recursive: true });
		const file = join(dir, 'agent-a1.jsonl');
		copyFileSync(join(FIXTURES, 'usage.jsonl'), file);
		writeFileSync(
			join(dir, 'agent-a1.meta.json'),
			JSON.stringify({ name: `implementer${tag}`, agentType: 'workflow-core:implementer' })
		);
		const r = runScript('agent-hook.mjs', [], {
			root: sub,
			cwd: sub,
			input: JSON.stringify({
				hook_event_name: 'SubagentStop',
				last_assistant_message: impl(),
				agent_id: 'a1',
				agent_type: 'workflow-core:implementer',
				agent_transcript_path: file,
				session_id: 's1',
			}),
		});
		assert.equal(r.status, 0, r.stderr);
		const entry = runstate.readRun(state).agents?.[`implementer${tag}`];
		assert.equal(entry?.tokens, 334, 'tokens 334');
	});

	test('A3: without a config in any parent findRoot returns CLAUDE_PROJECT_DIR as before (holds)', () => {
		const bare = realpathSync(mkdtempSync(join(tmpdir(), 'workflow-core-bare-')));
		after(() => rmSync(bare, { recursive: true, force: true }));
		const sub = join(bare, 'x');
		mkdirSync(sub);
		const saved = process.env.CLAUDE_PROJECT_DIR;
		process.env.CLAUDE_PROJECT_DIR = sub;
		try {
			assert.equal(
				inDir(bare, () => findRoot()),
				sub
			);
		} finally {
			if (saved === undefined) delete process.env.CLAUDE_PROJECT_DIR;
			else process.env.CLAUDE_PROJECT_DIR = saved;
		}
		assert.equal(findRoot('/some/root'), '/some/root');
	});
});

const stateOf = p => join(p.root, '.git', 'workflow-core');
const runOf = p => runstate.readRun(stateOf(p));
const tagOf = p => `-${runOf(p).id.slice(0, 4)}`;

// A transcript of an agent that died: its last entry is an API error.
function dead(p, error = 'rate_limit', id = 'a1') {
	const dir = join(p.sandbox, 'subagents');
	mkdirSync(dir, { recursive: true });
	const file = join(dir, `agent-${id}.jsonl`);
	const entry = (type, extra, content) =>
		JSON.stringify({ type, ...extra, message: { role: type, content } });
	writeFileSync(
		file,
		[
			entry('user', {}, 'Do the work.'),
			entry('assistant', { isApiErrorMessage: true, error, apiError: 'overloaded' }, [
				{ type: 'text', text: 'API Error: 529' },
			]),
		].join('\n') + '\n'
	);
	return file;
}

// The agent `name` ends on an API error: the hook sees a SubagentStop with no handback.
function dies(p, name, type, error) {
	const file = dead(p, error);
	const dir = dirname(file);
	writeFileSync(
		join(dir, 'agent-a1.meta.json'),
		JSON.stringify({ name: `${name}${tagOf(p)}`, agentType: type })
	);
	return runScript('agent-hook.mjs', [], {
		root: p.root,
		input: JSON.stringify({
			hook_event_name: 'SubagentStop',
			last_assistant_message: 'API Error: 529',
			agent_id: 'a1',
			agent_type: type,
			agent_transcript_path: file,
			session_id: 's1',
		}),
	});
}

// `next` with a short wait before the new agent.
const again = (p, ...args) =>
	runScript('wc.mjs', ['next', ...args], {
		root: p.root,
		env: { STUB_DIR: join(p.sandbox, 'out'), WC_RETRY_WAIT_MS: '1' },
	});
const retried = (p, n) =>
	(runOf(p).events ?? []).some(e => String(e.text).includes(`retry ${n} of 3`));

describe('API error of an agent', () => {
	test('A4: the hook keeps the API error of an agent and records no result: apiError', () => {
		const p = begin();
		nx(p);
		const r = dies(p, 'implementer', 'workflow-core:implementer', 'rate_limit');
		assert.equal(r.status, 0, r.stderr);
		const run = runOf(p);
		assert.equal(run.apiError?.error, 'rate_limit', 'apiError');
		assert.equal(run.apiError?.name, 'implementer');
		assert.equal(run.results?.implementer, undefined, 'no result');
		assert.equal(
			apiError(join(p.sandbox, 'subagents', 'agent-a1.jsonl'))?.error,
			'rate_limit',
			'apiError'
		);
		assert.equal(
			apiError(join(FIXTURES, 'plain.jsonl')),
			null,
			'apiError is null without an error'
		);
	});

	test('A5: next waits and starts the agent again: retry 1 of 3', () => {
		const p = begin();
		nx(p);
		dies(p, 'implementer', 'workflow-core:implementer', 'rate_limit');
		const r = again(p);
		assert.equal(r.status, 0, r.stderr);
		assert.ok(retried(p, 1), 'retry 1 of 3');
		assert.ok(
			names(r).some(n => n.startsWith(`implementer${tagOf(p)}`)),
			text(r)
		);
		assert.equal(runOf(p).apiTries?.n, 1);
	});

	test('A6: after 3 tries the next API error asks the user: ACTION: ask', () => {
		const p = begin();
		nx(p);
		for (let n = 1; n <= 3; n++) {
			dies(p, 'implementer', 'workflow-core:implementer', 'rate_limit');
			assert.ok(again(p).stdout.includes('ACTION: agent'), `try ${n}`);
		}
		dies(p, 'implementer', 'workflow-core:implementer', 'rate_limit');
		const r = again(p);
		assert.ok(text(r).includes('ACTION: ask'), `ACTION: ask\n${text(r)}`);
		assert.equal(runOf(p).ask?.kind, 'api');
	});

	test('A7: a usage limit asks the user at once: usage limit', () => {
		const p = begin();
		nx(p);
		dies(p, 'implementer', 'workflow-core:implementer', 'usage_limit_reached');
		const r = again(p);
		assert.ok(text(r).includes('ACTION: ask'), text(r));
		assert.ok(text(r).includes('usage limit'), `usage limit\n${text(r)}`);
		assert.equal(retried(p, 1), false);
	});

	test('A8: a reviewer that died on an API error starts again: reviewer', () => {
		const p = begin();
		toReview(p);
		dies(p, 'reviewer', 'acme:style', 'rate_limit');
		const r = again(p);
		assert.equal(r.status, 0, r.stderr);
		assert.ok(retried(p, 1), 'retry 1 of 3');
		assert.ok(
			names(r).some(n => n.startsWith('reviewer')),
			`reviewer\n${text(r)}`
		);
	});

	test('A5: a planner that died on an API error at the replan starts again: retry 1 of 3', () => {
		const p = begin({ plan: ITEM_PLAN });
		toI2(p);
		result(p, 'implementer-I2', itemImpl('none', 'Stop: plan change — the item needs more'));
		nx(p);
		decide(p, 'continue', 'replan it');
		dies(p, 'planner', 'workflow-core:planner', 'rate_limit');
		const r = again(p);
		assert.ok(retried(p, 1), 'retry 1 of 3');
		assert.ok(text(r).includes('workflow-core:planner'), text(r));
		assert.ok(!text(r).includes('workflow-core:implementer'), text(r));
	});

	test('A8: the result of a reviewer keeps the API error of another reviewer: reviewer', () => {
		const p = begin({
			config: {
				...CONFIG,
				reviewers: [
					{ agent: 'acme:style', paths: ['a.ts'] },
					{ agent: 'acme:logic', paths: ['a.ts'] },
				],
			},
		});
		toReview(p);
		const [lost, other] = runOf(p).awaiting;
		dies(p, lost, 'acme:style', 'rate_limit');
		result(p, other, CLEAN);
		assert.equal(runOf(p).apiError?.name, lost, 'reviewer');
		again(p);
		assert.ok(retried(p, 1), 'retry 1 of 3');
	});

	test('F1: a transcript with a line that is not JSON still gives its API error: rate_limit', () => {
		const file = dead(begin());
		appendFileSync(file, '{"type":"assistant","mess\n');
		assert.equal(apiError(file)?.error, 'rate_limit', 'rate_limit');
	});

	test('F2: a result of another agent keeps the tries of a retried agent: tries of 2', () => {
		const p = begin({
			config: {
				...CONFIG,
				reviewers: [
					{ agent: 'acme:style', paths: ['a.ts'] },
					{ agent: 'acme:logic', paths: ['a.ts'] },
				],
			},
		});
		toReview(p);
		const [lost, other] = runOf(p).awaiting;
		dies(p, lost, 'acme:style', 'rate_limit');
		again(p);
		dies(p, lost, 'acme:style', 'rate_limit');
		again(p);
		result(p, other, CLEAN);
		assert.equal(runOf(p).apiTries?.n, 2, 'tries of 2');
	});
});

describe('fix rounds on a new opus implementer', () => {
	test('A9: the first fix round starts a new implementer on opus: MODEL: opus', () => {
		const p = begin();
		const r = toFailure(p);
		expect(r, 'ACTION: agent');
		expect(r, 'MODEL: opus');
		assert.ok(!text(r).includes('ACTION: message'), text(r));
	});

	test('A10: the first work of the item uses the configured model (holds)', () => {
		const p = begin();
		const r = nx(p);
		expect(r, 'MODEL: sonnet');
		assert.ok(!text(r).includes('MODEL: opus'), text(r));
	});

	test('A11: with the default of one round the second failure asks: ACTION: ask', () => {
		const p = begin();
		toFailure(p);
		result(p, 'implementer', impl());
		expect(nx(p), 'ACTION: ask');
	});

	test('A12: the second round of two starts an opus implementer: round 2 of 2', () => {
		const p = begin({ config: { ...CONFIG, process: { maxRounds: 2 } } });
		toFailure(p);
		result(p, 'implementer', impl());
		const r = nx(p);
		expect(r, 'round 2 of 2');
		expect(r, 'MODEL: opus');
	});

	test('A13: a blocking finding starts implementer-fix on opus: MODEL: opus', () => {
		const p = begin();
		const r = answer(p, toReview(p), blockingFor);
		expect(r, 'implementer-fix');
		expect(r, 'MODEL: opus');
	});
});

describe('item end', () => {
	test('A14: a clean item starts the next item with no question: ACTION: agent', () => {
		const p = begin({ plan: ITEM_PLAN });
		const r = toItemAsk(p, cleanFor);
		expect(r, 'ACTION: agent');
		assert.ok(
			names(r).some(n => n.startsWith('implementer-I2')),
			text(r)
		);
		assert.ok(!runOf(p).ask, 'no question is open');
		assert.ok(
			runOf(p).events.some(e => e.type === 'item' && e.text === 'I1 clean: go on'),
			'the event item I1 clean: go on'
		);
	});

	test('A15: an item with a should-fix finding asks and names the finding: should-fix', () => {
		const p = begin({ plan: ITEM_PLAN });
		const r = toItemAsk(p);
		expect(r, 'ACTION: ask');
		expect(r, 'should-fix');
		expect(r, 'it is odd');
		assert.equal(runOf(p).ask?.kind, 'item');
	});

	test('A16: the item ask offers fix, and decide fix runs a fix round on the item: decide fix', () => {
		const p = begin({ plan: ITEM_PLAN });
		const ask = toItemAsk(p);
		expect(ask, 'decide fix');
		const r = decide(p, 'fix', 'fix it now');
		expect(r, 'ACTION: agent');
		expect(r, 'User decision: fix it now');
		assert.ok(!names(r).some(n => n.startsWith('implementer-I2')), text(r));
		assert.equal(runOf(p).extraRounds, 1, 'extraRounds is 1');
		assert.equal(runOf(p).items[0].state, 'current', 'I1 is current');
	});

	test('A17: decide fix at another kind of question is refused: for this question', () => {
		const p = begin();
		toFailure(p);
		result(p, 'implementer', impl());
		nx(p);
		expect(decide(p, 'fix', 'fix it'), 'for this question');
	});
});

describe('step file check', () => {
	const I1_FILES = 'Files: `tests/a.test.mjs` (new), `a.ts`';
	const planWith = (itemFiles, stepLine) =>
		ITEM_PLAN.replace(I1_FILES, `${itemFiles}\n${stepLine}`);

	// I1 gives its tests and its code, and the checks pass. Returns the output of the next action.
	function toAfterCode(p) {
		nx(p);
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
		results(p, { A1: RED.A1, A2: RED.A2 });
		result(p, 'implementer-I1', itemImpl());
		nx(p);
		writeFile(p.root, 'a.ts', 'export const x = 1;\n');
		results(p, { A1: GREEN.A1, A2: GREEN.A2 });
		result(p, 'implementer-I1', itemImpl());
		return nx(p);
	}

	test('A18: a file of the item that is not in its diff gets a round: Steps not done', () => {
		const p = begin({
			plan: planWith('Files: `tests/a.test.mjs` (new), `a.ts`, `extra.ts`', '- S7. Add parse.'),
		});
		const r = toAfterCode(p);
		expect(r, 'Steps not done');
		expect(r, 'extra.ts');
		expect(r, 'implementer-I1');
	});

	test('A19: an item with every file in its diff goes to the reviewers: ACTION: agents', () => {
		const planText = planWith(I1_FILES, '- S7. Change `a.ts`. Files: `a.ts`');
		const p = begin({ plan: planText });
		const r = toAfterCode(p);
		expect(r, 'ACTION: agents');
		assert.ok(!text(r).includes('Steps not done'), text(r));
		const [item] = itemsOf(planText);
		assert.deepEqual(missingStepFiles(modelOf(p), item, runOf(p).items[0].start), []);
	});

	test('A20: plan check reports a step with a path and no Files part: Files:', () => {
		const p = begin();
		const file = join(p.sandbox, 'step.md');
		writeFileSync(file, planWith(I1_FILES, '- S7. Rewrite `a.ts` against the ACs'));
		const r = wc(p, ['plan', 'check', file]);
		assert.equal(r.status, 1, r.stdout + r.stderr);
		expect(r, 'S7');
		expect(r, 'Files:');
	});

	test('A21: a file of a step Files line that is not in the diff gets a round: Steps not done', () => {
		const p = begin({
			plan: planWith(I1_FILES, '- S7. Change two files. Files: `a.ts`, `other.ts`'),
		});
		const r = toAfterCode(p);
		expect(r, 'Steps not done');
		expect(r, 'other.ts');
	});

	test('A22: the first next after the plan asks for /clear: ACTION: clear', () => {
		const p = begin({ clear: false });
		expect(nx(p), 'ACTION: clear');
	});

	test('A23: the item ask has a hint to run /clear: /clear', () => {
		const p = begin({ plan: ITEM_PLAN });
		expect(toItemAsk(p), '/clear');
	});

	test('A24: the session-start run line names the skill step and the wc path: feature-workflow', () => {
		const p = begin();
		const r = runScript('session-start.mjs', [], { root: p.root });
		expect(r, 'feature-workflow');
		expect(r, 'wc.mjs');
	});
});
