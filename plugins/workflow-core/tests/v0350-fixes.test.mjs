import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, test } from 'node:test';
import { loadConfig } from '../scripts/lib/config.mjs';
import { itemsOf } from '../scripts/lib/items.mjs';
import { redHolds } from '../scripts/lib/red.mjs';
import { buildReport } from '../scripts/lib/report.mjs';
import { projectState, readRun, recordReview } from '../scripts/lib/runstate.mjs';
import { say } from '../scripts/lib/say.mjs';
import { missingStepFiles } from '../scripts/lib/step-files.mjs';
import {
	cleanup,
	createProject,
	git,
	modelOf,
	plan,
	runOf,
	results,
	runScript,
	start,
	stubOutput,
	wc,
	writeFile,
} from './helpers.mjs';
import {
	answer,
	begin,
	cleanFor,
	CONFIG,
	decide,
	finishCode,
	GREEN,
	impl,
	isReviewer,
	ITEM_PLAN,
	itemImpl,
	names,
	nx,
	RED,
	result,
	text,
	toCode,
	toItemAsk,
} from './next-helpers.mjs';

after(cleanup);

// The Expect text goes into the message of each assertion of a test.
const ok = (r, cond, expect) => assert.ok(cond, `Expect: ${expect}\n${text(r)}`);

// A fake jest: it logs its dir and arguments as one JSON line to $FAKE_LOG, copies the fixture
// $FAKE_JSON to the --outputFile path and fails when the fixture has a failed test.
const BIN = `#!/usr/bin/env node
const fs = require('fs');
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ args: process.argv.slice(2) }) + '\\n');
const out = process.argv.find(a => a.startsWith('--outputFile='));
if (!out || !process.env.FAKE_JSON) process.exit(1);
fs.copyFileSync(process.env.FAKE_JSON, out.slice('--outputFile='.length));
const json = JSON.parse(fs.readFileSync(process.env.FAKE_JSON, 'utf8'));
process.exit(json.testResults.some(s => s.assertionResults.some(a => a.status === 'failed')) ? 1 : 0);
`;
const JEST = "./node_modules/.bin/jest --config jest.unit.config.js -t '^{id} '";

const LINES = '- A1 Expect: boom\n- A2 (holds)\n- A3 (holds)';
const jestRed = a1 => {
	const lines = LINES;
	const assertions = [
		a1,
		{ fullName: 'A2 column: x', status: 'passed', failureMessages: [] },
		{ fullName: 'A3 column: x', status: 'passed', failureMessages: [] },
	];
	const p = start(
		plan({ tests: false, extra: `## Tests first\nUnit: app\nCommand: \`${JEST}\`\n${lines}` })
	);
	const bin = join(p.root, 'node_modules', '.bin');
	mkdirSync(bin, { recursive: true });
	writeFileSync(join(bin, 'jest'), BIN);
	chmodSync(join(bin, 'jest'), 0o755);
	const file = join(p.sandbox, 'fx.json');
	const suite = {
		name: join(p.realRoot, 'tests', 'a.test.mjs'),
		status: 'failed',
		message: '',
		assertionResults: assertions,
	};
	writeFileSync(file, JSON.stringify({ testResults: [suite] }));
	const r = runScript('wc.mjs', ['red'], {
		root: p.root,
		env: { FAKE_LOG: p.log, FAKE_JSON: file },
	});
	const calls = existsSync(p.log)
		? readFileSync(p.log, 'utf8')
				.split('\n')
				.filter(Boolean)
				.map(l => JSON.parse(l))
		: [];
	return { r, calls };
};
const failed = (fullName, message) => ({ fullName, status: 'failed', failureMessages: [message] });

describe('v0.35.0 fixes', () => {
	test('A1 the outer config owns the run of a nested git repo', () => {
		const p = begin();
		const inner = { ...CONFIG, models: { implementer: 'haiku', tester: 'haiku' } };
		writeFile(p.root, 'sub/.claude/workflow.config.json', `${JSON.stringify(inner)}\n`);
		const sub = join(p.root, 'sub');
		git(sub, ['init', '-q', '-b', 'main']);
		const r = runScript('wc.mjs', ['get', 'models.implementer'], { root: sub });
		ok(r, r.status === 0 && r.stdout.trim() === 'sonnet', 'the outer config owns the run');
	});

	test('A2 an unknown repo key is skipped', () => {
		const p = begin({ plan: ITEM_PLAN });
		const [item] = itemsOf(ITEM_PLAN);
		assert.doesNotThrow(
			() => missingStepFiles(modelOf(p), item, { gone: 'deadbeef' }),
			'Expect: an unknown repo key is skipped'
		);
	});

	test('A3 a tests report needs no Item summary', () => {
		const p = begin({ plan: ITEM_PLAN });
		nx(p);
		const r = result(p, 'implementer-I1', impl());
		ok(r, r.status === 0, 'a tests report needs no Item summary');
	});

	test('A4 with no open run and a broken parent config the inner config is used', () => {
		const p = createProject({ config: CONFIG });
		writeFile(join(p.root, '..'), '.claude/workflow.config.json', '{ broken\n');
		const inner = { ...CONFIG, models: { implementer: 'haiku', tester: 'haiku' } };
		writeFile(p.root, 'sub/.claude/workflow.config.json', `${JSON.stringify(inner)}\n`);
		const r = runScript('wc.mjs', ['get', 'models.implementer'], { root: join(p.root, 'sub') });
		ok(r, r.status === 0 && r.stdout.trim() === 'haiku', 'the inner config is used');
	});

	test('A5 a long point passes', () => {
		const long = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ');
		const r = say('report', { points: [long] });
		assert.deepEqual(r.issues, [], 'Expect: a long point passes');
	});

	test('A6 a replaced finding is not listed', () => {
		const p = begin({ plan: ITEM_PLAN });
		nx(p);
		const model = modelOf(p);
		const dir = projectState(model);
		const finding = summary => ({
			id: 'reviewer F1',
			severity: 'should-fix',
			category: 'correctness',
			path: 'a.ts:1',
			summary,
		});
		// A finding that went to the fix is replaced by the next pass.
		recordReview(dir, [{ ...finding('the old problem'), sent: true }], 3);
		recordReview(dir, [finding('the new problem')], 3);
		buildReport({ model, plan: ITEM_PLAN, config: loadConfig(p.root), dir }, readRun(dir), 'PASS');
		const details = readFileSync(join(dir, 'report.md'), 'utf8');
		assert.ok(
			details.includes('the new problem') && !details.includes('the old problem'),
			`Expect: a replaced finding is not listed\n${details}`
		);
	});

	test('A7 another heading ends the section', () => {
		const p = begin();
		nx(p);
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
		results(p, RED);
		const r = result(
			p,
			'implementer',
			`${impl()}\n**Files changed**\n- a.ts\n\n# Notes\nextra text\n`
		);
		const { uncertainties } = runOf(p).results.implementer;
		ok(
			r,
			r.status === 0 && !uncertainties.includes('a.ts') && !uncertainties.includes('extra text'),
			'another heading ends the section'
		);
	});

	test('A8 the steps of a done item are done', () => {
		const withSteps = ITEM_PLAN.replace(
			'Files: `tests/a.test.mjs` (new), `a.ts`',
			'Files: `tests/a.test.mjs` (new), `a.ts`\nSteps:\n- S1 write the tests'
		);
		const p = begin({ plan: withSteps });
		const r = toItemAsk(p, cleanFor);
		ok(r, (runOf(p).steps ?? []).includes('S1'), 'the steps of a done item are done');
	});

	test('A9 the batch run has no name filter', () => {
		const { r, calls } = jestRed(failed('A1 column: x', 'boom'));
		ok(r, calls.length === 1, 'the batch run has no name filter: one jest run');
		const { args } = calls[0];
		ok(
			r,
			!args.includes('-t') && !args.some(a => a.includes('{id}') || a.includes('(A1')),
			`the batch run has no name filter: ${args.join(' ')}`
		);
		ok(r, args.includes('tests/a.test.mjs'), 'the batch run has the spec file');
	});

	test('A10 the ID matches inside the full name', () => {
		const { r } = jestRed(failed('quota A1 over-quota request is rejected', 'boom'));
		ok(r, /^RED: red\n/.test(r.stdout), 'the ID matches inside the full name');
	});

	test('A11 (holds) a failure without the Expect text is red with a warning', () => {
		const { r } = jestRed(failed('A1 column: x', 'other'));
		ok(r, /^RED: red\n/.test(r.stdout), 'red with a warning');
		ok(r, /warning: the failure does not contain the Expect text: boom/.test(r.stdout), 'warning');
	});

	test('A12 (holds) a runner with no count and no Expect text is not red', () => {
		const p = start();
		results(p, { A1: ['something else', 1], A2: ['bang failed', 1], A3: ['ok', 0] });
		const r = runScript('wc.mjs', ['red'], {
			root: p.root,
			env: { STUB_DIR: join(p.sandbox, 'out') },
		});
		ok(r, /A1: the output does not contain the Expect text: boom/.test(r.stdout), 'not red');
	});
	test('A13 red checks again in the tests stage', () => {
		const p = begin();
		nx(p);
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
		results(p, RED);
		wc(p, ['red'], '');
		const first = runOf(p).red.files;
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\nmore\n');
		const r = wc(p, ['red'], '');
		ok(r, /^RED: red\n/.test(r.stdout), 'red checks again in the tests stage: RED: red');
		ok(r, runOf(p).red.files.join() !== first.join(), 'the new red replaces the old one');
	});

	test('A14 next uses the recorded red', () => {
		const p = begin();
		nx(p);
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
		results(p, RED);
		wc(p, ['red'], '');
		assert.ok(
			redHolds(modelOf(p), runOf(p)),
			'Expect: next uses the recorded red: holds after red'
		);
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\nmore\n');
		assert.ok(!redHolds(modelOf(p), runOf(p)), 'Expect: a changed test file breaks the red');
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
		rmSync(join(p.sandbox, 'out'), { recursive: true, force: true });
		result(p, 'implementer', impl());
		const r = nx(p);
		ok(r, text(r).includes('Now write the code'), 'next uses the recorded red: no test ran');
		ok(r, !runOf(p).freeTries, 'next uses the recorded red: no free try');
	});

	test('A15 no test ran is not a round', () => {
		const p = begin();
		nx(p);
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
		const none = ['ℹ tests 0\n', 0];
		results(p, { A1: none, A2: none, A3: none });
		for (const tries of [1, 2]) {
			result(p, 'implementer', impl());
			const r = nx(p);
			const run = runOf(p);
			ok(
				r,
				run.freeTries === tries && !run.round && /no test ran/.test(text(r)),
				`no test ran is not a round: try ${tries}`
			);
		}
		result(p, 'implementer', impl());
		const r = nx(p);
		ok(r, runOf(p).round === 1, 'the third no test ran is a round');
	});

	test('A16 the prompt tells the implementer to run red', () => {
		const p = begin();
		const r = nx(p);
		ok(
			r,
			/node "[^"]+" red`/.test(text(r)) && !/`next` runs `red`/.test(text(r)),
			'the prompt tells the implementer to run red'
		);
	});

	test('A17 green uses the passed check', () => {
		const p = begin();
		toCode(p);
		finishCode(p);
		// The test check passed: the tests of the unit do not run again, so this failing run is not read.
		stubOutput(p, 'A1', 'AssertionError: boom', 1);
		const r = nx(p);
		ok(r, names(r).some(isReviewer), 'green uses the passed check: the review starts');
		ok(r, runOf(p).red.status === 'green', 'green uses the passed check: red is green');
	});

	test('A18 (holds) without a passed test check green runs the tests', () => {
		const lint = { ...CONFIG, app: { checks: [{ kind: 'lint', run: 'true' }] } };
		const p = begin({ config: lint });
		toCode(p);
		finishCode(p);
		stubOutput(p, 'A1', 'AssertionError: boom', 1);
		const r = nx(p);
		ok(r, runOf(p).red.status === 'still-failing', 'green runs the tests: A1 still fails');
		ok(r, !names(r).some(isReviewer), 'green runs the tests: no review');
	});

	test('A19 the prompt names the sandbox', () => {
		const hidden = [
			' FAIL  tests/a.test.mjs [ tests/a.test.mjs ]',
			"Error: Cannot find module './lib/ReactPropTypesSecret'",
			'Require stack:',
			'- /p/ui/node_modules/prop-types/index.js',
			'',
		].join('\n');
		const p = begin({ plan: ITEM_PLAN });
		nx(p);
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
		results(p, { A1: RED.A1, A2: RED.A2 });
		result(p, 'implementer-I1', itemImpl());
		nx(p);
		writeFile(p.root, 'a.ts', 'export const x = 1;\n');
		results(p, { A1: GREEN.A1, A2: GREEN.A2 });
		stubOutput(p, 't', hidden, 1);
		result(p, 'implementer-I1', itemImpl());
		nx(p);
		decide(p, 'continue', 'run it again');
		stubOutput(p, 't', '', 0);
		const r = answer(p, decide(p, 'continue', 'allowed the file'), cleanFor);
		ok(
			r,
			/The tests of `app` cannot load in the sandbox \(.+\)\. Run `red` in the sandbox\. If `red` cannot load, say so in your report: `next` runs `red` outside the sandbox\./.test(
				text(r)
			),
			'the prompt names the sandbox'
		);
	});

	test('A20 the planner gives 3 or 4 criteria and allows the ID anywhere in the test name', () => {
		const planner = readFileSync(
			join(dirname(fileURLToPath(import.meta.url)), '..', 'agents', 'planner.md'),
			'utf8'
		);
		assert.match(planner, /3 or 4 criteria/, 'Expect: the planner gives 3 or 4 criteria');
		assert.match(
			planner,
			/anywhere in the full test name/,
			'the ID can be anywhere in the full test name'
		);
	});
});
