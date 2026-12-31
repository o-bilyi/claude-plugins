import assert from 'node:assert/strict';
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseCounted } from '../scripts/lib/parsers.mjs';
import { withCopy } from '../scripts/lib/replay.mjs';
import * as runstate from '../scripts/lib/runstate.mjs';
import {
	APP,
	cleanup,
	createProject,
	git,
	plan,
	RUNNER,
	readLog,
	runScript,
	wc,
	writeFile,
} from './helpers.mjs';
import { begin, CLEAN, CONFIG, nx, toReview } from './next-helpers.mjs';

after(cleanup);

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES = join(PLUGIN, 'tests', 'fixtures', 'agent-hook');
const stateDir = p => join(p.root, '.git', 'workflow-core');
const runOf = p => runstate.readRun(stateDir(p));
const runFile = p => join(stateDir(p), 'run.json');
const plannerFile = p => join(stateDir(p), 'planner-usage.json');

// A symlink to a real dir in the sandbox, to use as TMPDIR (like /var -> /private/var on macOS).
function linkedTmp(p) {
	const real = join(p.sandbox, 'real-tmp');
	const link = join(p.sandbox, 'link-tmp');
	mkdirSync(real);
	symlinkSync(real, link);
	return link;
}

// The check logs the dir that it runs in, and prints one error with the real path of that dir.
const CHECK_SH = `pwd -P >> "$STUB_LOG"
printf '%s/src/b.ts(3,1): error TS2304: Cannot find name old.\\n' "$(pwd -P)"
exit 1
`;
const CONFIG_TSC = {
	version: 1,
	app: { triggers: ['src/'], checks: [{ kind: 'typecheck', run: 'sh check.sh', parser: 'tsc' }] },
};

function openRun() {
	const p = createProject({
		config: CONFIG_TSC,
		files: { 'check.sh': CHECK_SH, 'src/a.ts': 'export const a = 1;\n' },
	});
	mkdirSync(stateDir(p), { recursive: true });
	const head = git(p.root, ['rev-parse', 'HEAD']).trim();
	writeFileSync(runFile(p), JSON.stringify({ phase: 'task', reference: { '.': head } }));
	writeFile(p.root, 'src/a.ts', 'export const a = 2;\n');
	return p;
}

const check = (p, tmp) => {
	const r = runScript('wc.mjs', ['check', '--json'], {
		root: p.realRoot,
		env: { STUB_LOG: p.log, TMPDIR: tmp },
	});
	const report = JSON.parse(r.stdout);
	return { status: r.status, ...report.units[0].checks[0] };
};
const cacheFiles = p => {
	const dir = join(stateDir(p), 'reference');
	return readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter(e => e.isFile())
		.map(e => join(e.parentPath, e.name));
};
const copyRuns = p =>
	readLog(p.log)
		.split('\n')
		.filter(l => l.includes('wc-copy-')).length;

test('A1: withCopy gives a real path when TMPDIR is a symlink', async () => {
	const p = createProject({ config: APP, files: { 'a.ts': '' } });
	const saved = process.env.TMPDIR;
	process.env.TMPDIR = linkedTmp(p);
	try {
		const [dir, real] = await withCopy(p.root, 'HEAD', [], copy => [copy, realpathSync(copy)]);
		assert.equal(dir, real, 'the copy path is real');
	} finally {
		if (saved === undefined) delete process.env.TMPDIR;
		else process.env.TMPDIR = saved;
	}
});

test('A2: the reference keys have no wc-copy path when TMPDIR is a symlink', () => {
	const p = openRun();
	const r = check(p, linkedTmp(p));
	assert.deepEqual(r.caused, [], 'the reference keys have no wc-copy path');
	assert.equal(r.preExisting, 1, 'the reference keys have no wc-copy path');
	const files = cacheFiles(p);
	assert.ok(files.length > 0, 'the reference keys have no wc-copy path');
	for (const file of files) {
		assert.ok(
			!readFileSync(file, 'utf8').includes('wc-copy'),
			'the reference keys have no wc-copy path'
		);
	}
});

test('A3: a cache without format runs again and is written with format 3', () => {
	const p = openRun();
	const tmp = process.env.TMPDIR ?? '/tmp';
	check(p, tmp);
	assert.equal(copyRuns(p), 1, 'a cache without format runs again');
	const [file] = cacheFiles(p);
	const cache = JSON.parse(readFileSync(file, 'utf8'));
	assert.equal(cache.format, 3, 'a cache without format runs again');
	delete cache.format;
	writeFileSync(file, JSON.stringify(cache));
	check(p, tmp);
	assert.equal(copyRuns(p), 2, 'a cache without format runs again');
	assert.equal(
		JSON.parse(readFileSync(file, 'utf8')).format,
		3,
		'a cache without format runs again'
	);
});

const SIZES = ['"lg"', '"md"', '"sm"', '"xl"', '"xs"'];
const tscLine = (n, union) =>
	`src/a.ts(${n},1): error TS2322: Type 'string' is not assignable to type '${union}'.\n`;

test('A4: two union orders of one tsc error give one key', () => {
	const sorted = SIZES.join(' | ');
	const shuffled = ['"xs"', '"sm"', '"md"', '"lg"', '"xl"'].join(' | ');
	const r = parseCounted('tsc', tscLine(1, sorted) + tscLine(2, shuffled));
	assert.equal(r.ok, true, 'one key for both union orders');
	assert.equal(r.errors.length, 1, 'one key for both union orders');
	assert.ok(r.errors[0].includes(`'${sorted}'`), 'one key for both union orders');
	assert.equal(r.counts.get(r.errors[0]), 2, 'one key for both union orders');
});

test('A5: a union with a type name and a single literal stay as they are', () => {
	const r = parseCounted(
		'tsc',
		tscLine(1, 'string | number') + tscLine(2, 'number | string') + tscLine(3, '"b"')
	);
	assert.deepEqual(r.errors, [
		"tsc: src/a.ts: TS2322: Type 'string' is not assignable to type '\"b\"'.",
		"tsc: src/a.ts: TS2322: Type 'string' is not assignable to type 'number | string'.",
		"tsc: src/a.ts: TS2322: Type 'string' is not assignable to type 'string | number'.",
	]);
});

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
const planner = p =>
	agent(p, { fixture: 'usage', name: 'planner', id: 'p1', type: 'workflow-core:planner' });
const stopPlanner = p =>
	hook(p, { hook_event_name: 'SubagentStop', last_assistant_message: 'The plan.', ...planner(p) });

// A project without a run, and with the planner usage that the hook saved.
function afterPlanner(config, files) {
	const p = createProject({ config, files: { 'a.ts': '', 'runner.sh': RUNNER, ...files } });
	const r = stopPlanner(p);
	assert.equal(r.status, 0, r.stderr);
	return p;
}

test('A6: the planner usage is saved without a run', () => {
	const p = afterPlanner(APP);
	assert.ok(existsSync(plannerFile(p)), 'the planner usage is saved without a run');
	const usage = JSON.parse(readFileSync(plannerFile(p), 'utf8'));
	assert.equal(usage.tokens, 334, 'the planner usage is saved without a run');
	assert.equal(usage.output, 34, 'the planner usage is saved without a run');
	assert.equal(usage.seconds, 15, 'the planner usage is saved without a run');
});

test('A7: state start moves the planner usage into the run', () => {
	const p = afterPlanner(APP);
	const r = wc(p, ['state', 'start', '--plan', '-'], plan());
	assert.equal(r.status, 0, r.stdout + r.stderr);
	assert.equal(runOf(p).agents?.planner?.tokens, 334, 'the planner usage is in the run');
	assert.ok(!existsSync(plannerFile(p)), 'the planner usage is in the run');
});

test('A8: the planner is in ## Agents and in the metrics totals', () => {
	const p = afterPlanner(CONFIG, { 'check.sh': 'exit 0\n' });
	wc(p, ['state', 'start', '--plan', '-'], plan());
	nx(p);
	toReview(p);
	wc(p, ['result', 'reviewer', '-'], CLEAN);
	wc(p, ['result', 'style', '-'], CLEAN);
	assert.match(nx(p).stdout, /ACTION: report/);
	const details = readFileSync(join(stateDir(p), 'report.md'), 'utf8');
	assert.match(details, /planner — 0m 15s — 334 tokens/, 'the planner is in ## Agents');
	const lines = readFileSync(join(stateDir(p), 'metrics.jsonl'), 'utf8')
		.trim()
		.split('\n');
	const entry = JSON.parse(lines.at(-1));
	assert.equal(entry.tokens, 334, 'the planner is in ## Agents');
	assert.equal(entry.agentSeconds, 15, 'the planner is in ## Agents');
});

test('A9: a planner handback while a run is open leaves run.json unchanged (holds)', () => {
	const p = begin();
	nx(p);
	const before = readFileSync(runFile(p), 'utf8');
	const r = hook(p, {
		hook_event_name: 'PreToolUse',
		tool_name: 'SubagentHandback',
		tool_input: { message: 'The plan.' },
		...planner(p),
	});
	assert.equal(r.status, 0, r.stderr);
	assert.equal(readFileSync(runFile(p), 'utf8'), before);
});

test('A10: the version is 0.33.x and the CHANGELOG has an entry', () => {
	const version = JSON.parse(
		readFileSync(join(PLUGIN, '.claude-plugin', 'plugin.json'), 'utf8')
	).version;
	assert.match(version, /^0\.(3[3-9]|4[0-2])\./, 'the version is 0.33.x to 0.42.x');
	assert.match(
		readFileSync(join(PLUGIN, 'CHANGELOG.md'), 'utf8'),
		/^## 0\.33\.1\b/m,
		'the version is 0.33.1'
	);
});
