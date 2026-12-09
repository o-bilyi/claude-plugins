import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { cleanup, createProject, runScript } from './helpers.mjs';

after(cleanup);

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => readFileSync(join(PLUGIN, path), 'utf8');
const APP = { version: 1, app: { checks: [{ kind: 'test', run: 'true' }] } };

const project = extra => createProject({ config: { ...APP, ...extra } });
const wc = (p, args, input = '') => runScript('wc.mjs', args, { root: p.root, input });
const say = (p, kind, message) => wc(p, ['say', kind, '-'], JSON.stringify(message));
const out = r => r.stdout + r.stderr;
const words = n => Array.from({ length: n }, (_, i) => `w${i}`).join(' ');
const fail = (r, expect) => `expected output with "${expect}", got status ${r.status}: ${out(r)}`;

test('A1: models must be an object of agent name to model', () => {
	const r = wc(project({ models: { planner: 1 } }), ['config']);
	assert.equal(r.status, 2, fail(r, 'models must be'));
	assert.match(
		r.stderr,
		/models must be an object of agent name → model/,
		fail(r, 'models must be')
	);
});

test('A2: writing.limits is validated and has defaults', () => {
	const bad = wc(project({ writing: { limits: { points: 0 } } }), ['config']);
	assert.equal(bad.status, 2, fail(bad, 'writing.limits'));
	assert.match(bad.stderr, /writing\.limits/, fail(bad, 'writing.limits'));
	const nine = say(project(), 'understand', {
		points: Array(9).fill('a file'),
		question: 'Which?',
	});
	assert.match(out(nine), /points: 9 > 8/, fail(nine, 'writing.limits defaults 8 and 20'));
	const long = say(project(), 'understand', { points: [words(20)], question: 'Which?' });
	assert.equal(long.status, 0, fail(long, 'writing.limits defaults 8 and 20'));
});

test('A3: more points than the limit fail; the config raises the limit', () => {
	const message = { points: Array(9).fill('a file'), question: 'Which?' };
	const r = say(project(), 'understand', message);
	assert.equal(r.status, 1, fail(r, 'points'));
	assert.match(r.stderr + r.stdout, /points: 9 > 8/, fail(r, 'points'));
	const ok = say(project({ writing: { limits: { points: 10 } } }), 'understand', message);
	assert.equal(ok.status, 0, fail(ok, 'points'));
});

test('A4: a point over the word limit fails; inline code is one word', () => {
	const r = say(project(), 'understand', { points: ['a file', words(21)], question: 'Which?' });
	assert.equal(r.status, 1, fail(r, 'words'));
	assert.match(out(r), /words: point 2 has 21 > 20/, fail(r, 'words'));
	const code = say(project(), 'understand', {
		points: [`${words(19)} \`a b c\``],
		question: 'Which?',
	});
	assert.equal(code.status, 0, fail(code, 'words'));
});

test('A5: understand needs one question; a point has no "?"; report may have none', () => {
	const none = say(project(), 'understand', { points: ['a file'] });
	assert.equal(none.status, 1, fail(none, 'one question'));
	assert.match(out(none), /one question/, fail(none, 'one question'));
	const mark = say(project(), 'ask', { points: ['which file?'], question: 'Which?' });
	assert.equal(mark.status, 1, fail(mark, 'one question'));
	assert.match(out(mark), /one question/, fail(mark, 'one question'));
	const report = say(project(), 'report', { points: ['a file'] });
	assert.equal(report.status, 0, fail(report, 'one question'));
});

test('A6: report writes the details to report.md in the state dir', () => {
	const p = project();
	const r = say(p, 'report', { points: ['a file'], details: 'the tester table' });
	const file = join(p.realRoot, '.git', 'workflow-core', 'report.md');
	assert.equal(r.status, 0, fail(r, 'Details:'));
	assert.match(r.stdout.trimEnd(), /Details: .*report\.md$/, fail(r, 'Details:'));
	assert.match(readFileSync(file, 'utf8'), /the tester table/, fail(r, 'Details:'));
});

test('A7: model prints the model of an agent, by full or short name', () => {
	const p = project({ models: { planner: 'opus' } });
	for (const name of ['planner', 'workflow-core:planner']) {
		const r = wc(p, ['model', name]);
		assert.equal(r.stdout.trim(), 'opus', fail(r, 'opus'));
	}
	const none = wc(p, ['model', 'tester']);
	assert.equal(none.status, 0, fail(none, 'opus'));
	assert.equal(none.stdout, '', fail(none, 'opus'));
});

test('A8: the planner has no AskUserQuestion tool and names the SAY, ASK and PLAN blocks', () => {
	const text = read('agents/planner.md');
	for (const block of ['SAY:', 'ASK:', 'PLAN:']) {
		assert.ok(text.includes(block), `planner.md misses ${block}`);
	}
	const tools = text.match(/^tools: (.*)$/m)[1];
	assert.ok(!tools.includes('AskUserQuestion'), `tools still has AskUserQuestion: ${tools}`);
});

test('A9: feature-workflow starts the planner as an agent and uses say, model and SendMessage', () => {
	const text = read('skills/feature-workflow/SKILL.md');
	for (const part of [
		'wc.mjs" model',
		'say understand',
		'say ask',
		'say report',
		'SendMessage',
		'workflow-core:planner',
		'names a file, command, number or decision',
	]) {
		assert.ok(text.includes(part), `SKILL.md misses "${part}"`);
	}
});
