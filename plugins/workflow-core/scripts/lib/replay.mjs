import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	realpathSync,
	rmSync,
	symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { git, gitList } from './git.mjs';

const DEP_DIRS = new Set(['node_modules', '.venv', 'venv']);
const DEP_FILES = new Set(['.pnp.cjs', '.pnp.loader.mjs']);
const IDENTITY = {
	GIT_AUTHOR_NAME: 'workflow-core',
	GIT_AUTHOR_EMAIL: 'workflow-core@localhost',
	GIT_COMMITTER_NAME: 'workflow-core',
	GIT_COMMITTER_EMAIL: 'workflow-core@localhost',
};

// Runs `fn(env)` with a temporary index file, so the real index does not change.
function withTempIndex(fn) {
	const dir = mkdtempSync(join(tmpdir(), 'wc-index-'));
	try {
		return fn({ ...IDENTITY, GIT_INDEX_FILE: join(dir, 'index') });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

// The diff of `files` (repo-relative) between `commit` and the work tree, also for untracked files.
export function diffSince(repo, commit, files) {
	return withTempIndex(env => {
		if (git(repo, ['read-tree', commit], { env }) === null) return '';
		git(repo, ['add', '-A', '--', ...files], { env });
		return git(repo, ['diff', '--cached', commit, '--', ...files], { env }) ?? '';
	});
}

// A commit of the work tree, kept by `ref`. It uses a temporary index, so the real index, the work
// tree, HEAD and the branches do not change. Returns the commit sha, or null when git fails.
export function snapshotTree(repo, ref) {
	return withTempIndex(env => {
		const head = git(repo, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])?.trim();
		if (head && git(repo, ['read-tree', 'HEAD'], { env }) === null) return null;
		if (git(repo, ['add', '-A'], { env }) === null) return null;
		const tree = git(repo, ['write-tree'], { env })?.trim();
		if (!tree) return null;
		const parent = head ? ['-p', head] : [];
		const commit = git(repo, ['commit-tree', tree, ...parent, '-m', 'workflow-core red snapshot'], {
			env,
		})?.trim();
		if (!commit || git(repo, ['update-ref', ref, commit]) === null) return null;
		return commit;
	});
}

// Runs `fn(copyPath)` in a temporary worktree of `commit`. The copy has the current version of each
// test file (repo-relative), without the ones that are deleted, and links to the ignored dependency
// dirs of the repo. The worktree is always removed.
export async function withCopy(repo, commit, testFiles, fn) {
	// A real path: tools print real paths, and tmpdir() can be under a symlink (/var on macOS).
	const copy = realpathSync(mkdtempSync(join(tmpdir(), 'wc-copy-')));
	try {
		if (git(repo, ['worktree', 'add', '--detach', copy, commit]) === null) {
			throw new Error(`cannot make a worktree of ${commit}`);
		}
		for (const file of testFiles) {
			const target = join(copy, file);
			if (existsSync(join(repo, file))) {
				mkdirSync(dirname(target), { recursive: true });
				cpSync(join(repo, file), target);
			} else {
				rmSync(target, { force: true });
			}
		}
		const ignored = gitList(repo, [
			'ls-files',
			'--others',
			'--ignored',
			'--exclude-standard',
			'--directory',
		]);
		for (const entry of ignored) {
			const isDir = entry.endsWith('/');
			const rel = isDir ? entry.slice(0, -1) : entry;
			if (!(isDir ? DEP_DIRS : DEP_FILES).has(basename(rel))) continue;
			mkdirSync(dirname(join(copy, rel)), { recursive: true });
			symlinkSync(join(repo, rel), join(copy, rel));
		}
		return await fn(copy);
	} finally {
		git(repo, ['worktree', 'remove', '--force', copy]);
		rmSync(copy, { recursive: true, force: true });
	}
}

// The repo-relative paths that differ between `commit` and the work tree, also for untracked files.
export function changedSince(repo, commit) {
	return withTempIndex(env => {
		if (git(repo, ['read-tree', commit], { env }) === null) return [];
		git(repo, ['add', '-A'], { env });
		const out = git(repo, ['diff', '--cached', '--name-only', '-z', commit], { env });
		return (out ?? '').split('\0').filter(Boolean);
	});
}
