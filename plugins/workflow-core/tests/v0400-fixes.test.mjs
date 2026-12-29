import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { estimateOf } from '../scripts/lib/report.mjs';
import { parseSpec, readSpec, writeSpec } from '../scripts/lib/spec.mjs';
import { agentUsage } from '../scripts/lib/usage.mjs';
import {
	APP,
	cleanup,
	createProject,
	git,
	patchRun,
	plan,
	results,
	RUNNER,
	runOf,
	runScript,
	wc,
	writeFile,
} from './helpers.mjs';
import {
	answer,
	begin,
	CLEAN,
	cleanFor,
	CONFIG,
	decide,
	FEW_ROUNDS,
	finishCode,
	impl,
	isReviewer,
	ITEM_PLAN,
	itemImpl,
	MANY_ROUNDS,
	names,
	nx,
	RED,
	result,
	review,
	shouldFor,
	text,
	toCode,
	toI2Review,
	toReview,
} from './next-helpers.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(HERE, '..');
const read = path => readFileSync(join(PLUGIN, path), 'utf8');
const temps = [];
const tempDir = () => {
	const dir = mkdtempSync(join(tmpdir(), 'wc-0400-'));
	temps.push(dir);
	return dir;
};

after(() => {
	cleanup();
	for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

// The Expect text goes into the message of each assertion of a test.
const must = (cond, want, out) =>
	assert.ok(cond, `Expect: ${want}\n${typeof out === 'object' ? text(out) : (out ?? '')}`);

const BASE = name => name.replace(/-[0-9a-f]{4}(-\d+)?$/, '');
const finding = (id, summary) =>
	`- ${id} [correctness] a.ts:1 — ${summary} — a call fails — fix it`;
const report = ({ blocking = [], should = [] }) =>
	review(
		blocking.join('\n') || 'none',
		blocking.length ? `REVIEW: BLOCKING (${blocking.length})` : 'REVIEW: CLEAN'
	).replace('## Should fix\nnone', `## Should fix\n${should.join('\n') || 'none'}`);
const onlyGeneral = body => name => (isReviewer(name) ? body : CLEAN);
const BLOCKING = report({ blocking: [finding('B1', 'it breaks')] });

// The start block of each reviewer in the output of `next`, with its full prompt: base name → text.
function reviewerPrompts(out) {
	const blocks = out.stdout.split(/^(?=AGENT: )/m).filter(b => b.startsWith('AGENT: '));
	return Object.fromEntries(
		blocks.map(block => [
			BASE(block.match(/^NAME: (\S+)/m)[1]),
			text({ stdout: block, stderr: '' }),
		])
	);
}

const DIFF = /git -C (\S+) diff ([0-9a-f]{40}) ([0-9a-f]{40})/;

// Runs the last actions of a run until the report. Returns the output of the report action.
function toReport(p, out) {
	let current = out;
	for (const name of names(current)) {
		if (name.startsWith('curator')) {
			result(p, name, '## Ops\nnone\n');
			current = nx(p);
		}
	}
	return current;
}

// I1 has its tests and its code. Returns the output of the next action (the reviewers of I1).
function itemReview(p) {
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, { A1: RED.A1, A2: RED.A2 });
	result(p, 'implementer-I1', itemImpl());
	nx(p);
	writeFile(p.root, 'a.ts', 'export const x = 1;\n');
	writeFile(p.root, 'new.ts', 'export const added = 1;\n');
	results(p, { A1: ['ok', 0], A2: ['ok', 0] });
	result(p, 'implementer-I1', itemImpl());
	return nx(p);
}

function toI1Review(p) {
	nx(p);
	return itemReview(p);
}

// The fix agent gives its result with a change of `file`. Returns the output of the next action.
function fix(p, name, file = 'a.ts', content = 'export const fixed = 1;\n') {
	writeFile(p.root, file, content);
	result(p, name, itemImpl());
	return nx(p);
}

test('A1: the next review has the decision of the user on a wrong finding', () => {
	const want = 'the reviewer prompt has the decision of the user';
	const p = begin({ config: MANY_ROUNDS });
	answer(p, toReview(p), onlyGeneral(BLOCKING));
	result(p, 'implementer-fix', impl('Stop: wrong finding — reviewer B1 — a.ts:1 checks the input'));
	nx(p);
	decide(p, 'continue', 'skip it, by design');
	result(p, 'implementer-fix', impl());
	const next = nx(p);
	const prompt = reviewerPrompts(next).reviewer ?? '';
	must(prompt.includes('skip it, by design'), want, next);
	must(prompt.includes('it breaks'), want, next);
	must(prompt.includes('new evidence'), want, next);
});

test('A2: the first pass of an item has a diff between two commits', () => {
	const want = 'the first pass has a diff between two commits';
	const p = begin({ plan: ITEM_PLAN });
	writeFile(p.root, 'old.txt', 'before the item\n');
	nx(p);
	decide(p, 'continue', 'go on');
	const out = itemReview(p);
	const diff = text(out).match(DIFF);
	must(diff, want, out);
	const changes = git(diff[1], ['diff', '--name-status', diff[2], diff[3]]);
	must(/^A\tnew\.ts$/m.test(changes), want, changes);
	must(!changes.includes('old.txt'), want, changes);
});

test('A3: the second pass has only the diff of the fix', () => {
	const want = 'the second pass has only the diff of the fix';
	const p = begin({ plan: ITEM_PLAN, config: MANY_ROUNDS });
	const first = toI1Review(p);
	const one = text(first).match(DIFF);
	must(one, want, first);
	answer(p, first, onlyGeneral(BLOCKING));
	const second = fix(p, 'implementer-I1');
	const prompt = reviewerPrompts(second).reviewer ?? '';
	const two = prompt.match(DIFF);
	must(two && two[2] === one[3], want, second);
	must(/only the fix/i.test(prompt), want, second);
	must(
		prompt.split('\n').some(l => /pass 1/i.test(l) && l.includes('it breaks')),
		want,
		second
	);
	answer(p, second, cleanFor);
	writeFile(p.root, 'tests/b.test.mjs', 'the tests\n');
	results(p, { A3: ['AssertionError: boom', 1] });
	result(p, 'implementer-I2', itemImpl('none'));
	nx(p);
	writeFile(p.root, 'a.ts', 'export const y = 2;\n');
	results(p, { A3: ['ok', 0] });
	result(p, 'implementer-I2', itemImpl('none'));
	const next = nx(p);
	const three = text(next).match(DIFF);
	const start = Object.values(runOf(p).items[1].start)[0];
	must(three && three[2] === start, want, next);
});

test('A4: a later pass starts only the reviewers that the fix concerns', () => {
	const want = 'only the reviewers of the fix start';
	const secondPass = (reportOf, file) => {
		const p = begin({ config: MANY_ROUNDS });
		answer(p, toReview(p), reportOf);
		writeFile(p.root, file, 'export const fixed = 1;\n');
		result(p, 'implementer-fix', impl());
		const out = nx(p);
		return { out, started: names(out).map(BASE).sort().join() };
	};
	const other = secondPass(onlyGeneral(BLOCKING), 'b.ts');
	must(other.started === 'reviewer', want, other.out);
	const own = secondPass(onlyGeneral(BLOCKING), 'a.ts');
	must(own.started === 'reviewer,style', want, own.out);
	const finder = secondPass(name => (isReviewer(name) ? CLEAN : BLOCKING), 'b.ts');
	must(finder.started === 'reviewer,style', want, finder.out);
});

test('A5: the fix of should-fix findings is offered one time for each item', () => {
	const want = 'the fix is offered one time for each item';
	const p = begin({ plan: ITEM_PLAN, config: MANY_ROUNDS });
	answer(p, toI1Review(p), shouldFor);
	decide(p, 'fix', 'fix it');
	const second = fix(p, 'implementer-I1');
	const next = answer(p, second, shouldFor);
	must(!text(next).includes('ACTION: ask'), want, next);
	must(
		names(next).some(n => n.startsWith('implementer-I2')),
		want,
		next
	);
	const events = runOf(p).events.filter(e => e.type !== 'ask' && e.type !== 'note');
	must(
		events.some(e => /\b1\b[^;]*finding/i.test(e.text)),
		want,
		events.map(e => `${e.type}: ${e.text}`).join('\n')
	);
});

test('A6: the report keeps the skipped and the open should-fix findings', () => {
	const want = 'the report keeps the open should-fix findings';
	const detailsOf = out => readFileSync(text(out).match(/Details: (.+)/)[1], 'utf8');
	const shouldSection = out =>
		detailsOf(out).match(/## Should fix\n\n([\s\S]*?)(?=\n## )/)?.[1] ?? '';

	const p = begin({ plan: ITEM_PLAN, config: MANY_ROUNDS });
	answer(p, toI1Review(p), onlyGeneral(report({ should: [finding('F1', 'skipped one')] })));
	decide(p, 'continue', 'skip it');
	writeFile(p.root, 'tests/b.test.mjs', 'the tests\n');
	results(p, { A3: ['AssertionError: boom', 1] });
	result(p, 'implementer-I2', itemImpl('none'));
	nx(p);
	writeFile(p.root, 'a.ts', 'export const y = 2;\n');
	results(p, { A1: ['ok', 0], A2: ['ok', 0], A3: ['ok', 0] });
	result(p, 'implementer-I2', itemImpl('none'));
	answer(
		p,
		nx(p),
		onlyGeneral(
			report({ blocking: [finding('B1', 'it breaks')], should: [finding('F2', 'left open')] })
		)
	);
	const out = toReport(p, answer(p, fix(p, 'implementer-I2'), cleanFor));
	const open = shouldSection(out);
	must(open.includes('left open'), want, open);
	must(open.includes('skipped one'), want, open);
	must(
		open.split('\n').every(l => !l.startsWith('- ') || /pass \d/i.test(l)),
		want,
		open
	);

	const q = begin({ plan: ITEM_PLAN, config: MANY_ROUNDS });
	answer(q, toI1Review(q), onlyGeneral(report({ should: [finding('F1', 'fixed one')] })));
	decide(q, 'fix', 'fix it');
	answer(q, fix(q, 'implementer-I1'), cleanFor);
	writeFile(q.root, 'tests/b.test.mjs', 'the tests\n');
	results(q, { A3: ['AssertionError: boom', 1] });
	result(q, 'implementer-I2', itemImpl('none'));
	nx(q);
	writeFile(q.root, 'a.ts', 'export const y = 2;\n');
	results(q, { A3: ['ok', 0] });
	result(q, 'implementer-I2', itemImpl('none'));
	const done = toReport(q, answer(q, nx(q), cleanFor));
	must(!shouldSection(done).includes('fixed one'), want, shouldSection(done));
});

test('A6: a finding that the user skips at the fix stays open', () => {
	const want = 'the report keeps the open should-fix findings';
	const p = begin({ plan: ITEM_PLAN, config: MANY_ROUNDS });
	const one = report({
		blocking: [finding('B1', 'it breaks')],
		should: [finding('F1', 'the old one')],
	});
	answer(p, toI1Review(p), onlyGeneral(one));
	const two = report({ should: [finding('F1', 'the new one')] });
	answer(p, fix(p, 'implementer-I1'), onlyGeneral(two));
	decide(p, 'fix', 'fix both');
	const stop = 'Stop: wrong finding — reviewer F1 (pass 1) — a.ts:1 is by design';
	result(p, 'implementer-I1', itemImpl(undefined, stop));
	nx(p);
	decide(p, 'continue', 'skip it');
	const third = fix(p, 'implementer-I1', 'a.ts', 'export const again = 1;\n');
	const prompt = reviewerPrompts(third).reviewer ?? '';
	const [sent, rest = ''] = prompt.split('The open should-fix findings.');
	const [open, decided = ''] = rest.split('The decisions of the user');
	const skip = decided.split('The words of the user: skip it')[1] ?? '';
	must(sent.includes('the new one') && !sent.includes('the old one'), want, third);
	must(open.includes('the old one') && !open.includes('the new one'), want, third);
	must(skip.includes('the old one') && !skip.includes('the new one'), want, third);
	answer(p, third, cleanFor);
	result(p, 'implementer-I2', itemImpl('none', 'Stop: plan change — end the run here'));
	nx(p);
	const out = toReport(p, decide(p, 'stop', 'end it'));
	const details = readFileSync(text(out).match(/Details: (.+)/)[1], 'utf8');
	const should = details.match(/## Should fix\n\n([\s\S]*?)(?=\n## )/)[1];
	must(should.includes('the old one') && !should.includes('the new one'), want, should);
});

test('A7: each reviewer prompt has the severity rule', () => {
	const want = 'each reviewer prompt has the severity rule';
	const out = toReview(begin());
	const prompts = reviewerPrompts(out);
	for (const name of ['reviewer', 'style']) {
		must(/lost data/i.test(prompts[name] ?? ''), want, out);
		must(/never should-fix/i.test(prompts[name]), want, out);
	}
});

test('A8: a skipped script duplicate does not block again', () => {
	const want = 'a skipped duplicate does not block again';
	const body =
		'function total(items) {\n\tlet sum = 0;\n\tfor (const item of items) {\n\t\tsum += item.price;\n\t}\n\treturn sum;\n}\n';
	const p = createProject({
		config: MANY_ROUNDS,
		files: {
			'a.ts': '',
			'other.ts': body,
			'runner.sh': RUNNER,
			'check.sh': 'exit 0\n',
		},
	});
	wc(p, ['state', 'start', '--plan', '-'], plan());
	wc(p, ['next'], '');
	toCode(p);
	finishCode(p);
	writeFile(p.root, 'a.ts', body);
	const first = answer(p, nx(p), cleanFor);
	must(text(first).includes('implementer-fix'), want, first);
	result(p, 'implementer-fix', impl('Stop: wrong finding — script D1 — the copy is by design'));
	nx(p);
	decide(p, 'continue', 'keep the copy');
	// The fix moves the lines of both functions.
	writeFile(p.root, 'a.ts', `// a new line\n${body}`);
	writeFile(p.root, 'other.ts', `// a new line\n${body}`);
	result(p, 'implementer-fix', impl());
	const second = answer(p, nx(p), cleanFor);
	must(!text(second).includes('implementer-fix'), want, second);
});

test('A9: the reviewer prompt has the lessons of the unit', () => {
	const want = 'the reviewer prompt has the lessons of the unit';
	const p = begin();
	toCode(p);
	writeFile(
		p.root,
		'.claude/workflow-lessons.md',
		'- [all] lesson one\n- [app] lesson two\n- [web] lesson three\n'
	);
	finishCode(p);
	const out = nx(p);
	const prompt = reviewerPrompts(out).reviewer ?? '';
	must(prompt.includes('lesson one'), want, out);
	must(prompt.includes('lesson two'), want, out);
	must(!prompt.includes('lesson three'), want, out);
});

test('A10: the curator prompt has the lesson text and what the plugin handles', () => {
	const want = 'the curator prompt has the lesson text';
	const p = begin();
	const out = toReview(p);
	writeFile(p.root, '.claude/workflow-lessons.md', '- [all] lesson one\n- [web] lesson three\n');
	patchRun(p, {
		signals: [{ kind: 'stop', text: 'plan change: wrong', at: '2026-12-16T00:00:00.000Z' }],
	});
	const asked = answer(p, out, cleanFor);
	const prompt = text(asked);
	for (const part of ['lesson one', 'lesson three']) must(prompt.includes(part), want, asked);
	for (const re of [/load error/i, /no test ran/i, /\(holds\)/, /Command:/, /Files:/]) {
		must(re.test(prompt), want, asked);
	}
});

test('A11: a free red problem adds no signal', () => {
	const want = 'a free red problem adds no signal';
	const redRun = map => {
		const p = begin();
		nx(p);
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
		results(p, map);
		const r = wc(p, ['red'], '');
		must(r.stdout.includes('RED: not-red'), want, r);
		return (runOf(p).signals ?? []).filter(s => s.kind === 'test');
	};
	const free = redRun({
		A1: ['Error: Cannot find module ./x', 1],
		A2: ['# tests 0\n', 0],
		A3: ['ok', 0],
	});
	must(free.length === 0, want, JSON.stringify(free));
	const early = redRun({ ...RED, A1: ['ok', 0] });
	must(early.length === 1, want, JSON.stringify(early));
});

// --- earlier work in red, with a real `node --test` ---

const REAL = "node --test --test-name-pattern='^{id}\\b'";
const itemsPlan = i2 =>
	[
		'## Interview',
		'Why: the task needs it',
		'Approach: the smallest change',
		'- Q: Which files? — A: a.mjs',
		'## Steps',
		'- S1 write the tests (new)',
		'- S2 edit `a.mjs`',
		'## Reuse map',
		'- none found',
		'## Acceptance criteria',
		...['A1', 'A2', ...i2].map(id => `- ${id} the behavior ${id}`),
		'## Tests first',
		`Command: \`${REAL}\``,
		'- A1 Expect: boom',
		'- A2 Expect: bang',
		...i2.map(id => `- ${id} Expect: boom`),
		'## Out of scope',
		'- nothing',
		'## Size estimate',
		'2 lines',
		'## Items',
		'### I1 — Add parser',
		'Goal: parse the input',
		'Files: `tests/a.test.mjs` (new), `a.mjs`',
		'Criteria: A1, A2',
		'### I2 — Use parser',
		'Goal: use the parser',
		'Files: `tests/b.test.mjs` (new), `a.mjs`',
		`Criteria: ${i2.join(', ')}`,
		'## Execution',
		'Mode: full',
		'Kind: feature',
		'',
	].join('\n');

const suite = lines =>
	["import assert from 'node:assert/strict';", "import test from 'node:test';", ...lines, ''].join(
		'\n'
	);

const A_START = 'export const base = 1;\n';
const A_I1 = `${A_START}export const parse = 1;\nexport const count = 1;\n`;

// I1 is done and reviewed, and the implementer of I2 starts.
function realI2(i2) {
	// The real `node --test` of the project must not report to this runner. Delete the variable only now:
	// at the top of the file, this file would not report its tests to the runner either.
	delete process.env.NODE_TEST_CONTEXT;
	const p = createProject({
		config: CONFIG,
		files: { 'a.mjs': A_START, 'check.sh': 'exit 0\n' },
	});
	wc(p, ['state', 'start', '--plan', '-'], itemsPlan(i2));
	wc(p, ['next'], '');
	nx(p);
	writeFile(
		p.root,
		'tests/a.test.mjs',
		suite([
			"import * as a from '../a.mjs';",
			"test('A1: parses', () => assert.ok(a.parse, 'boom'));",
			"test('A2: counts', () => assert.ok(a.count, 'bang'));",
		])
	);
	result(p, 'implementer-I1', itemImpl());
	nx(p);
	writeFile(p.root, 'a.mjs', A_I1);
	result(p, 'implementer-I1', itemImpl());
	answer(p, nx(p), cleanFor);
	return p;
}

test('A12: red accepts a criterion that an earlier item made true', () => {
	const want = 'red accepts the work of an earlier item';
	const p = realI2(['A3']);
	writeFile(
		p.root,
		'tests/b.test.mjs',
		suite([
			"import * as a from '../a.mjs';",
			"test('A3: uses parse', () => assert.ok(a.parse, 'boom'));",
		])
	);
	result(p, 'implementer-I2', itemImpl('none'));
	const red = wc(p, ['red'], '');
	must(/RED: red/.test(red.stdout) && /- A3: .*an earlier step/.test(red.stdout), want, red);
	nx(p);
	writeFile(p.root, 'a.mjs', `${A_I1}export const used = 1;\n`);
	result(p, 'implementer-I2', itemImpl('none'));
	const out = nx(p);
	must(runOf(p).red?.status === 'green', want, out);
});

test('A13: red accepts a criterion that a done step of a replanned item made true', () => {
	const want = 'red accepts the done steps of a replanned item';
	const p = realI2(['A3']);
	writeFile(
		p.root,
		'tests/b.test.mjs',
		suite([
			"test('A3: uses', async () => {",
			"\tconst b = await import('../b.mjs').catch(() => ({}));",
			"\tassert.ok(b.use, 'boom');",
			'});',
		])
	);
	result(p, 'implementer-I2', itemImpl('none'));
	nx(p);
	writeFile(p.root, 'b.mjs', 'export const use = 1;\n');
	result(p, 'implementer-I2', itemImpl('none', 'Stop: plan change — the parser needs more'));
	nx(p);
	decide(p, 'continue', 'replan it');
	const set = wc(
		p,
		['item', 'I2', '--set', '-'],
		'# I2 — Use parser\nGoal: use the parser\nFiles: `tests/b.test.mjs`, `b.mjs`\nCriteria:\n- A3 Expect: use\n'
	);
	must(set.status === 0, want, set);
	nx(p);
	const red = wc(p, ['red'], '');
	must(/RED: red/.test(red.stdout) && /- A3: .*an earlier step/.test(red.stdout), want, red);
});

test('A14: red refuses code from the run start and from the tests stage', () => {
	const want = 'red refuses code from the tests stage';
	const p = realI2(['A3', 'A4', 'A5']);
	writeFile(p.root, 'a.mjs', `${A_I1}export const early = 1;\n`);
	writeFile(
		p.root,
		'tests/b.test.mjs',
		suite([
			"import * as a from '../a.mjs';",
			"test('A3: uses parse', () => assert.ok(a.parse, 'boom'));",
			"test('A4: has the base', () => assert.ok(a.base, 'boom'));",
			"test('A5: has the early code', () => assert.ok(a.early, 'boom'));",
		])
	);
	const red = wc(p, ['red'], '');
	must(
		/RED: not-red/.test(red.stdout) &&
			/- A3: .*an earlier step/.test(red.stdout) &&
			/- A4: the test passes before the code/.test(red.stdout) &&
			/- A5: the test passes before the code/.test(red.stdout),
		want,
		red
	);
});

// --- (holds) tests ---

// The tests are written, and the (holds) test A3 fails.
function failingHolds() {
	const p = begin();
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, { ...RED, A3: ['AssertionError: not yet', 1] });
	result(p, 'implementer', impl());
	return p;
}

// The free try is used: returns the project at the holds ask, and the output of the ask.
function atHoldsAsk() {
	const p = failingHolds();
	nx(p);
	result(p, 'implementer', impl());
	return { p, asked: nx(p) };
}

test('A15: a failing (holds) test asks after one free try', () => {
	const want = 'a failing holds test asks after one free try';
	const p = failingHolds();
	const first = nx(p);
	must(text(first).includes('ACTION: message'), want, first);
	must((runOf(p).round ?? 0) === 0, want, first);
	result(p, 'implementer', impl());
	const second = nx(p);
	must(runOf(p).ask?.kind === 'holds', want, second);
	must(runOf(p).ask.question.includes('A3'), want, second);
});

test('A16: the answer at the holds ask decides', () => {
	const want = 'the answer at the holds ask decides';
	const wrong = atHoldsAsk();
	must(runOf(wrong.p).ask?.kind === 'holds', want, wrong.asked);
	const code = decide(wrong.p, 'continue', 'the mark is wrong');
	must(text(code).includes('ACTION: message') && /write the code/i.test(text(code)), want, code);

	const right = atHoldsAsk();
	const kept = decide(right.p, 'keep', 'the setup is wrong, use a fixture');
	must(text(kept).includes('ACTION: message') && text(kept).includes('use a fixture'), want, kept);
});

test('A17: the load error text names the stub, and the agents have the rules', () => {
	const want = 'add a stub with the real exports';
	const p = begin();
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	results(p, { ...RED, A1: ['Error: Cannot find module ./x', 1] });
	const r = wc(p, ['red'], '');
	// No output in the message: it has the load error text, and `red` reads it as a load error of this test.
	must(r.stdout.includes('add a stub with the real exports'), want);
	const planner = read('agents/planner.md');
	for (const re of [/dirty/i, /full path/i, /unit folder/i, /earlier items/i]) {
		must(re.test(planner), want, `planner.md: ${re}`);
	}
	const implementer = read('agents/implementer.md');
	for (const re of [/stub with the real exports/i, /\(holds\)/]) {
		must(re.test(implementer), want, `implementer.md: ${re}`);
	}
});

// --- the plan check ---

const check = (p, planText) => wc(p, ['plan', 'check', '--plan', '-'], planText);

test('A18: the plan check refuses a command path of the unit folder', () => {
	const want = 'the plan check refuses a command path of the unit folder';
	const p = createProject({
		config: {
			version: 1,
			units: { web: { dir: 'apps/web', checks: [{ kind: 'test', run: 'true' }] } },
		},
		files: { 'a.ts': '', 'apps/web/package.json': '{}' },
	});
	const planWith = command =>
		plan().replace('Command: `sh runner.sh {id}`', `Unit: web\nCommand: \`${command}\``);
	const dir = check(p, planWith('pnpm --dir apps/web test {id}'));
	must(dir.status === 1 && dir.stdout.includes('--dir'), want, dir);
	const path = check(p, planWith('node --test apps/web/tests/a.test.ts {id}'));
	must(path.status === 1 && path.stdout.includes('apps/web/tests/a.test.ts'), want, path);
	const inside = check(p, planWith('node --test tests/a.test.ts {id}'));
	must(inside.status === 0, want, inside);
});

test('A19: the plan check refuses a bare file name of a file in a folder', () => {
	const want = 'the plan check refuses a bare file name';
	const p = createProject({ config: APP, files: { 'a.ts': '', 'app/_layout.tsx': '' } });
	const planWith = files =>
		plan().replace('- S2 edit `a.ts`', `- S2 edit the layout\n  Files: ${files}`);
	const bare = check(p, planWith('`_layout.tsx`'));
	must(bare.status === 1 && bare.stdout.includes('_layout.tsx'), want, bare);
	const root = check(p, planWith('`a.ts`'));
	must(root.status === 0, want, root);
	const marked = check(p, planWith('`_layout.tsx` (new)'));
	must(marked.status === 0, want, marked);
});

test('A20: the report asks to correct the plan text of a replanned item', () => {
	const want = 'the report asks to correct the plan text';
	const reportOf = replanned => {
		const p = begin({ plan: ITEM_PLAN });
		const out = toI2Review(p);
		if (replanned) {
			const items = runOf(p).items.map(i => (i.id === 'I2' ? { ...i, replanned } : i));
			patchRun(p, { items });
		}
		return toReport(p, answer(p, out, cleanFor));
	};
	const changed = reportOf(true);
	must(
		text(changed)
			.split('\n')
			.some(l => /plan file/i.test(l) && /\bI2\b/.test(l)),
		want,
		changed
	);
	const same = reportOf(false);
	must(text(same).includes('ACTION: report') && !/plan file/i.test(text(same)), want, same);
});

test('A21: a queued command does not change the active time', () => {
	const want = 'a queued command does not change the active time';
	const at = time => `2026-01-01T${time}.000Z`;
	const prompt = (time, content) => ({
		type: 'user',
		message: { role: 'user', content },
		timestamp: at(time),
	});
	const reply = (time, id) => ({
		type: 'assistant',
		message: { id, usage: { input_tokens: 1, output_tokens: 1 } },
		timestamp: at(time),
	});
	const file = join(tempDir(), 'agent.jsonl');
	const entries = [
		prompt('10:00:00', 'Run the checks.'),
		reply('10:00:10', 'm1'),
		{ type: 'attachment', attachment: { type: 'queued_command' }, timestamp: at('09:00:00') },
		prompt('11:00:00', 'Go on.'),
		reply('11:00:05', 'm2'),
	];
	writeFileSync(file, entries.map(e => JSON.stringify(e)).join('\n'));
	const { seconds } = agentUsage(file);
	assert.equal(seconds, 15, `Expect: ${want}`);
});

test('A22: the estimate comes from the Size estimate part', () => {
	const planText = [
		'## Interview',
		'- After the size estimate grew to 1,400 lines, the user split 3b',
		'- 3b is a separate plan',
		'## Size estimate',
		'About 1,165 handwritten lines',
		'',
	].join('\n');
	assert.equal(estimateOf(planText), 1165, 'Expect: the estimate comes from its own part');
});

test('A23: a blank line follows each spec heading', () => {
	const want = 'a blank line follows the spec heading';
	const root = tempDir();
	const entries = ['S1', 'S2'].map(sid => ({
		sid,
		title: `behavior ${sid}`,
		file: 'tests/a.test.mjs',
		test: `A1 ${sid}`,
		run: 'r1',
		date: '2026-01-01',
		doubt: undefined,
		source: undefined,
	}));
	writeSpec(root, 'app', entries);
	const body = readSpec(root, 'app');
	must(/^### S1 .*\n\n/m.test(body) && /^### S2 .*\n\n/m.test(body), want, body);
	assert.deepEqual(parseSpec(body), entries, `Expect: ${want}`);
	assert.deepEqual(parseSpec(body.replace(/^(### .*)\n\n/gm, '$1\n')), entries, `Expect: ${want}`);
});

// --- the plan mode hint ---

test('A24: the hook names the skill in plan mode, one time for each session', () => {
	const want = 'the hook names the skill in plan mode';
	const project = () => createProject({ config: APP, files: { 'a.ts': '' } });
	const prompt = (p, fields) =>
		runScript('prompt-hook.mjs', [], {
			root: p.root,
			input: JSON.stringify({
				hook_event_name: 'UserPromptSubmit',
				session_id: 's1',
				prompt: 'add a parser',
				...fields,
			}),
		});
	const p = project();
	const first = prompt(p, { permission_mode: 'plan' });
	const context = first.stdout.trim()
		? JSON.parse(first.stdout).hookSpecificOutput.additionalContext
		: '';
	must(context.includes('workflow-core:feature-workflow'), want, first.stdout + first.stderr);
	const silent = r => must(r.status === 0 && !r.stdout.trim(), want, r.stdout + r.stderr);
	silent(prompt(p, { permission_mode: 'plan' }));
	silent(prompt(project(), { permission_mode: 'default' }));
	silent(prompt(project(), {}));
	silent(prompt(createProject(), { permission_mode: 'plan' }));
	const hooks = JSON.parse(read('hooks/hooks.json')).hooks;
	must(JSON.stringify(hooks.UserPromptSubmit ?? []).includes('prompt-hook.mjs'), want);
});

// --- the review findings F1 to F4 ---

test('A26: the first pass names the dirty files of the task', () => {
	const want = 'the first pass names the dirty files of the task';
	const p = begin();
	writeFile(p.root, 'old.txt', 'before the run\n');
	nx(p);
	decide(p, 'continue', 'yes, part of the task');
	const out = toReview(p);
	const prompt = reviewerPrompts(out).reviewer ?? '';
	const show = prompt.match(/git -C (\S+) show ([0-9a-f]{40})/);
	must(show, want, out);
	must(prompt.includes('old.txt'), want, out);
	must(prompt.includes('yes, part of the task'), want, out);
	const shown = git(show[1], ['show', '--name-status', '--format=', show[2]]);
	must(/^A\told\.txt$/m.test(shown), want, shown);

	const clean = toReview(begin());
	const other = reviewerPrompts(clean).reviewer ?? '';
	must(other && !/git -C \S+ show [0-9a-f]{40}/.test(other), want, clean);
});

test('A27: the prompt tells a skip from a fix', () => {
	const want = 'the prompt tells a skip from a fix';
	const skip = 'The user skipped these findings';
	const sent = 'The user sent these findings to the fix';

	const p = begin({ config: MANY_ROUNDS });
	answer(p, toReview(p), onlyGeneral(BLOCKING));
	result(p, 'implementer-fix', impl('Stop: wrong finding — reviewer B1 — a.ts:1 checks the input'));
	nx(p);
	decide(p, 'continue', 'skip it');
	result(p, 'implementer-fix', impl());
	const skipped = nx(p);
	must((reviewerPrompts(skipped).reviewer ?? '').includes(skip), want, skipped);

	const q = begin({ config: FEW_ROUNDS });
	answer(q, toReview(q), onlyGeneral(BLOCKING));
	const asked = answer(q, fix(q, 'implementer-fix'), onlyGeneral(BLOCKING));
	must(runOf(q).ask?.kind === 'review', want, asked);
	decide(q, 'continue', 'go on');
	const third = fix(q, 'implementer-fix', 'a.ts', 'export const again = 1;\n');
	const prompt = reviewerPrompts(third).reviewer ?? '';
	must(prompt.includes(sent) && !prompt.includes(skip), want, third);
});

test('A28: the plan check refuses only the unit folder', () => {
	const want = 'the plan check refuses only the unit folder';
	const planWith = (unit, command) =>
		plan().replace('Command: `sh runner.sh {id}`', `Unit: ${unit}\nCommand: \`${command}\``);

	const root = createProject({ config: APP, files: { 'a.ts': '' } });
	const tools = check(root, planWith('app', 'pnpm -C tools/x test {id}'));
	must(tools.status === 0, want, tools);

	const p = createProject({
		config: {
			version: 1,
			units: { web: { dir: 'apps/web', checks: [{ kind: 'test', run: 'true' }] } },
		},
		files: { 'a.ts': '', 'apps/web/package.json': '{}' },
	});
	const shared = check(p, planWith('web', 'pnpm -C ../shared test {id}'));
	must(shared.status === 0, want, shared);
	for (const [option, command] of [
		['--dir', 'pnpm --dir apps/web test {id}'],
		['--dir', 'pnpm --dir=apps/web test {id}'],
		['-C', 'pnpm -C ./apps/web test {id}'],
	]) {
		const r = check(p, planWith('web', command));
		must(r.status === 1 && r.stdout.includes(option) && r.stdout.includes('apps/web'), want, r);
	}
});

test('A29: the pass that changes the mode starts each matched reviewer', () => {
	const want = 'the pass that changes the mode starts each matched reviewer';
	const bug = plan({
		mode: 'quick',
		kind: 'bug',
		extra: '## Root cause\nCause: the value is wrong\nEvidence: a.ts:1',
	});
	const p = begin({ plan: bug, config: MANY_ROUNDS });
	const first = toReview(p);
	must(names(first).map(BASE).join() === 'reviewer', want, first);
	const one = text(first).match(DIFF);
	must(one, want, first);
	answer(p, first, onlyGeneral(BLOCKING));
	writeFile(p.root, 'c.ts', 'export const other = 1;\n');
	const second = fix(p, 'implementer-fix', 'b.ts');
	must(names(second).map(BASE).sort().join() === 'reviewer,style', want, second);
	const prompts = reviewerPrompts(second);
	const reference = Object.values(runOf(p).reference)[0];
	must(prompts.style.match(DIFF)?.[2] === reference, want, second);
	must(prompts.reviewer.match(DIFF)?.[2] === one[3], want, second);
});

test('A25: 0.40.0', () => {
	const want = 'version 0.40.0';
	const version = JSON.parse(read('.claude-plugin/plugin.json')).version;
	assert.equal(version, '0.40.0', `Expect: ${want}`);
	const market = JSON.parse(read('../../.claude-plugin/marketplace.json'));
	assert.equal(
		market.plugins.find(x => x.name === 'workflow-core').version,
		'0.40.0',
		`Expect: ${want}`
	);
	const changelog = read('CHANGELOG.md');
	const first = changelog.match(/^## .*$/m)?.[0];
	assert.equal(first, '## 0.40.0 - 2026-12-29', `Expect: ${want}`);
	const entry = changelog.split(/^## /m)[1];
	must(/URL path/i.test(entry), want, entry);
});
