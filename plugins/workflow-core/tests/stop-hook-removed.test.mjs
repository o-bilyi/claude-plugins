import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { normalizeConfig } from '../scripts/lib/config.mjs';
import { renderScope, scope } from '../scripts/lib/scope.mjs';
import { touched } from '../scripts/lib/touched.mjs';
import {
	APP,
	cleanup,
	createProject,
	json,
	modelOf,
	readLog,
	runScript,
	wc,
	writeFile,
} from './helpers.mjs';

after(cleanup);

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = join(PLUGIN, '..', '..');
const read = path => readFileSync(join(PLUGIN, path), 'utf8');
const hookCommands = () =>
	Object.values(JSON.parse(read('hooks/hooks.json')).hooks)
		.flat()
		.flatMap(entry => entry.hooks.map(hook => hook.command));

const FORMAT_CONFIG = {
	version: 1,
	units: { app: { dir: '.' } },
	format: { command: 'node_modules/.bin/prettier --write', extensions: ['ts', 'md'] },
};

// Runs one Bash command the way Claude Code does: the pre hook, the command, the post hook.
function bash(p, command, env) {
	const payload = JSON.stringify({
		session_id: 's1',
		tool_use_id: 't1',
		tool_input: { command },
	});
	assert.equal(runScript('track-bash.mjs', ['pre'], { root: p.root, input: payload }).status, 0);
	execFileSync('sh', ['-c', command], { cwd: p.root });
	assert.equal(
		runScript('track-bash.mjs', ['post'], { root: p.root, input: payload, env }).status,
		0
	);
}

test('A1: hooks.json runs no Stop hook', () => {
	const hooks = JSON.parse(read('hooks/hooks.json'));
	assert.equal('Stop' in hooks.hooks, false, 'hooks.json runs no Stop hook: it has a Stop event');
	for (const name of ['verify-changed.mjs', 'track-edit.mjs']) {
		assert.equal(
			hookCommands().some(c => c.includes(name)),
			false,
			`hooks.json runs no Stop hook: a command names ${name}`
		);
	}
	assert.equal(
		hooks.description.includes('Stop'),
		false,
		'hooks.json runs no Stop hook: the description names Stop'
	);
});

test('A2: the removed hook scripts do not exist', () => {
	for (const name of ['verify-changed.mjs', 'track-edit.mjs']) {
		assert.equal(
			existsSync(join(PLUGIN, 'scripts', name)),
			false,
			`a removed hook script still exists: ${name}`
		);
	}
});

test('A3: check --stop is an unknown option', () => {
	const p = createProject({ config: APP });
	const r = wc(p, ['check', '--stop']);
	assert.equal(r.status, 2, 'check --stop is an unknown option: it does not exit 2');
	assert.match(
		r.stderr,
		/Unknown option: --stop/,
		'check --stop is an unknown option: stderr does not say so'
	);
});

test('A4: check writes no checked fingerprint', () => {
	const p = createProject({ config: APP, files: { 'a.ts': 'x\n' } });
	writeFile(p.root, 'a.ts', 'y\n');
	const r = wc(p, ['check']);
	assert.equal(r.status, 0, r.stdout + r.stderr);
	assert.equal(
		existsSync(join(p.root, '.git', 'workflow-core', 'checked')),
		false,
		'check writes no checked fingerprint: the checked dir exists'
	);
});

test('A5: the check report has no cached field', () => {
	const p = createProject({ config: APP, files: { 'a.ts': 'x\n' } });
	writeFile(p.root, 'a.ts', 'y\n');
	const r = wc(p, ['check', '--json']);
	const units = json(r).units;
	assert.ok(units.length > 0, 'the check report has no cached field: it has no unit');
	for (const unit of units) {
		assert.equal('cached' in unit, false, 'the check report has no cached field: a unit has it');
	}
});

test('A6: the config has no stopHook', () => {
	const config = normalizeConfig({
		version: 1,
		units: {
			app: {
				dir: '.',
				stopHook: false,
				checks: [{ kind: 'lint', run: 'eslint .', stopHook: false }],
			},
		},
	});
	assert.equal(
		'stopHook' in config.units.app,
		false,
		'the config has no stopHook: the unit has it'
	);
	assert.equal(
		'stopHook' in config.units.app.checks[0],
		false,
		'the config has no stopHook: the check has it'
	);
});

test('A7: units prints no stop hook label', () => {
	const p = createProject({
		config: { version: 1, units: { app: { dir: '.', stopHook: false } } },
	});
	const r = wc(p, ['units']);
	assert.equal(r.status, 0, r.stdout + r.stderr);
	assert.equal(
		r.stdout.includes('[no stop hook]'),
		false,
		'units prints no stop hook label: it prints [no stop hook]'
	);
});

test('A8: the docs name no removed Stop hook part', () => {
	const files = [
		[PLUGIN, 'docs/design.md'],
		[PLUGIN, 'docs/reference.md'],
		[PLUGIN, 'README.md'],
		[REPO, 'README.md'],
		[REPO, '.claude-plugin/marketplace.json'],
	];
	const banned = [
		/verify-changed/,
		/track-edit/,
		/check --stop/,
		/checked\//,
		/stopHook/,
		/stop hook/i,
	];
	for (const [base, file] of files) {
		const text = readFileSync(join(base, file), 'utf8');
		for (const re of banned) {
			assert.equal(
				re.test(text),
				false,
				`the docs name a removed Stop hook part: ${file} matches ${re}`
			);
		}
	}
});

test('A9: the plugin version is 0.30.0', () => {
	assert.equal(
		JSON.parse(read('.claude-plugin/plugin.json')).version,
		'0.30.0',
		'the plugin version is 0.30.0'
	);
	assert.match(read('CHANGELOG.md'), /^## 0\.30\.0/m, 'the plugin version is 0.30.0: no changelog');
});

test('A10: the scope text lists a file that the plan does not name', () => {
	const p = createProject({ config: APP, files: { 'a.ts': 'x\n' } });
	writeFile(p.root, 'a.ts', 'y\n');
	writeFile(p.root, 'scripts/c.mjs', '');
	const model = modelOf(p);
	const text = renderScope(scope(model, touched(model, {}), '## Steps\n- S1 edit `a.ts`\n'));
	assert.match(text, /not in the plan:\n {2}scripts\/c\.mjs/, 'the scope text misses c.mjs');
});

test('A11: hooks.json still runs the guards, the format, track-bash and the agent hooks', () => {
	const commands = hookCommands();
	for (const name of [
		'guard-files.mjs',
		'guard-bash.mjs',
		'format-file.mjs',
		'track-bash.mjs" pre',
		'track-bash.mjs" post',
		'agent-hook.mjs',
		'session-start.mjs',
	]) {
		assert.ok(
			commands.some(c => c.includes(name)),
			`hooks.json does not run ${name}`
		);
	}
});

test('A12: track-bash writes no session record', () => {
	const p = createProject({ config: APP, files: { 'src/a.ts': 'a\n' } });
	bash(p, 'printf x >> src/a.ts');
	const dir = join(p.root, '.git', 'workflow-core', 'sessions');
	assert.equal(
		existsSync(join(dir, 's1')),
		false,
		'track-bash writes no session record: the session file exists'
	);
	const pre = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.pre')) : [];
	assert.deepEqual(pre, [], 'track-bash writes no session record: a snapshot stays');
});

test('A13: a Bash command that changes a file gets one format call', () => {
	const p = createProject({
		config: FORMAT_CONFIG,
		files: { 'src/a.ts': 'a\n' },
		stubs: { '': ['prettier'] },
	});
	bash(p, 'printf x >> src/a.ts', { STUB_LOG: p.log });
	const calls = readLog(p.log).split('\n').filter(Boolean);
	assert.equal(calls.length, 1, 'the format runs once');
	assert.match(calls[0], /prettier --write src\/a\.ts$/, 'the format call names src/a.ts');
});

test('A14: an Edit payload gets a format call', () => {
	const p = createProject({
		config: FORMAT_CONFIG,
		files: { 'src/a.ts': 'a\n' },
		stubs: { '': ['prettier'] },
	});
	const input = JSON.stringify({ tool_input: { file_path: 'src/a.ts' } });
	const r = runScript('format-file.mjs', [], { root: p.root, input, env: { STUB_LOG: p.log } });
	assert.equal(r.status, 0, r.stderr);
	assert.match(readLog(p.log), /prettier --write .*src\/a\.ts/, 'the format call names src/a.ts');
});
