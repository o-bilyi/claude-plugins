import {
	constants,
	cpSync,
	existsSync,
	lstatSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	realpathSync,
	rmSync,
	symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, sep } from 'node:path';
import { git, gitList, gitTry } from './git.mjs';

const DEP_DIRS = new Set(['node_modules', '.venv', 'venv']);
const DEP_FILES = new Set(['.pnp.cjs', '.pnp.loader.mjs']);
const IDENTITY = {
	GIT_AUTHOR_NAME: 'workflow-core',
	GIT_AUTHOR_EMAIL: 'workflow-core@localhost',
	GIT_COMMITTER_NAME: 'workflow-core',
	GIT_COMMITTER_EMAIL: 'workflow-core@localhost',
};
// A copy of builds: it shares the disk blocks where the file system can, and relative links stay.
const COPY = { recursive: true, mode: constants.COPYFILE_FICLONE, verbatimSymlinks: true };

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

// The ignored files and folders of the repo, or of `paths` in it. A folder ends with `/`. No `--` here:
// `gitList` adds `-z` at the end.
const ignoredIn = (repo, paths = []) =>
	gitList(repo, [
		'ls-files',
		'--others',
		'--ignored',
		'--exclude-standard',
		'--directory',
		...paths,
	]);

// The workspace links of a `node_modules` folder (`rel`) and of its scope folders: the name of each
// link -> the repo-relative path of its package. A workspace package is in the repo, outside
// `node_modules`.
function workspaceLinks(repo, rel) {
	const root = realpathSync(repo);
	const links = new Map();
	const read = scope => {
		for (const entry of readdirSync(join(repo, rel, scope))) {
			if (entry.startsWith('.')) continue;
			const name = join(scope, entry);
			const path = join(repo, rel, name);
			if (!scope && entry.startsWith('@')) read(entry);
			else if (lstatSync(path).isSymbolicLink() && existsSync(path)) {
				const target = relative(root, realpathSync(path));
				const parts = target.split(sep);
				if (parts[0] !== '..' && !parts.includes('node_modules')) links.set(name, target);
			}
		}
	};
	read('');
	return links;
}

// Makes a real `node_modules` folder (`rel`) in the copy, with real scope folders for the workspace
// links. Each workspace package links to its place in the copy, each other entry to the real one.
function linkModules(repo, rel, copy, links) {
	const scopes = new Set([...links.keys()].map(dirname));
	const link = scope => {
		mkdirSync(join(copy, rel, scope), { recursive: true });
		for (const entry of readdirSync(join(repo, rel, scope))) {
			const name = join(scope, entry);
			if (scopes.has(name)) link(name);
			else {
				const target = links.has(name) ? join(copy, links.get(name)) : join(repo, rel, name);
				symlinkSync(target, join(copy, rel, name));
			}
		}
	};
	link('');
}

// Saves the ignored folders of the workspace packages of `repo` in `dest`: the builds that the tests see
// now. Single ignored files, such as `.env`, stay out. With no workspace package there is no `dest`.
export function saveBuilds(repo, dest) {
	rmSync(dest, { recursive: true, force: true });
	const packages = new Set(
		ignoredIn(repo)
			.filter(entry => entry.endsWith('/') && basename(entry) === 'node_modules')
			.flatMap(entry => [...workspaceLinks(repo, entry).values()])
			// The package of the repo root has the path ''.
			.map(path => path || '.')
	);
	if (!packages.size) return;
	try {
		mkdirSync(dest, { recursive: true });
		for (const entry of ignoredIn(repo, [...packages])) {
			if (!entry.endsWith('/') || entry.split('/').some(part => DEP_DIRS.has(part))) continue;
			cpSync(join(repo, entry), join(dest, entry), {
				...COPY,
				filter: source => !DEP_DIRS.has(basename(source)),
			});
		}
	} catch (error) {
		// A part of the builds is worse than none: without `dest` the copy links the real packages.
		rmSync(dest, { recursive: true, force: true });
		console.error(`the builds of ${repo} are not saved: ${error.message}`);
	}
}

// Writes the files of `commit` to the folder `copy`, with no worktree. Returns the error text of git when
// it cannot.
function checkoutTree(repo, commit, copy) {
	return withTempIndex(
		env =>
			gitTry(repo, ['read-tree', commit], { env }).error ??
			gitTry(repo, ['checkout-index', '-a', `--prefix=${copy}/`], { env }).error
	);
}

// Runs `fn(copyPath)` in a temporary worktree of `commit`, or in a folder with its files when git cannot
// add the worktree. The copy has the current version of each
// test file (repo-relative), without the ones that are deleted, and links to the ignored dependency
// dirs of the repo. With the folder `builds` of `saveBuilds`, the workspace packages are the ones of the
// copy, with these builds. The copy is always removed.
export async function withCopy(repo, commit, testFiles, fn, builds) {
	// A real path: tools print real paths, and tmpdir() can be under a symlink (/var on macOS).
	const copy = realpathSync(mkdtempSync(join(tmpdir(), 'wc-copy-')));
	try {
		const added = gitTry(repo, ['worktree', 'add', '--detach', copy, commit]);
		if (added.error) {
			rmSync(copy, { recursive: true, force: true });
			mkdirSync(copy);
			const failed = checkoutTree(repo, commit, copy);
			if (failed) throw new Error(`cannot make a worktree of ${commit}: ${added.error}; ${failed}`);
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
		const saved = Boolean(builds) && existsSync(builds);
		for (const entry of ignoredIn(repo)) {
			const isDir = entry.endsWith('/');
			const rel = isDir ? entry.slice(0, -1) : entry;
			if (!(isDir ? DEP_DIRS : DEP_FILES).has(basename(rel))) continue;
			mkdirSync(dirname(join(copy, rel)), { recursive: true });
			const links = saved && basename(rel) === 'node_modules' && workspaceLinks(repo, rel);
			if (links?.size) linkModules(repo, rel, copy, links);
			else symlinkSync(join(repo, rel), join(copy, rel));
		}
		if (saved) cpSync(builds, copy, COPY);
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
		const out = git(repo, ['diff', '--cached', '--name-only', '--no-renames', '-z', commit], {
			env,
		});
		return (out ?? '').split('\0').filter(Boolean);
	});
}
