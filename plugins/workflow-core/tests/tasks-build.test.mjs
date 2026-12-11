import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../scripts/lib/config.mjs';
import { buildModel } from '../scripts/lib/model.mjs';
import { checkPlan, criteriaUpTo } from '../scripts/lib/plan.mjs';
import { buildTasks, taskSteps } from '../scripts/lib/tasks.mjs';
import {
	APP,
	cleanup,
	createProject,
	patchRun,
	readLog,
	runOf,
	runScript,
	wc,
} from './helpers.mjs';
import { begin, nx, text } from './next-helpers.mjs';

after(cleanup);

// A plan for the task builder. `steps` maps a step ID to the text after `Files:` (null: no Files line);
// `tests` is the Tests first part: `{ steps, lines }`. Without it, the only criterion is manual.
function mk({ steps, tests, extra = '' }) {
	const ids = (tests?.lines ?? []).map(l => l.match(/^A\d+/)[0]);
	return [
		'## Interview',
		'Why: the task needs it',
		'Approach: the smallest change',
		'- Q: Which files? — A: a.mjs',
		'## Steps',
		...Object.entries(steps).map(
			([id, files]) => `- ${id}: do it.${files === null ? '' : ` Files: ${files} (new)`}`
		),
		'## Reuse map',
		'- none found',
		'## Acceptance criteria',
		...(tests ? ids.map(id => `- ${id} text`) : ['- A1 text (manual)']),
		...(tests
			? [
					'## Tests first',
					...(tests.steps ? [`Steps: ${tests.steps}`] : []),
					'Command: `sh runner.sh {id}`',
					...tests.lines.map(l => `- ${l}`),
				]
			: []),
		'## Out of scope',
		'- nothing',
		'## Size estimate',
		'10 lines',
		extra,
		'## Execution',
		'Mode: full',
		'Kind: feature',
		'',
	].join('\n');
}

const SIX = {
	S1: '`a.mjs`',
	S2: '`a.mjs`',
	S3: '`b.mjs`',
	S4: '`c.mjs`',
	S5: '`d.mjs`',
	S6: '`e.mjs`',
};

const build = (p, planText) =>
	buildTasks(buildModel(p.root, loadConfig(p.root)), planText, {
		mode: 'full',
		kind: 'feature',
		config: loadConfig(p.root),
	});
const stepsOf = result => result.tasks.map(t => t.steps);
const same = (actual, want, expect) =>
	assert.deepEqual(actual, want, `Expect: ${expect}\n${JSON.stringify(actual)}`);

test('A1: steps that share a file are in one task', () => {
	const p = createProject({ config: APP });
	const result = build(p, mk({ steps: SIX }));
	same(
		stepsOf(result),
		[['S1', 'S2'], ['S3'], ['S4'], ['S5'], ['S6']],
		'steps that share a file are in one task'
	);
});

test('A2: a step that changes an importer of a changed file is in its task', () => {
	const p = createProject({
		config: APP,
		files: {
			'lib/x.mjs': 'export const x = 1;\n',
			'main.mjs': "import { x } from './lib/x.mjs';\nconsole.log(x);\n",
			'y.mjs': 'export const y = 1;\n',
		},
	});
	const result = build(
		p,
		mk({
			steps: {
				S1: '`a.mjs`',
				S2: '`lib/x.mjs`',
				S3: '`y.mjs`',
				S4: '`main.mjs`',
				S5: '`b.mjs`',
				S6: '`c.mjs`',
			},
		})
	);
	same(
		stepsOf(result),
		[['S1'], ['S2', 'S3', 'S4'], ['S5'], ['S6']],
		'a step that changes an importer of a changed file is in its task'
	);
});

test('A3: T1 has the steps of the Steps: line', () => {
	const p = createProject({ config: APP });
	const result = build(
		p,
		mk({
			steps: {
				S1: '`tests/a.test.mjs`, `src/a.mjs`',
				S2: '`tests/b.test.mjs`',
				S3: '`src/b.mjs`',
				S4: '`src/a.mjs`',
			},
			tests: { steps: 'S1, S2', lines: ['A1 (S4) Expect: x'] },
		})
	);
	same(result.tasks[0]?.steps, ['S1', 'S2'], 'T1 has the steps of the Steps: line');
	assert.ok(
		result.tasks.slice(1).some(t => t.steps.includes('S4')),
		'Expect: S4 is in a later task'
	);
});

test('A4: a criterion goes to the task of its last named step', () => {
	const p = createProject({ config: APP });
	const result = build(
		p,
		mk({
			steps: { S1: '`a.test.mjs`', S2: '`a.mjs`', S3: '`b.mjs`', S4: '`c.mjs`', S5: '`d.mjs`' },
			tests: {
				steps: 'S1',
				lines: ['A1 (S4) Expect: x', 'A2 Expect: y'],
			},
		})
	);
	const owner = id => result.tasks.find(t => t.criteria.includes(id))?.id;
	assert.equal(owner('A1'), 'T4', 'Expect: a criterion goes to the task of its last named step');
	assert.equal(owner('A2'), result.tasks.at(-1).id, 'Expect: a criterion with no step goes last');
});

test('A5: a step without Files: is a problem', () => {
	const p = createProject({ config: APP });
	const result = build(p, mk({ steps: { ...SIX, S3: null } }));
	assert.ok(
		result.problems.includes('the step S3 has no `Files:` line'),
		`Expect: a step without Files: is a problem\n${result.problems}`
	);
	const first = build(
		p,
		mk({
			steps: { S1: '`a.test.mjs`', S2: '`a.mjs`' },
			tests: { lines: ['A1 (S2) Expect: x'] },
		})
	);
	assert.ok(
		first.problems.some(m => m.includes('Steps:')),
		`Expect: a tests-first plan without a Steps: line is a problem\n${first.problems}`
	);
});

test('A6: a hand-written Tasks part is refused', () => {
	const p = createProject({ config: APP });
	const result = checkPlan(
		buildModel(p.root, loadConfig(p.root)),
		mk({ steps: SIX, extra: '## Tasks\n- T1: S1, S2' }),
		{ mode: 'full', config: loadConfig(p.root) }
	);
	assert.ok(
		result.problems.includes(
			'the script builds the tasks: remove the `## Tasks` part and write `Files:` on each step'
		),
		`Expect: a hand-written Tasks part is refused\n${result.problems}`
	);
});

test('A7: state start records the built tasks', () => {
	const p = createProject({ config: APP });
	const r = wc(p, ['state', 'start', '--plan', '-'], mk({ steps: SIX }));
	assert.equal(r.status, 0, `Expect: state start records the built tasks\n${r.stdout}${r.stderr}`);
	const run = runOf(p);
	assert.deepEqual(
		{ engine: run.engine, steps: run.tasks?.map(t => t.steps) },
		{ engine: 3, steps: [['S1', 'S2'], ['S3'], ['S4'], ['S5'], ['S6']] },
		'Expect: state start records the built tasks'
	);
});

const LIST = [
	{ id: 'T1', steps: ['S1'], criteria: [] },
	{ id: 'T2', steps: ['S2'], criteria: ['A1'] },
	{ id: 'T3', steps: ['S3'], criteria: ['A2'] },
];

test('A8: a criterion whose steps are not done is not checked', () => {
	const planText = mk({
		steps: { S1: '`a.test.mjs`', S2: '`a.mjs`', S3: '`b.mjs`' },
		tests: { steps: 'S1', lines: ['A1 (S2) Expect: x', 'A2 (S3) Expect: y'] },
	});
	same(
		criteriaUpTo(planText, LIST, 'T2', ['S1']),
		[],
		'a criterion whose steps are not done is not checked'
	);
});

test('A9: the task gets the open steps of earlier tasks', () => {
	same(
		taskSteps(LIST, 'T3', ['S1']),
		['S3', 'S2'],
		'the task gets the open steps of earlier tasks'
	);
});

test('A10: PostToolUseFailure Bash runs track-bash post', () => {
	const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'hooks.json');
	const entry = JSON.parse(readFileSync(file, 'utf8')).hooks.PostToolUseFailure?.find(
		e => e.matcher === 'Bash'
	);
	assert.ok(
		entry?.hooks.some(h => h.command.includes('track-bash.mjs" post')),
		'Expect: PostToolUseFailure Bash runs track-bash post'
	);
});

test('A11: a failed command that changed a file leaves no snapshot and gets formatted', () => {
	const p = createProject({
		config: {
			version: 1,
			units: { app: { dir: '.' } },
			format: { command: 'node_modules/.bin/prettier --write', extensions: ['ts'] },
		},
		files: { 'src/a.ts': 'a\n' },
		stubs: { '': ['prettier'] },
	});
	const command = 'printf x >> src/a.ts && exit 1';
	const payload = JSON.stringify({ session_id: 's1', tool_use_id: 't1', tool_input: { command } });
	runScript('track-bash.mjs', ['pre'], { root: p.root, input: payload });
	assert.equal(spawnSync('sh', ['-c', command], { cwd: p.root }).status, 1);
	runScript('track-bash.mjs', ['post'], { root: p.root, input: payload, env: { STUB_LOG: p.log } });
	const sessions = join(p.root, '.git', 'workflow-core', 'sessions');
	assert.deepEqual(
		readdirSync(sessions).filter(f => f.endsWith('.pre')),
		[],
		'no snapshot stays'
	);
	assert.ok(/prettier --write src\/a\.ts$/m.test(readLog(p.log)), readLog(p.log));
});

test('A12: plan check shows the built tasks', () => {
	const p = createProject({ config: APP });
	const r = wc(
		p,
		['plan', 'check', '--plan', '-'],
		mk({
			steps: { S1: '`tests/a.test.mjs`', S2: '`src/a.mjs`' },
			tests: { steps: 'S1', lines: ['A1 (S2) Expect: x'] },
		})
	);
	const out = r.stdout + r.stderr;
	assert.ok(
		out.includes('Tasks (built by the script):') && out.includes('T2: S2 (A1)'),
		`Expect: plan check shows the built tasks\n${out}`
	);
});

test('A13: a criterion that names an unknown step is a problem', () => {
	const p = createProject({ config: APP });
	const result = build(
		p,
		mk({
			steps: { S1: '`a.test.mjs`', S2: '`a.mjs`' },
			tests: { steps: 'S1', lines: ['A1 (S9) Expect: x'] },
		})
	);
	assert.ok(
		result.problems.some(m => m.includes('S9')),
		`Expect: a criterion that names an unknown step is a problem\n${result.problems}`
	);
});

test('A14: a run of engine 2 is an old run', () => {
	const p = begin();
	patchRun(p, { engine: 2 });
	const r = nx(p);
	assert.ok(
		text(r).includes('old run') && text(r).includes('state clear'),
		`Expect: a run of engine 2 is an old run\n${text(r)}`
	);
	assert.equal(r.status, 1);
});
