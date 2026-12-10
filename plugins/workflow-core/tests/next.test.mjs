import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
	APP,
	cleanup,
	createProject,
	createWorkspace,
	git,
	json,
	plan,
	results,
	RUNNER,
	runScript,
	wc,
	writeFile,
} from './helpers.mjs';

after(cleanup);

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = {
	...APP,
	models: { implementer: 'sonnet', tester: 'haiku' },
	reviewers: [{ agent: 'workflow-core:simplifier', paths: ['a.ts'] }],
};
const FEW_ROUNDS = { ...CONFIG, process: { maxRounds: 1 } };
const MANY_ROUNDS = { ...CONFIG, process: { maxRounds: 5 } };
const RED = { A1: ['AssertionError: boom', 1], A2: ['bang failed', 1], A3: ['ok', 0] };
const GREEN = { A1: ['ok', 0], A2: ['ok', 0], A3: ['ok', 0] };
const BUG = plan({ kind: 'bug', extra: '## Root cause\nHypothesis: the loop ends too early' });

const text = r => r.stdout + r.stderr;
const names = r => [...text(r).matchAll(/^NAME: (\S+)/gm)].map(m => m[1]);
// The Expect text goes into the message, so that a failure shows what the output must have.
const expect = (r, want) => assert.ok(text(r).includes(want), `Expect: ${want}\n${text(r)}`);
const nx = (p, ...args) => wc(p, ['next', ...args], '');
const decide = (p, choice, words) => wc(p, ['next', 'decide', choice, '-'], words);
const result = (p, name, report) => wc(p, ['result', name, '-'], report);

const impl = extra =>
	[
		'Done.',
		'',
		'**Steps**',
		'- S1 done',
		'',
		'**Reused**',
		'none',
		'',
		'**Duplication found**',
		'none',
		'',
		'**Uncertainties**',
		'none',
		extra ?? '',
		'',
	].join('\n');
const tester = (...lines) =>
	`| unit | check | result |\n| --- | --- | --- |\n| app | test | x |\n\n${lines.join('\n')}\n`;
const PASS = tester('## Failures', 'none', '', 'RESULT: PASS');
const FAIL = tester(
	'## Failures',
	'- [caused] app — tsc: a.ts: TS2322: bad type here',
	'',
	'## Flaky',
	'- app — flaky.spec.ts passes on retry',
	'',
	'RESULT: FAIL (1 caused, 0 unsure, 0 pre-existing)'
);
const review = (blocking, verdict) =>
	`## Blocking\n${blocking}\n\n## Should fix\nnone\n\n## Nits\nnone\n\n## Checked and fine\n- a.ts:1\n\n${verdict}\n`;
const CLEAN = review('none', 'REVIEW: CLEAN');
const B1 = '- B1 [correctness] a.ts:1 — it breaks — a call fails — fix it';
const BLOCKING = review(B1, 'REVIEW: BLOCKING (1)');

function begin({ plan: planText = plan(), config = CONFIG } = {}) {
	const p = createProject({ config, files: { 'a.ts': '', 'runner.sh': RUNNER } });
	wc(p, ['state', 'start', '--plan', '-'], planText);
	return p;
}

// T1 is done with test files that fail as they must. Returns the output of the next action.
function toT2(p, report = impl()) {
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, RED);
	result(p, 'implementer-T1', report);
	return nx(p);
}

// T2 is done, so the tester is next. Returns the output of the next action.
function toTester(p) {
	toT2(p);
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	results(p, GREEN);
	result(p, 'implementer-T2', impl());
	return nx(p);
}

// The tester passes. Returns the output of the review action.
function toReview(p) {
	toTester(p);
	result(p, 'tester', PASS);
	return nx(p);
}

// Each reviewer in the output of `next` gives its report. Returns the output of the next action.
function answer(p, out, reportOf) {
	for (const name of names(out)) result(p, name, reportOf(name));
	return nx(p);
}
const isReviewer = name => /reviewer$/.test(name);
const blockingFor = name => (isReviewer(name) ? BLOCKING : CLEAN);
const cleanFor = () => CLEAN;

test('A1: next with no run says ACTION: none and tells the model to run state start', () => {
	const r = nx(createProject({ config: CONFIG }));
	expect(r, 'ACTION: none');
	expect(r, 'state start');
	assert.equal(r.status, 0);
});

test('A2: a run without engine 2 is an old run: next exits 1 and names state clear', () => {
	const p = begin();
	wc(p, ['state', 'set', 'engine=1']);
	const r = nx(p);
	expect(r, 'state clear');
	expect(r, 'old run');
	assert.equal(r.status, 1);
});

test('A3: next starts implementer-T1 with the model and a filled prompt', () => {
	const r = nx(begin());
	expect(r, 'NAME: implementer-T1');
	expect(r, 'ACTION: agent');
	expect(r, 'AGENT: workflow-core:implementer');
	expect(r, 'sonnet');
	assert.doesNotMatch(text(r), /\{\{/);
	assert.equal(r.status, 0);
});

test('A4: a dirty file before the task makes next ask', () => {
	const p = begin();
	writeFile(p.root, 'a.ts', 'changed\n');
	const r = nx(p);
	expect(r, 'dirty');
	expect(r, 'ACTION: ask');
	expect(r, 'a.ts');
	expect(r, 'next decide');
});

test('A5: next runs red after T1, and starts implementer-T2 when the tests fail as they must', () => {
	const r = toT2(begin());
	expect(r, 'NAME: implementer-T2');
	assert.equal(r.status, 0);
});

test('A6: red with NEXT: fix makes next count a round and message implementer-T1', () => {
	const p = begin();
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, GREEN);
	result(p, 'implementer-T1', impl());
	const r = nx(p);
	expect(r, 'ACTION: message');
	expect(r, 'implementer-T1');
	expect(r, 'the test passes before the code');
	assert.equal(r.status, 0);
});

test('A7: a bug T1 report needs Root cause; refuted makes next ask, confirmed goes on', () => {
	const p = begin({ plan: BUG });
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, RED);
	const missing = result(p, 'implementer-T1', impl());
	expect(missing, 'Root cause');
	assert.equal(missing.status, 1);
	result(p, 'implementer-T1', impl('Root cause: refuted — a.ts:1 — the loop is fine'));
	expect(nx(p), 'ACTION: ask');

	const q = begin({ plan: BUG });
	const r = toT2(q, impl('Root cause: confirmed — a.ts:1 — the loop ends early'));
	expect(r, 'NAME: implementer-T2');
});

test('A8: a tester FAIL makes next message the task implementer with the caused line', () => {
	const p = begin();
	toTester(p);
	result(p, 'tester', FAIL);
	const r = nx(p);
	expect(r, 'round 1 of');
	expect(r, 'implementer-T2');
	expect(r, 'tsc: a.ts: TS2322: bad type here');
	assert.doesNotMatch(text(r), /flaky\.spec/);
});

test('A9: a tester report without a last RESULT line is refused with the expected tail', () => {
	const p = begin();
	toTester(p);
	const r = result(p, 'tester', tester('## Failures', 'none'));
	expect(r, 'RESULT:');
	assert.equal(r.status, 1);
});

test('A10: result without a run exits 0 and records nothing', () => {
	const r = result(createProject({ config: CONFIG }), 'tester', PASS);
	expect(r, 'no run: nothing recorded');
	assert.equal(r.status, 0);
});

test('A11: after the final tester pass, next prints one agents action with the scope and coverage', () => {
	const r = toReview(begin());
	expect(r, 'ACTION: agents');
	assert.equal(text(r).match(/^ACTION:/gm).length, 1);
	expect(r, 'workflow-core:reviewer');
	expect(r, 'workflow-core:simplifier');
	expect(r, 'COVERAGE:');
	expect(r, 'a.ts');
	assert.equal(r.status, 0);
});

test('A12: with one of two reviewer results in, next waits for the other', () => {
	const p = begin();
	const [first, second] = names(toReview(p));
	result(p, first, CLEAN);
	const r = nx(p);
	expect(r, 'ACTION: wait');
	expect(r, second ?? 'the missing name');
	assert.equal(r.status, 0);
});

test('A13: a blocking finding starts implementer-fix, then messages it; no finding goes to the report', () => {
	const p = begin({ config: MANY_ROUNDS });
	const first = answer(p, toReview(p), blockingFor);
	expect(first, 'implementer-fix');
	expect(first, 'ACTION: agent');
	result(p, 'implementer-fix', impl());
	const retest = nx(p);
	expect(retest, 'NAME: tester');
	result(p, 'tester', PASS);
	const again = answer(p, nx(p), blockingFor);
	expect(again, 'ACTION: message');
	expect(again, 'implementer-fix');

	const q = begin();
	expect(answer(q, toReview(q), cleanFor), 'ACTION: report');
});

test('A14: a dispute goes into the next review prompt; a confirming reviewer makes next ask', () => {
	const p = begin({ config: MANY_ROUNDS });
	answer(p, toReview(p), blockingFor);
	result(
		p,
		'implementer-fix',
		impl('**Disputed findings**\n- reviewer B1 — proof-xyz at a.ts:1 — it works')
	);
	expect(nx(p), 'NAME: tester');
	result(p, 'tester', PASS);
	const prompt = nx(p);
	expect(prompt, 'confirms');
	expect(prompt, 'proof-xyz');
	const asked = answer(p, prompt, name =>
		isReviewer(name)
			? review(
					'- B1 [correctness] a.ts:1 — it breaks — new proof — fix it (confirms reviewer B1)',
					'REVIEW: BLOCKING (1)'
				)
			: CLEAN
	);
	expect(asked, 'ACTION: ask');
	expect(asked, 'B1');
});

test('A15: no round left asks; continue gives one more round; result takes an agent type', () => {
	const p = begin({ config: FEW_ROUNDS });
	toTester(p);
	result(p, 'tester', FAIL);
	nx(p);
	const byType = result(p, 'implementer', impl());
	nx(p);
	result(p, 'tester', FAIL);
	const asked = nx(p);
	expect(asked, 'no round left');
	assert.equal(byType.status, 0, text(byType));
	expect(asked, 'ACTION: ask');
	const more = decide(p, 'continue', 'try once more');
	expect(more, 'ACTION: message');
	assert.match(text(wc(p, ['state'])), /try once more/);

	const q = begin({
		config: { ...CONFIG, reviewers: [{ agent: 'workflow-core:reviewer', paths: ['a.ts'] }] },
	});
	toReview(q);
	const two = result(q, 'workflow-core:reviewer', CLEAN);
	assert.equal(two.status, 1);
	expect(two, 'reviewer');
});

test('A13b: a Stop line of the implementer makes next ask; the reason is in the question', () => {
	const p = begin();
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, RED);
	result(p, 'implementer-T1', impl('Stop: wrong test — A2 checks the wrong file'));
	const r = nx(p);
	expect(r, 'ACTION: ask');
	expect(r, 'A2 checks the wrong file');
});

test('A14b: a dispute of an unknown id gets a message to the implementer, which can report again', () => {
	const p = begin({ config: MANY_ROUNDS });
	answer(p, toReview(p), blockingFor);
	result(p, 'implementer-fix', impl('**Disputed findings**\n- reviewer B9 — proof — it works'));
	const r = nx(p);
	expect(r, 'ACTION: message');
	expect(r, 'B9');
	result(p, 'implementer-fix', impl('**Disputed findings**\n- reviewer B1 — proof — it works'));
	expect(nx(p), 'NAME: tester');
});

test('A14c: a reviewer that confirms an undisputed finding gets a message', () => {
	const p = begin({ config: MANY_ROUNDS });
	const out = toReview(p);
	const bad = review(
		'- B1 [correctness] a.ts:1 — it breaks — a call fails — fix (confirms reviewer B7)',
		'REVIEW: BLOCKING (1)'
	);
	const r = answer(p, out, name => (isReviewer(name) ? bad : CLEAN));
	expect(r, 'ACTION: message');
	expect(r, 'B7');
});

test('A15b: continue gives one more round and the round count stays true', () => {
	const p = begin({ config: FEW_ROUNDS });
	toTester(p);
	result(p, 'tester', FAIL);
	nx(p);
	result(p, 'implementer', impl());
	nx(p);
	result(p, 'tester', FAIL);
	nx(p);
	decide(p, 'continue', 'once more');
	assert.equal(wc(p, ['state', 'get', 'round']).stdout, '2\n');
});

test('A16: accept after a round ask gives ACCEPTED, stop gives FAIL, accept after a red ask runs red --accept', () => {
	const p = begin({ config: FEW_ROUNDS });
	toTester(p);
	result(p, 'tester', FAIL);
	nx(p);
	result(p, 'implementer-T2', impl());
	nx(p);
	result(p, 'tester', FAIL);
	nx(p);
	expect(decide(p, 'accept', 'good enough'), 'ACCEPTED');

	const q = begin({ config: FEW_ROUNDS });
	toTester(q);
	result(q, 'tester', FAIL);
	nx(q);
	result(q, 'implementer-T2', impl());
	nx(q);
	result(q, 'tester', FAIL);
	nx(q);
	expect(decide(q, 'stop', 'stop it'), 'FAIL');

	const s = begin();
	toTester(s);
	writeFile(s.root, 'tests/a.test.mjs', 'a weaker test\n');
	result(s, 'tester', PASS);
	expect(nx(s), 'ACTION: ask');
	decide(s, 'accept', 'the test change is right');
	assert.match(text(wc(s, ['state', 'get', 'red'])), /"accepted": true/);
});

test('A17: next ends with ACTION: report, the lines in the details, one metrics entry, phase done', () => {
	const p = begin();
	const r = answer(p, toReview(p), cleanFor);
	expect(r, 'ACTION: report');
	assert.equal(r.status, 0);
	const file = text(r).match(/Details: (.+)/)?.[1];
	assert.ok(file && existsSync(file), `Expect: Details: <file>\n${text(r)}`);
	const details = readFileSync(file, 'utf8');
	for (const line of ['RESULT:', 'RED:', 'COVERAGE:', 'REVIEW:']) {
		assert.ok(details.includes(line), `Expect: ${line} in details\n${details}`);
	}
	assert.equal(json(wc(p, ['metrics', '--json'])).entries.length, 1);
	assert.equal(wc(p, ['state', 'get', 'phase']).stdout, 'done\n');
});

test('A18: every action of next has a WHY line', () => {
	const p = begin();
	const outs = [nx(p)];
	const review1 = toReview(p);
	outs.push(review1);
	result(p, names(review1)[0], CLEAN);
	outs.push(nx(p), answer(p, review1, cleanFor));
	for (const r of outs) {
		expect(r, 'WHY:');
	}
});

test('A19: removed commands exit 2 with the usage; no planChanges; three passes do not ask', () => {
	const p = begin({ config: MANY_ROUNDS });
	for (const args of [
		['state', 'round'],
		['state', 'review', '-'],
		['state', 'dispute', '-'],
		['state', 'cause', 'confirmed', '-'],
		['state', 'task', 'T1'],
		['plan', 'draft', '-'],
	]) {
		const r = wc(p, args, '{}');
		expect(r, 'usage');
		assert.equal(r.status, 2, args.join(' '));
	}

	let out = answer(p, toReview(p), blockingFor);
	for (let pass = 0; pass < 2; pass++) {
		result(p, 'implementer-fix', impl());
		expect(nx(p), 'NAME: tester');
		result(p, 'tester', PASS);
		out = answer(p, nx(p), blockingFor);
	}
	expect(out, 'ACTION: message');
	assert.doesNotMatch(text(out), /ACTION: ask/);

	const q = begin();
	answer(q, toReview(q), cleanFor);
	assert.equal('planChanges' in json(wc(q, ['metrics', '--json'])).entries[0], false);
});

test('A20: a message names --fresh, and next --fresh starts a new agent with the steps and the message', () => {
	const p = begin();
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, GREEN);
	wc(p, ['state', 'step', 'S1', 'done']);
	result(p, 'implementer-T1', impl());
	const message = nx(p);
	expect(message, '--fresh');
	const fresh = nx(p, '--fresh');
	expect(fresh, 'ACTION: agent');
	expect(fresh, 'S1');
	expect(fresh, 'the test passes before the code');
});

test('A20: next --fresh restarts a lost implementer, tester and reviewer, not only a message target', () => {
	const p = begin();
	nx(p);
	const impl1 = nx(p, '--fresh');
	expect(impl1, 'NAME: implementer-T1');
	expect(impl1, 'ACTION: agent');

	const q = begin();
	toTester(q);
	const tst = nx(q, '--fresh');
	expect(tst, 'NAME: tester');
	expect(tst, 'AGENT: workflow-core:tester');

	const r = begin();
	const rev = toReview(r);
	const lost = nx(r, '--fresh');
	expect(lost, 'ACTION: agents');
	assert.deepEqual(names(lost), names(rev));
});

test('A20: next --fresh for a refused reviewer starts a reviewer with the open message', () => {
	const p = begin({ config: MANY_ROUNDS });
	const bad = review(
		'- B1 [correctness] a.ts:1 — it breaks — a call fails — fix (confirms reviewer B7)',
		'REVIEW: BLOCKING (1)'
	);
	const msg = answer(p, toReview(p), name => (isReviewer(name) ? bad : CLEAN));
	expect(msg, 'ACTION: message');
	const lost = nx(p, '--fresh');
	expect(lost, 'AGENT: workflow-core:reviewer');
	expect(lost, 'NAME: reviewer');
	expect(lost, 'B7');
	assert.doesNotMatch(text(lost), /AGENT: workflow-core:implementer/);
});

test('A22: result without a config exits 0 and records nothing; the SKILL has a no-config loop', () => {
	const r = wc(createProject(), ['result', 'tester', '-'], 'x');
	expect(r, 'nothing recorded');
	assert.equal(r.status, 0);
	const skill = readFileSync(join(PLUGIN, 'skills/feature-workflow/SKILL.md'), 'utf8');
	assert.match(skill, /workflow-core:tester/);
	assert.match(skill, /3 rounds/);
});

test('F1: the words of the user reach the implementer after a Stop, and a round resume', () => {
	const p = begin();
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, RED);
	result(p, 'implementer-T1', impl('Stop: wrong test — A2 checks the wrong file'));
	expect(nx(p), 'ACTION: ask');
	const sent = decide(p, 'continue', 'keep the test, fix A2');
	expect(sent, 'ACTION: message');
	expect(sent, 'User decision: keep the test, fix A2');

	const q = begin({ config: FEW_ROUNDS });
	toTester(q);
	result(q, 'tester', FAIL);
	nx(q);
	result(q, 'implementer', impl());
	nx(q);
	result(q, 'tester', FAIL);
	expect(nx(q), 'no round left');
	expect(decide(q, 'continue', 'try the other file'), 'User decision: try the other file');
});

test('F2: an ask lists only the choices that fit it, and decide refuses the others', () => {
	const p = begin();
	writeFile(p.root, 'a.ts', 'changed\n');
	const asked = nx(p);
	expect(asked, 'next decide continue -');
	expect(asked, 'next decide stop -');
	assert.doesNotMatch(text(asked), /next decide accept/);
	const r = decide(p, 'accept', 'ok');
	assert.equal(r.status, 2);
	expect(r, 'continue, stop');
});

test('F3: a tester RESULT that counts failures with no tagged line is refused', () => {
	const p = begin();
	toTester(p);
	const r = result(
		p,
		'tester',
		tester(
			'## Failures',
			'- tsc: a.ts: TS2322',
			'',
			'RESULT: FAIL (1 caused, 0 unsure, 0 pre-existing)'
		)
	);
	assert.equal(r.status, 1);
	expect(r, 'counts more caused and unsure failures');
});

test('F4: a tester failure at the final check goes to the fix stage', () => {
	const p = begin({ config: MANY_ROUNDS });
	answer(p, toReview(p), blockingFor);
	result(p, 'implementer-fix', impl());
	nx(p);
	result(p, 'tester', FAIL);
	expect(nx(p), 'implementer-fix');
	assert.equal(wc(p, ['state', 'get', 'stage']).stdout.trim(), 'fix');
});

test('F6: a bug T1 round needs no Root cause when the run has one', () => {
	const p = begin({ plan: BUG });
	nx(p);
	wc(p, ['state', 'set', 'cause={"status":"confirmed","evidence":"a.ts:1"}']);
	assert.equal(result(p, 'implementer-T1', impl()).status, 0);
});

test('F7: a branch ticket that differs from the ticket of the plan makes preflight ask', () => {
	const config = {
		...CONFIG,
		pr: { titleFormat: '{summary}: {ticket}', ticketPattern: 'PROJ-[0-9]+' },
	};
	const p = createProject({ config, files: { 'a.ts': '', 'runner.sh': RUNNER } });
	git(p.root, ['checkout', '-q', '-b', 'PROJ-1-work']);
	wc(p, ['state', 'start', '--plan', '-'], `${plan()}\nTicket: PROJ-2\n`);
	const r = nx(p);
	expect(r, 'ACTION: ask');
	expect(r, 'PROJ-1');
	expect(r, 'PROJ-2');
});

test('F8: next after the report shows the path of the details', () => {
	const p = begin();
	answer(p, toReview(p), cleanFor);
	const r = nx(p);
	expect(r, 'ACTION: none');
	expect(r, 'report.md');
});

test('A21: the feature-workflow SKILL is short and names next, result and next decide', () => {
	const skill = readFileSync(join(PLUGIN, 'skills/feature-workflow/SKILL.md'), 'utf8');
	const words = skill.split(/\s+/).filter(Boolean).length;
	assert.ok(words <= 800, `Expect: 800 words or fewer, now ${words}`);
	for (const phrase of ['next', 'result', 'next decide']) assert.ok(skill.includes(phrase), phrase);
	assert.ok(!skill.includes('state round'), 'Expect: no state round in the SKILL (800 words)');
	for (const agent of ['implementer', 'tester', 'reviewer', 'simplifier']) {
		const file = readFileSync(join(PLUGIN, `agents/${agent}.md`), 'utf8');
		assert.ok(file.includes('node "<wc>" result'), `Expect: result in ${agent}.md (800 words)`);
	}
});

test('A22: next without a config exits 3 with no config; the SKILL keeps the steps for it', () => {
	const r = nx(createProject());
	expect(r, 'no config');
	assert.equal(r.status, 3);
	const skill = readFileSync(join(PLUGIN, 'skills/feature-workflow/SKILL.md'), 'utf8');
	assert.match(skill, /no config|without a config/i);
});

test('A23: in a workspace, the state is in the first repo and the prompt names git -C', () => {
	const unit = { checks: [{ kind: 'test', run: 'true' }] };
	const p = createWorkspace({
		config: { version: 1, units: { a: { dir: 'a', ...unit }, b: { dir: 'b', ...unit } } },
		repos: { a: { 'a.ts': '' }, b: { 'b.ts': '' } },
	});
	const env = { STUB_DIR: join(p.sandbox, 'out') };
	const run = (args, input = '') => runScript('wc.mjs', args, { root: p.root, input, env });
	const start = run(
		['state', 'start', '--plan', '-'],
		plan().replace('## Tests first\n', '## Tests first\nUnit: a\n')
	);
	assert.equal(start.status, 0, text(start));
	const r = run(['next']);
	expect(r, 'git -C');
	assert.match(text(r), /git -C \S*a\b/);
	assert.match(text(r), /git -C \S*b\b/);
	assert.equal(run(['state', 'get', 'phase']).status, 0);
	assert.ok(existsSync(join(p.root, 'a', '.git', 'workflow-core')));
});

test('A24: the SessionStart message of an open run names wc.mjs next', () => {
	const p = begin();
	const r = runScript('session-start.mjs', [], { root: p.root });
	expect(r, 'wc.mjs next');
});
