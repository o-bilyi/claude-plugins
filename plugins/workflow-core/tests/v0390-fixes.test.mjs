import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { lintProse } from '../scripts/lib/prose.mjs';
import { renderPlanCheck } from '../scripts/lib/plan.mjs';
import { estimateOf } from '../scripts/lib/report.mjs';
import { agentTotals, metricsFile, readRun } from '../scripts/lib/runstate.mjs';
import { summarize, testerResult } from '../scripts/lib/summary.mjs';
import {
	APP,
	cleanup,
	createProject,
	modelOf,
	patchRun,
	plan,
	results,
	RUNNER,
	runOf,
	runScript,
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
	ITEM_PLAN,
	itemImpl,
	names,
	nx,
	RED,
	result,
	text,
	toReview,
} from './next-helpers.mjs';

after(cleanup);

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(HERE, '..');
const read = path => readFileSync(join(PLUGIN, path), 'utf8');
const stateDir = p => join(p.root, '.git', 'workflow-core');
// The Expect text goes into the message of each assertion of a test.
const ok = (r, cond, want) => assert.ok(cond, `Expect: ${want}\n${text(r)}`);
const CHECK_SH = `[ -f "$STUB_DIR/t.out" ] && cat "$STUB_DIR/t.out"
exit "$(cat "$STUB_DIR/t.code" 2>/dev/null || echo 0)"
`;
const HIDDEN = [
	' FAIL  tests/a.test.mjs [ tests/a.test.mjs ]',
	"Error: Cannot find module './lib/ReactPropTypesSecret'",
	'Require stack:',
	'- /p/ui/node_modules/prop-types/factoryWithTypeCheckers.js',
	'',
].join('\n');

// --- the ExitPlanMode hook ---

const exitPlan = (p, planText) =>
	runScript('plan-hook.mjs', [], {
		root: p.root,
		input: JSON.stringify({
			hook_event_name: 'PreToolUse',
			tool_name: 'ExitPlanMode',
			tool_input: { plan: planText },
		}),
	});
const decision = r => (r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null);
const BAD_PLAN = plan().replace('## Execution', '## Run');
const hookProject = () => createProject({ config: APP, files: { 'a.ts': '' } });

describe('v0.39.0 plan mode', () => {
	test('A1: the hook denies a plan with missing parts', () => {
		const o = decision(exitPlan(hookProject(), BAD_PLAN));
		assert.ok(o, 'Expect: the hook denies a plan with missing parts, but it printed nothing');
		assert.equal(o.permissionDecision, 'deny');
		const reason = o.permissionDecisionReason ?? '';
		assert.ok(reason.includes('no `## Execution` part'), reason);
		assert.ok(reason.includes('workflow-core:feature-workflow'), reason);
		assert.ok(reason.includes('templates/plan.md'), reason);
	});

	test('A2: the hook passes the second call with the same plan', () => {
		const p = hookProject();
		const first = decision(exitPlan(p, BAD_PLAN));
		assert.equal(
			first?.permissionDecision,
			'deny',
			'Expect: the hook denies a plan with missing parts'
		);
		assert.equal(
			exitPlan(p, BAD_PLAN).stdout.trim(),
			'',
			'Expect: the hook passes the second call with the same plan'
		);
		const changed = decision(exitPlan(p, `${BAD_PLAN}\nMore text.\n`));
		assert.equal(changed?.permissionDecision, 'deny', 'a changed plan that fails is denied again');
		assert.equal(exitPlan(p, plan()).stdout.trim(), '', 'a plan that passes gives no output');
		const bare = exitPlan(createProject(), BAD_PLAN);
		assert.equal(bare.stdout.trim(), '', 'a project with no config gives no output');
	});

	test('A3: the template has all plan parts', () => {
		const file = join(PLUGIN, 'templates', 'plan.md');
		assert.ok(existsSync(file), 'Expect: the template has all plan parts: no templates/plan.md');
		const template = readFileSync(file, 'utf8');
		for (const title of [
			'Interview',
			'Steps',
			'Acceptance criteria',
			'Tests first',
			'Reuse map',
			'Out of scope',
			'Size estimate',
			'Execution',
		]) {
			assert.match(template, new RegExp(`^#{1,6}\\s+${title}\\s*$`, 'mi'), `heading ${title}`);
		}
		const failed = renderPlanCheck({
			ok: false,
			problems: ['x'],
			mode: 'full',
			kind: 'feature',
			items: [],
		});
		const next = failed.split('\n').find(l => l.startsWith('NEXT:'));
		assert.ok(
			next?.includes('templates/plan.md'),
			`Expect: the NEXT line has the template\n${next}`
		);
	});
});

// --- config and sandbox ---

describe('v0.39.0 sandbox', () => {
	test('A4: checks.sandbox must be a boolean', () => {
		const good = createProject({ config: { ...APP, checks: { sandbox: false } } });
		const r = wc(good, ['get', 'checks.sandbox']);
		assert.equal(r.status, 0, r.stderr);
		assert.equal(r.stdout.trim(), 'false');
		const bad = createProject({ config: { ...APP, checks: { sandbox: 'no' } } });
		const e = wc(bad, ['get', 'checks.sandbox']);
		assert.equal(e.status, 2, e.stdout);
		assert.ok(e.stderr.includes('checks.sandbox must be a boolean'), e.stderr);
	});

	test('A5: the first next output has a SANDBOX line, and the second has none', () => {
		const p = begin({ config: { ...CONFIG, checks: { sandbox: false } }, clear: false });
		const first = nx(p);
		ok(first, text(first).includes('SANDBOX:'), 'the first next output has a SANDBOX line');
		patchRun(p, { environment: { app: 'a dependency cannot load' } });
		const second = nx(p);
		ok(second, !text(second).includes('SANDBOX:'), 'the second output has no SANDBOX line');
		ok(second, !text(second).includes('with the sandbox off'), 'the implementer runs red in it');
	});

	test('A6: continue sets sandboxOff and offers the config line', () => {
		const p = begin();
		stubOutput(p, 't', HIDDEN, 1);
		const asked = toReview(p);
		ok(asked, text(asked).includes('ACTION: ask'), 'the environment ask');
		const retry = decide(p, 'continue', 'run it again');
		ok(retry, text(retry).includes('ACTION: ask'), 'the second environment ask');
		stubOutput(p, 't', '', 0);
		const again = decide(p, 'continue', 'run it outside');
		assert.equal(runOf(p).sandboxOff, true, 'Expect: continue sets sandboxOff');
		ok(again, text(again).includes('"checks": { "sandbox": false }'), 'the config line');
		ok(again, text(again).includes('agrees'), 'the config line waits for the user');
	});

	test('A7: doctor prints no checks.sandbox key, init has the question', () => {
		const withSignal = config => {
			const p = createProject({ config });
			const file = metricsFile(modelOf(p));
			mkdirSync(dirname(file), { recursive: true });
			const signals = [{ kind: 'env', text: 'app: a dependency cannot load' }];
			writeFileSync(file, `${JSON.stringify({ signals })}\n`);
			return wc(p, ['doctor']);
		};
		const d = withSignal(APP);
		assert.ok(d.stdout.includes('no checks.sandbox key'), `Expect: doctor warns\n${d.stdout}`);
		const set = withSignal({ ...APP, checks: { sandbox: true } });
		assert.ok(!set.stdout.includes('no checks.sandbox key'), set.stdout);
		const init = read('commands/init.md');
		assert.ok(init.includes('checks.sandbox'), 'Expect: init.md has the sandbox question');
	});
});

// --- the plan check ---

describe('v0.39.0 plan check', () => {
	const check = (p, planText) => wc(p, ['plan', 'check', '--plan', '-'], planText);

	test('A8: a missing path on a line with create in a file name does not exist', () => {
		const p = begin();
		const withFiles = plan().replace(
			'- S2 edit `a.ts`',
			'- S2 edit `a.ts`\n  Files: `src/missing.js`, `db/20261217-create-x.js`\n- S3 add `src/other.js` (new)'
		);
		const r = check(p, withFiles);
		assert.equal(r.status, 1, r.stdout + r.stderr);
		assert.ok(
			r.stdout.includes('`src/missing.js` does not exist'),
			`Expect: does not exist\n${r.stdout}`
		);
		assert.ok(!r.stdout.includes('src/other.js'), 'a (new) outside the backticks still marks');
	});

	test('a URL path is not a file, except on a Files: line', () => {
		const p = begin();
		const step = '- S2 edit `a.ts`';
		const url = check(p, plan().replace(step, `${step}, and \`/favicon.ico\` gives 404`));
		assert.equal(url.status, 0, url.stdout + url.stderr);
		const file = check(p, plan().replace(step, `${step}\n  Files: \`/src/missing.js\``));
		assert.equal(file.status, 1, file.stdout + file.stderr);
		assert.ok(file.stdout.includes('`/src/missing.js` does not exist'), file.stdout);
	});

	test('A13: the Size estimate part needs a line count', () => {
		const p = begin();
		const short = check(p, plan().replace('2 lines', '4'));
		assert.equal(short.status, 1, 'Expect: the Size estimate part needs a line count');
		assert.ok(short.stdout.includes('lines'), short.stdout);
		const long = check(p, plan().replace('2 lines', 'about 300 changed lines'));
		assert.equal(long.status, 0, long.stdout + long.stderr);
		assert.equal(estimateOf('## Size estimate\n2 files, about 300 lines\n'), 300);
	});
});

// --- step files ---

describe('v0.39.0 step files', () => {
	const I1_FILES = 'Files: `tests/a.test.mjs` (new), `a.ts`';
	const planWith = stepLine => ITEM_PLAN.replace(I1_FILES, `${I1_FILES}\n${stepLine}`);
	const projectOf = planText => {
		const p = createProject({
			config: CONFIG,
			files: { 'a.ts': '', 'runner.sh': RUNNER, 'check.sh': CHECK_SH, 'src/keep.js': '' },
		});
		wc(p, ['state', 'start', '--plan', '-'], planText);
		wc(p, ['next'], '');
		return p;
	};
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

	test('A9: a step file that does not exist asks the plan question', () => {
		const p = projectOf(planWith('- S7. Add the parser (new). Files: `a.ts`, `src/gone.js`'));
		const r = toAfterCode(p);
		ok(r, text(r).includes('ACTION: ask'), 'a step file that does not exist asks');
		ok(
			r,
			/^QUESTION: .*does not exist/m.test(text(r)),
			'the question says that the file does not exist'
		);
		ok(r, text(r).includes('next decide keep -'), 'the plan kind offers keep');
		ok(r, text(r).includes('src/gone.js'), 'the question names the file');
		assert.equal(runOf(p).round ?? 0, 0, 'no round');
		assert.ok(!runOf(p).events.some(e => e.type === 'round'), 'no round event');
	});

	test('A10 (holds): an existing step file with no change gets a round: Steps not done', () => {
		const p = projectOf(planWith('- S7. Change `src/keep.js`. Files: `a.ts`, `src/keep.js`'));
		const r = toAfterCode(p);
		ok(r, text(r).includes('Steps not done'), 'Steps not done');
		ok(r, text(r).includes('src/keep.js'), 'the file');
	});
});

// --- usage and the report ---

describe('v0.39.0 report', () => {
	const reportOf = (p, fields) => {
		const out = toReview(p);
		for (const name of names(out)) result(p, name, cleanFor());
		patchRun(p, fields(runOf(p)));
		return nx(p);
	};

	test('A11: the hook records the usage of an agent after its result', () => {
		const p = begin();
		toReview(p);
		const dir = join(p.sandbox, 'subagents');
		mkdirSync(dir, { recursive: true });
		for (const id of ['a1', 'a2']) {
			const file = join(dir, `agent-${id}.jsonl`);
			copyFileSync(join(HERE, 'fixtures', 'agent-hook', 'usage.jsonl'), file);
			const r = runScript('agent-hook.mjs', [], {
				root: p.root,
				input: JSON.stringify({
					hook_event_name: 'SubagentStop',
					last_assistant_message: 'Done.',
					agent_id: id,
					agent_type: 'workflow-core:implementer',
					agent_transcript_path: file,
					session_id: 's1',
				}),
			});
			assert.equal(r.status, 0, r.stderr);
		}
		const run = readRun(stateDir(p));
		const keys = Object.keys(run.agents ?? {}).filter(k => /implementer-a[12]$/.test(k));
		assert.equal(keys.length, 2, `Expect: a key for each agent\n${Object.keys(run.agents ?? {})}`);
		assert.equal(agentTotals(run).tokens, 668, 'the total adds both');
	});

	test('A12: the Agents point has the output tokens', () => {
		const p = begin();
		const r = reportOf(p, () => ({
			agents: { x: { seconds: 185, tokens: 46000, output: 12000, cacheRead: 0 } },
		}));
		ok(r, text(r).includes('ACTION: report'), 'the report');
		ok(r, text(r).includes('Agents: 46k tokens (12k output) in 3m 05s.'), 'the Agents point');
	});

	test('A14: the Tests point names the checks of the pre-existing failures', () => {
		const units = [{ name: 'ui', checks: [{ name: 'lint', status: 'pass', preExisting: 397 }] }];
		const summary = summarize({ units, missing: [] });
		assert.deepEqual(summary.preExistingBy, { 'ui lint': 397 }, 'Expect: the counts by check');
		const tester = testerResult({ ...summary, report: '' });
		assert.deepEqual(tester.preExistingBy, { 'ui lint': 397 }, 'testerResult keeps the counts');
		const p = begin();
		const r = reportOf(p, run => ({ results: { ...run.results, tester } }));
		ok(r, text(r).includes('397 pre-existing (ui lint: 397)'), 'the Tests point names the check');
	});
});

describe('v0.39.0 environment ask', () => {
	test('A15: the environment ask has one grouped line', () => {
		const p = begin();
		const blocks = Array.from({ length: 300 }, (_, i) => {
			const n = String(i).padStart(3, '0');
			return [
				`test at tests/s${n}.test.mjs:1:1`,
				'✖ boom (1ms)',
				"Error: Cannot find module './lib/X'",
				'Require stack:',
				'- /p/node_modules/pkg/index.js',
			].join('\n');
		});
		stubOutput(p, 't', `${blocks.join('\n')}\n`, 1);
		const r = toReview(p);
		assert.ok(text(r).includes('ACTION: ask'), 'the environment ask');
		assert.ok(text(r).includes('300 specs'), 'Expect: the environment ask has one grouped line');
		assert.ok(text(r).length < 5000, `fewer than 5000 characters, got ${text(r).length}`);
	});

	test('A16: the message does not say that the tests fail', () => {
		const holds = plan()
			.replace('- A1 Expect: boom', '- A1 (holds)')
			.replace('- A2 Expect: bang', '- A2 (holds)');
		const p = begin({ plan: holds });
		nx(p);
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
		results(p, GREEN);
		result(p, 'implementer', impl());
		const r = nx(p);
		ok(r, text(r).includes('write the code'), 'the message to write the code');
		ok(r, !text(r).includes('fail as they must'), 'the message does not say that the tests fail');
		ok(r, /criteria hold before the change/.test(text(r)), 'the why says that the criteria hold');
	});
});

// --- review facts and text ---

describe('v0.39.0 text', () => {
	test('A17: the facts name the new test folder', () => {
		const p = createProject({
			config: CONFIG,
			files: {
				'a.ts': '',
				'runner.sh': RUNNER,
				'check.sh': CHECK_SH,
				'tests/old.test.mjs': 'the old tests\n',
			},
		});
		wc(p, ['state', 'start', '--plan', '-'], plan());
		wc(p, ['next'], '');
		nx(p);
		writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
		writeFile(p.root, 'spec/b.test.mjs', 'more tests\n');
		results(p, { A1: RED.A1, A2: RED.A2, A3: RED.A3 });
		result(p, 'implementer', impl());
		nx(p);
		finishCode(p);
		const out = text(nx(p));
		const lines = out.split('\n').filter(l => l.startsWith('- ') && /folder/.test(l));
		const line = lines.find(l => l.includes('spec/b.test.mjs'));
		assert.ok(line, `Expect: the facts name the new test folder\n${out}`);
		assert.match(line, /\btests\b/, 'the line names the folder of the unit');
		assert.ok(!lines.some(l => l.includes('tests/a.test.mjs')), 'a file beside the tests: no line');
	});

	test('A18: the spec ask explains the spec file', () => {
		const sentence = /spec file[^.]*behaviors that the tests of past runs prove/i;
		const spec = plan()
			.replace('- A3 three\n', '')
			.replace('- A3 (holds)\n', '')
			.replace('2 lines', '10 lines');
		const p = begin({ plan: spec });
		const old =
			'# Spec: app\n\n### S1 Old behaviour\nTest: tests/gone.test.mjs › "A9 old"\nRun: r0, 2026-01-01\n';
		nx(p);
		writeFile(p.root, 'docs/specs/app.md', old);
		writeFile(
			p.root,
			'tests/a.test.mjs',
			`the tests\ntest('A1 one fails', () => {});\ntest('A2 bang fails', () => {});\n`
		);
		results(p, { A1: RED.A1, A2: RED.A2 });
		result(p, 'implementer', impl());
		nx(p);
		finishCode(p);
		const started = answer(p, nx(p), cleanFor);
		ok(
			started,
			names(started).some(n => n.startsWith('curator-spec')),
			'curator-spec starts'
		);
		result(p, 'curator-spec', '## Ops\ndrop S1: removed feature\n');
		const asked = nx(p);
		ok(asked, text(asked).includes('ACTION: ask'), 'the spec ask');
		ok(asked, sentence.test(text(asked)), 'the spec ask explains the spec file');
		assert.match(read('README.md'), sentence, 'Expect: the README explains the spec file');
	});

	test('A19: the skill has the request rule', () => {
		const skill = read('skills/feature-workflow/SKILL.md');
		assert.match(skill, /while an agent runs/i, 'Expect: the request rule for a running agent');
		assert.match(
			skill,
			/do not write Interview lines yourself/i,
			'the rule against invented lines'
		);
		assert.ok(skill.includes('SANDBOX:'), 'the SANDBOX rule');
		assert.deepEqual(lintProse(skill), []);
	});

	test('A20: 0.39.0', () => {
		assert.match(read('CHANGELOG.md'), /^## 0\.39\.0 - 2026-12-18$/m, 'changelog heading');
	});
});
