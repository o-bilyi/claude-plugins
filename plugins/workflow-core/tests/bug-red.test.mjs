import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
	APP,
	cleanup,
	createProject,
	json,
	plan,
	results,
	start,
	wc,
	writeFile,
} from './helpers.mjs';

after(cleanup);

const ROOT_CAUSE = '## Root cause\nHypothesis: the loop ends too early';
const RED = { A1: ['AssertionError: boom', 1], A2: ['bang failed', 1], A3: ['ok', 0] };
const GREEN = { A1: ['ok', 0], A2: ['ok', 0], A3: ['ok', 0] };

const bug = (options = {}) => plan({ kind: 'bug', extra: ROOT_CAUSE, ...options });
const check = text => wc(createProject({ config: APP }), ['plan', 'check', '--plan', '-'], text);

test('A1: a bug run is tests-first, in quick mode and with process.testsFirst off', () => {
	const message = 'a bug run is not tests-first';
	const runs = [
		start(bug({ mode: 'quick' }), { message }),
		start(bug(), { config: { ...APP, process: { testsFirst: 'off' } }, message }),
	];
	for (const p of runs) {
		results(p, RED);
		const red = wc(p, ['red']);
		assert.equal(red.status, 0, message);
		assert.match(red.stdout, /^RED: red\n/, message);
		results(p, GREEN);
		assert.match(wc(p, ['red']).stdout, /^RED: green\n/, message);
	}
});

test('A2: a bug plan with an automatic criterion needs the Tests first and Tasks parts', () => {
	const message = 'a bug plan without Tests first passes';
	for (const mode of ['quick', 'full']) {
		const noTests = check(bug({ mode, tests: false }));
		assert.equal(noTests.status, 1, message);
		assert.match(noTests.stdout, /Tests first/, message);
		const noTasks = check(bug({ mode, tasks: false }));
		assert.equal(noTasks.status, 1, message);
		assert.match(noTasks.stdout, /Tasks/, message);
	}
});

test('A3: plan check says that Tests first replaces the Reproduction part', () => {
	const r = check(bug({ extra: `${ROOT_CAUSE}\n## Reproduction\nCommand: \`false\`` }));
	assert.equal(r.status, 1, 'plan check accepts the Reproduction part');
	assert.match(r.stdout, /Reproduction.*Tests first/, 'plan check accepts the Reproduction part');
});

test('A4: a bug plan with only manual criteria needs no tests; red asks', () => {
	const message = 'a manual bug run does not ask';
	const text = bug({ manual: true, tests: false, tasks: false });
	assert.equal(check(text).status, 0, message);
	const p = start(text, { tests: false, message });
	const r = wc(p, ['red']);
	assert.equal(r.status, 0, message);
	assert.match(r.stdout, /^RED: manual\nNEXT: ask/, message);
});

test('A5: repro is an unknown command, and the metrics of a bug run have no repro key', () => {
	const message = 'repro is still a command';
	const p = start(bug(), { message });
	const r = wc(p, ['repro']);
	assert.equal(r.status, 2, message);
	assert.match(r.stderr, /^usage: wc\.mjs/, message);
	results(p, RED);
	wc(p, ['red']);
	results(p, GREEN);
	wc(p, ['red']);
	wc(p, ['state', 'set', 'cause={"status":"confirmed","evidence":"a.ts:3"}']);
	const entry = json(wc(p, ['metrics', 'record', '-', '--json'], '{}'));
	assert.equal(entry.red.status, 'green', message);
	assert.equal(entry.cause.status, 'confirmed', message);
	assert.equal('repro' in entry, false, message);
});

test('A6: the skills, agents and docs do not name repro or the Reproduction part', () => {
	const plugin = join(dirname(fileURLToPath(import.meta.url)), '..');
	const files = [
		'skills/feature-workflow/SKILL.md',
		'skills/bugfix/SKILL.md',
		'agents/planner.md',
		'agents/implementer.md',
		'README.md',
		'docs/reference.md',
		'docs/extras.md',
		'docs/design.md',
	];
	const named = files.filter(f =>
		/\brepro\b|## Reproduction|\bREPRO:/i.test(readFileSync(join(plugin, f), 'utf8'))
	);
	assert.deepEqual(named, [], 'the docs still name repro');
});
