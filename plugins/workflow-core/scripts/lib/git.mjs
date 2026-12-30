import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

// `{ out }` with the output of git, or `{ error }` with its error text on one line.
export function gitTry(cwd, args, { input, env } = {}) {
	try {
		const out = execFileSync('git', args, {
			cwd,
			input,
			env: env && { ...process.env, ...env },
			encoding: 'utf8',
			maxBuffer: 256 * 1024 * 1024,
			stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
		});
		return { out };
	} catch (error) {
		return { error: error.stderr?.trim().replace(/\s*\n\s*/g, ' ') || error.message };
	}
}

export function git(cwd, args, options) {
	return gitTry(cwd, args, options).out ?? null;
}

export function gitList(cwd, args) {
	return (git(cwd, [...args, '-z']) ?? '').split('\0').filter(Boolean);
}

export function toplevel(dir) {
	const out = git(dir, ['rev-parse', '--show-toplevel'])?.trim();
	if (!out) return null;
	try {
		return realpathSync(out);
	} catch {
		return null;
	}
}

export function gitPath(repo, name) {
	const out = git(repo, ['rev-parse', '--git-path', name])?.trim();
	return out ? resolve(repo, out) : null;
}

// A path in the git dir that all worktrees of the repo share.
export function commonGitPath(repo, name) {
	const out = git(repo, ['rev-parse', '--git-common-dir'])?.trim();
	return out ? resolve(repo, out, name) : null;
}

export function refExists(repo, ref) {
	return Boolean(git(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])?.trim());
}

// `write`: also store the blobs in the object database, so that a later diff can read them.
export function hashObject(repo, files, { write = false } = {}) {
	if (files.length === 0) return [];
	const flags = write ? ['-w'] : [];
	const out = git(repo, ['hash-object', ...flags, '--stdin-paths'], {
		input: `${files.join('\n')}\n`,
	});
	const hashes = (out ?? '').split('\n').filter(Boolean);
	if (hashes.length === files.length) return hashes;
	return files.map(file => git(repo, ['hash-object', ...flags, '--', file])?.trim() || null);
}
