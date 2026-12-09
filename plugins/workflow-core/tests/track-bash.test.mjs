import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { isReadOnlyCommand } from '../scripts/lib/session.mjs';
import { cleanup, createProject, readLog, runScript, writeFile } from './helpers.mjs';

after(cleanup);

const CONFIG = { version: 1, units: { app: { dir: '.' } } };
const sessions = repo => join(repo, '.git', 'workflow-core', 'sessions');

// Runs one Bash command the way Claude Code does: the pre hook, the command, the post hook.
function bash(p, command, { id = 's1', tool = 't1', env } = {}) {
	const payload = JSON.stringify({ session_id: id, tool_use_id: tool, tool_input: { command } });
	assert.equal(runScript('track-bash.mjs', ['pre'], { root: p.root, input: payload }).status, 0);
	execFileSync('sh', ['-c', command], { cwd: p.root });
	assert.equal(
		runScript('track-bash.mjs', ['post'], { root: p.root, input: payload, env }).status,
		0
	);
}

const recorded = (p, id = 's1') => {
	const file = join(sessions(p.root), id);
	return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).sort() : [];
};

describe('track-bash hook', () => {
	test('records the files that a command changes, moves or deletes', () => {
		const p = createProject({
			config: CONFIG,
			files: { 'src/a.ts': 'getUser\n', 'src/b.ts': 'x\n', 'src/c.ts': 'c\n' },
		});
		writeFile(p.root, 'src/dirty.ts', 'before the session\n');
		bash(p, "sed -i.bak 's/getUser/fetchUser/' src/a.ts && rm src/a.ts.bak");
		bash(p, 'git mv src/b.ts src/moved.ts', { tool: 't2' });
		bash(p, 'rm src/c.ts', { tool: 't3' });
		assert.deepEqual(recorded(p), ['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/moved.ts']);
		assert.deepEqual(
			readdirSync(sessions(p.root)).filter(f => f.endsWith('.pre')),
			[],
			'the snapshots are removed'
		);
	});

	test('a read-only command makes no snapshot and records nothing', () => {
		const p = createProject({ config: CONFIG, files: { 'a.ts': 'x\n' } });
		bash(p, 'git status --short && grep -n x a.ts | head -1');
		assert.ok(!existsSync(sessions(p.root)));
	});

	test('the Stop hook then checks the files of the command', () => {
		const p = createProject({
			config: {
				version: 1,
				units: { app: { dir: '.', checks: [{ kind: 'lint', run: 'false' }] } },
			},
			files: { 'a.ts': 'x\n' },
		});
		const stop = () =>
			runScript('verify-changed.mjs', [], {
				root: p.root,
				input: JSON.stringify({ session_id: 's1' }),
			});
		writeFile(p.root, 'a.ts', 'y\n');
		assert.equal(stop().status, 0, 'an edit outside the session is not checked');
		bash(p, 'printf z > a.ts');
		assert.equal(stop().status, 2);
	});

	test('no config, no session or no tool id: nothing happens and it never fails', () => {
		const p = createProject({ files: { 'a.ts': 'x\n' } });
		bash(p, 'printf y > a.ts');
		const q = createProject({ config: CONFIG, files: { 'a.ts': 'x\n' } });
		const payload = JSON.stringify({ session_id: 's1', tool_input: { command: 'touch b' } });
		assert.equal(runScript('track-bash.mjs', ['pre'], { root: q.root, input: payload }).status, 0);
		assert.equal(runScript('track-bash.mjs', ['post'], { root: q.root, input: 'oops' }).status, 0);
		assert.ok(!existsSync(sessions(p.root)));
		assert.ok(!existsSync(sessions(q.root)));
	});

	describe('format of the changed files', () => {
		const FORMAT_CONFIG = {
			version: 1,
			units: { app: { dir: '.' } },
			format: { command: 'node_modules/.bin/prettier --write', extensions: ['ts', 'md'] },
		};
		const project = (config = FORMAT_CONFIG) =>
			createProject({
				config,
				files: { 'src/a.ts': 'a\n', 'notes.md': 'n\n', 'data.json': '{}\n', 'src/del.ts': 'd\n' },
				stubs: { '': ['prettier'] },
			});
		test('A1: one formatter call gets all the changed files', () => {
			const p = project();
			bash(p, 'printf x >> src/a.ts && printf x >> notes.md', { env: { STUB_LOG: p.log } });
			const calls = readLog(p.log).split('\n').filter(Boolean);
			assert.equal(calls.length, 1);
			assert.ok(/prettier --write (src\/a\.ts notes\.md|notes\.md src\/a\.ts)$/.test(calls[0]));
		});

		test('A2: an extension that the config does not list gets no call', () => {
			const p = project();
			bash(p, 'printf x >> data.json', { env: { STUB_LOG: p.log } });
			assert.equal(readLog(p.log), '');
		});

		test('A3: a deleted file gets no call', () => {
			const p = project();
			bash(p, 'rm src/del.ts', { env: { STUB_LOG: p.log } });
			assert.equal(readLog(p.log), '');
		});

		test('A4: a missing formatter tool does not fail the hook', () => {
			const p = createProject({ config: FORMAT_CONFIG, files: { 'src/a.ts': 'a\n' } });
			bash(p, 'printf x >> src/a.ts', { env: { STUB_LOG: p.log } });
			assert.equal(readLog(p.log), '');
		});
	});

	test('isReadOnlyCommand', () => {
		for (const command of [
			'git status --short',
			'git -C api diff HEAD -- a.ts',
			'ls -la && cat a.ts | grep x 2>&1',
			'rg foo src > /dev/null',
			'node "/x/scripts/wc.mjs" touched --json',
			'find . -name "*.ts"',
			'cd api && git log --oneline -3',
			'echo "a > b"',
		]) {
			assert.equal(isReadOnlyCommand(command), true, command);
		}
		for (const command of [
			"sed -i 's/a/b/' a.ts",
			'git mv a.ts b.ts',
			'git checkout -- a.ts',
			'git branch -D old',
			'echo x > a.ts',
			'cat a.ts | tee b.ts',
			'find . -name "*.bak" -delete',
			'npx prettier --write .',
			'node codemod.mjs',
			'npm test',
			undefined,
		]) {
			assert.equal(isReadOnlyCommand(command), false, command);
		}
	});
});
