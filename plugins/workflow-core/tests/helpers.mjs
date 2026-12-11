import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../scripts/lib/config.mjs';
import { buildModel } from '../scripts/lib/model.mjs';
import {
	metricsFile,
	projectState,
	readRun,
	recordMetrics,
	writeRun,
} from '../scripts/lib/runstate.mjs';
import { diffstat } from '../scripts/lib/scope.mjs';
import { touched } from '../scripts/lib/touched.mjs';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts');
const sandboxes = [];

const STUB = `#!/bin/sh
name=$(basename "$0")
echo "$(pwd -P) $name $*" >> "$STUB_LOG"
if [ -n "$STUB_DIR" ] && [ -f "$STUB_DIR/$name.out" ]; then cat "$STUB_DIR/$name.out"; fi
if [ -n "$STUB_DIR" ] && [ -f "$STUB_DIR/$name.code" ]; then exit "$(cat "$STUB_DIR/$name.code")"; fi
case " $STUB_FAIL " in
  *" $name "*) echo "$name failed"; exit 1 ;;
esac
exit 0
`;

export function git(root, args) {
	return execFileSync(
		'git',
		[
			'-c',
			'user.name=test',
			'-c',
			'user.email=test@example.com',
			'-c',
			'commit.gpgsign=false',
			...args,
		],
		{ cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
	);
}

export function writeFile(root, path, content) {
	const file = join(root, path);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, content);
}

function stubBins(root, dir, names) {
	const bin = join(root, dir, 'node_modules', '.bin');
	mkdirSync(bin, { recursive: true });
	for (const name of names) {
		const file = join(bin, name);
		writeFileSync(file, STUB);
		chmodSync(file, 0o755);
	}
}

// A git repo with one commit holding every file, so later edits are the "change".
// `stubs` maps an app dir (relative to the root) to the stub binaries it gets.
export function createProject({ config, files = {}, stubs = {} } = {}) {
	const sandbox = mkdtempSync(join(tmpdir(), 'workflow-core-'));
	sandboxes.push(sandbox);
	const root = join(sandbox, 'repo');
	mkdirSync(root);

	const all = { '.gitignore': 'node_modules/\n', ...files };
	if (config !== undefined)
		all['.claude/workflow.config.json'] = `${JSON.stringify(config, null, '\t')}\n`;
	for (const [path, content] of Object.entries(all)) writeFile(root, path, content);

	git(root, ['init', '-q', '-b', 'main']);
	git(root, ['add', '-A']);
	git(root, ['commit', '-q', '-m', 'init']);

	for (const [dir, names] of Object.entries(stubs)) stubBins(root, dir, names);
	return { sandbox, root, realRoot: realpathSync(root), log: join(sandbox, 'stub.log') };
}

// A project root that is not a git repo, holding one committed git repo per `repos` entry.
export function createWorkspace({ config, files = {}, repos = {}, stubs = {} } = {}) {
	const sandbox = mkdtempSync(join(tmpdir(), 'workflow-core-'));
	sandboxes.push(sandbox);
	const root = join(sandbox, 'workspace');
	mkdirSync(root);
	if (config !== undefined) {
		writeFile(root, '.claude/workflow.config.json', `${JSON.stringify(config, null, '\t')}\n`);
	}
	for (const [path, content] of Object.entries(files)) writeFile(root, path, content);
	for (const [dir, repoFiles] of Object.entries(repos)) {
		const repo = join(root, dir);
		const all = { '.gitignore': 'node_modules/\n', ...repoFiles };
		for (const [path, content] of Object.entries(all)) writeFile(repo, path, content);
		git(repo, ['init', '-q', '-b', 'main']);
		git(repo, ['add', '-A']);
		git(repo, ['commit', '-q', '-m', 'init']);
	}
	for (const [dir, names] of Object.entries(stubs)) stubBins(root, dir, names);
	return { sandbox, root, realRoot: realpathSync(root), log: join(sandbox, 'stub.log') };
}

// Makes stub `name` print `stdout` and exit with `code` (needs STUB_DIR = <sandbox>/out).
export function stubOutput(p, name, stdout, code = 0) {
	writeFile(p.sandbox, `out/${name}.out`, stdout);
	writeFile(p.sandbox, `out/${name}.code`, String(code));
}

export function readLog(log) {
	return existsSync(log) ? readFileSync(log, 'utf8') : '';
}

// Runs one of the real scripts with CLAUDE_PROJECT_DIR set to `root`.
export function runScript(script, args = [], { root, input = '', env = {}, cwd } = {}) {
	return spawnSync(process.execPath, [join(SCRIPTS, script), ...args], {
		cwd,
		input,
		encoding: 'utf8',
		env: { ...process.env, CLAUDE_PROJECT_DIR: root, STUB_FAIL: '', ...env },
	});
}

export function cleanup() {
	for (const sandbox of sandboxes.splice(0)) rmSync(sandbox, { recursive: true, force: true });
}

export const APP = { version: 1, app: { checks: [{ kind: 'test', run: 'true' }] } };

// The stub test runner: prints out/<id>.out and exits with out/<id>.code (0 when there is none). In the
// copy of the red state (a linked worktree, where .git is a file) it uses out/<id>.red.* instead, unless
// the test file was changed: that changed test is a weaker one, and it gets the current results.
export const RUNNER = `f="$STUB_DIR/$1"
[ -f .git ] && grep -qx 'the tests' tests/a.test.mjs && f="$f.red"
[ -f "$f.out" ] && cat "$f.out"
exit "$(cat "$f.code" 2>/dev/null || echo 0)"
`;

// A plan for the run helpers. `tests` leaves out the Tests first part, `tasks` the `Files:` lines and the
// `Steps:` line that the script needs to build the tasks; `manual` makes every criterion manual.
export const plan = ({
	mode = 'full',
	kind = 'feature',
	extra = '',
	tests = true,
	tasks = true,
	manual = false,
} = {}) =>
	[
		'## Interview',
		'Why: the task needs it',
		'Approach: the smallest change',
		'- Q: Which files? — A: a.ts',
		'## Steps',
		`- S1 write the tests (new)${tasks ? '. Files: `tests/a.test.mjs`' : ''}`,
		`- S2 edit \`a.ts\`${tasks ? '. Files: `a.ts`' : ''}`,
		'## Reuse map',
		'- none found',
		'## Acceptance criteria',
		...['one', 'two', 'three'].map((t, i) => `- A${i + 1} ${t}${manual ? ' (manual)' : ''}`),
		...(tests
			? [
					'## Tests first',
					...(tasks ? ['Steps: S1'] : []),
					'Command: `sh runner.sh {id}`',
					'- A1 Expect: boom',
					'- A2 Expect: bang',
					'- A3 (holds)',
				]
			: []),
		'## Out of scope',
		'- nothing',
		'## Size estimate',
		'10 lines',
		extra,
		'## Execution',
		`Mode: ${mode}`,
		`Kind: ${kind}`,
		'',
	].join('\n');

const env = p => ({ STUB_DIR: join(p.sandbox, 'out') });
export const wc = (p, args, input) =>
	runScript('wc.mjs', args, { root: p.root, input, env: env(p) });
export const json = r => JSON.parse(r.stdout);

// The first results of a project are the ones of the red state: the copy of the red code gets them too.
export const results = (p, map) => {
	for (const [id, [out, code]] of Object.entries(map)) {
		if (!existsSync(join(p.sandbox, 'out', `${id}.red.out`))) stubOutput(p, `${id}.red`, out, code);
		stubOutput(p, id, out, code);
	}
};

// A run with a plan, and the test files that T1 wrote. `message` replaces the output of a failed start
// in the assertion.
export function start(text = plan(), { config = APP, tests = true, message } = {}) {
	const p = createProject({ config, files: { 'a.ts': '', 'runner.sh': RUNNER } });
	const r = wc(p, ['state', 'start', '--plan', '-'], text);
	assert.equal(r.status, 0, message ?? r.stdout + r.stderr);
	if (tests) writeFile(p.root, 'tests/a.test.mjs', 'the tests\n');
	writeFile(p.root, 'a.ts', 'export const stub = 1;\n');
	return p;
}

// The lib calls that replace the removed `config`, `state get`, `state set` and `metrics record` commands.
export const modelOf = p => buildModel(p.root, loadConfig(p.root));
export const runOf = p => readRun(projectState(modelOf(p)));
export const patchRun = (p, fields) => {
	const dir = projectState(modelOf(p));
	return writeRun(dir, { ...readRun(dir), ...fields });
};
// `input` is the JSON text that `metrics record` read from stdin.
export const recordRun = (p, input) => {
	const model = modelOf(p);
	const size = diffstat(model, touched(model, {}), {});
	return recordMetrics(projectState(model), input, size, metricsFile(model));
};
