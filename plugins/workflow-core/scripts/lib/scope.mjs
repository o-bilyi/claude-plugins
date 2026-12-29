import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { depNames, isManifest, manifestChanges } from './deps.mjs';
import { git, hashObject, refExists } from './git.mjs';
import { normalizeTrigger } from './config.mjs';
import { matchesAny } from './shell.mjs';
import { entryPath, readDirty, touched } from './touched.mjs';

const OUT_OF_SCOPE = /^#{1,6}\s.*\b(out of scope|non-goals?)\b/i;
const HEADING = /^#{1,6}\s/;
const BOLD_OUT_OF_SCOPE = /^\s*[-*]?\s*\*\*(out of scope|non-goals?)\b/i;
const BOLD_PART = /^\s*[-*]?\s*\*\*[^*]+\*\*/;

// A backticked token is a path when it ends in / or has a lowercase extension. Tokens such as
// `Array.isArray`, globs and URLs are not paths.
export function asPath(raw) {
	const token = raw.replace(/^\.\//, '').replace(/[:,;]$/, '');
	if (/[*?{}<>()]/.test(token) || /^[a-z]+:\/\//i.test(token)) return null;
	if (token.endsWith('/')) return token;
	return /(^|\/)[\w.-]*[\w-]\.[a-z0-9]+$/.test(token) ? token : null;
}

// Splits a plan into the parts that name the work and the "Out of scope" part. The out-of-scope part
// is a heading (`## Out of scope`) or a bold list item (`- **Out of scope:**`), up to the next part.
// `work` has the lines of each work part, with the heading of the part.
function planParts(text) {
	const parts = { work: [], outOfScope: [] };
	let current = 'work';
	for (const line of text.split('\n')) {
		if (HEADING.test(line)) {
			current = OUT_OF_SCOPE.test(line) ? 'outOfScope' : 'work';
			if (current === 'work') parts.work.push([]);
		} else if (BOLD_PART.test(line)) {
			current = BOLD_OUT_OF_SCOPE.test(line) ? 'outOfScope' : 'work';
		}
		if (current === 'work') {
			if (!parts.work.length) parts.work.push([]);
			parts.work.at(-1).push(line);
		} else parts.outOfScope.push(line);
	}
	return { work: parts.work, outOfScope: parts.outOfScope.join('\n') };
}

const FILES_PART = /\bfiles\b/i;

function pathsIn(text, { directories = true } = {}) {
	const paths = new Set();
	for (const m of text.matchAll(/`([^`\s]+)`/g)) {
		const path = asPath(m[1]);
		if (path && (directories || !path.endsWith('/'))) paths.add(path);
	}
	return [...paths];
}

// The paths of the work parts. A directory counts only on a `Files:` line or in a part whose heading
// has the word "files".
function workPaths(work) {
	return work.flatMap(lines => {
		const files = HEADING.test(lines[0]) && FILES_PART.test(lines[0]);
		return lines.flatMap(line => pathsIn(line, { directories: files || /\bFiles:/.test(line) }));
	});
}

// The paths that the plan names for the work, and the paths that its "Out of scope" part names and
// the work does not.
export function planPaths(text) {
	const { work, outOfScope } = planParts(text);
	const paths = [...new Set(workPaths(work))];
	return { paths, forbidden: pathsIn(outOfScope).filter(p => !paths.includes(p)) };
}

// A touched project-relative file is in the plan when a plan path names it, names it relative to its
// repo (multi-repo plans), or is a directory that holds it.
export function inPlan(file, paths, repoPrefix = '') {
	const repoRel = repoPrefix && file.startsWith(repoPrefix) ? file.slice(repoPrefix.length) : file;
	return paths.some(p =>
		p.endsWith('/') ? file.startsWith(p) || repoRel.startsWith(p) : file === p || repoRel === p
	);
}

const tokensIn = text => [...text.matchAll(/`([^`\n]+)`/g)].flatMap(m => depNames(m[1].trim()));

// The dependency changes of the touched manifests (package.json, go.mod, requirements.txt), split by
// the plan: named in the work, named only in the out-of-scope part, or not named.
function depScope(model, touchedResult, text) {
	const { work, outOfScope } = planParts(text);
	const named = new Set(tokensIn(work.flat().join('\n')));
	const outside = new Set(tokensIn(outOfScope));
	const deps = { planned: [], extra: [], forbidden: [] };
	for (const [key, result] of Object.entries(touchedResult.repos)) {
		const repo = model.repos[key];
		const blobs = repo ? dirtyBlobs(repo) : new Map();
		for (const file of result.files.filter(isManifest)) {
			const at = relative(model.root, join(repo.path, file));
			for (const change of manifestChanges(repo.path, file, blobs.get(file))) {
				const entry = { file: at, ...change };
				if (named.has(change.name)) deps.planned.push(entry);
				else if (outside.has(change.name)) deps.forbidden.push(entry);
				else deps.extra.push(entry);
			}
		}
	}
	return deps;
}

export const QUICK_LIMITS = { units: 1, files: 3 };

// `own` are the files that the close stages of the run wrote: they count as planned.
export function scope(model, touchedResult, text, { mode, own = [] } = {}) {
	const { paths, forbidden: forbiddenPaths } = planPaths(text);
	const deps = depScope(model, touchedResult, text);
	const planned = [];
	const extra = [];
	const forbidden = [];
	for (const [key, repo] of Object.entries(touchedResult.repos)) {
		const prefix = key === '.' ? '' : `${key}/`;
		for (const file of repo.projectFiles) {
			if (own.includes(file)) planned.push(file);
			else if (inPlan(file, forbiddenPaths, prefix) && !inPlan(file, paths, prefix))
				forbidden.push(file);
			else if (paths.length === 0 || inPlan(file, paths, prefix)) planned.push(file);
			else extra.push(file);
		}
	}
	const result = {
		ok:
			extra.length === 0 &&
			forbidden.length === 0 &&
			deps.extra.length === 0 &&
			deps.forbidden.length === 0,
		paths,
		planned,
		extra,
		forbidden,
		deps,
	};
	if (mode === 'quick') {
		const units = touchedResult.units.length;
		const files = touchedResult.files.length;
		const depChanges = deps.planned.length + deps.extra.length + deps.forbidden.length;
		if (units > QUICK_LIMITS.units || files > QUICK_LIMITS.files || depChanges > 0) {
			result.quickExceeded = { units, files, deps: depChanges };
		}
	}
	return result;
}

export function renderScope(result) {
	const lines = [];
	if (result.paths.length === 0) lines.push('The plan names no file paths: scope not checked.');
	else {
		lines.push(`in the plan: ${result.planned.length} file(s)`);
		if (result.extra.length) lines.push('not in the plan:', ...result.extra.map(f => `  ${f}`));
	}
	if (result.forbidden.length) {
		lines.push('out of scope in the plan:', ...result.forbidden.map(f => `  ${f}`));
	}
	const dep = d =>
		`  ${d.file}: ${d.change} ${d.name}${d.from ? ` ${d.from}` : ''}${d.from && d.to ? ' →' : ''}${d.to ? ` ${d.to}` : ''}`;
	const { deps } = result;
	if (deps.planned.length) lines.push(`dependency changes in the plan: ${deps.planned.length}`);
	if (deps.extra.length) lines.push('dependency changes not in the plan:', ...deps.extra.map(dep));
	if (deps.forbidden.length) {
		lines.push('dependency changes out of scope in the plan:', ...deps.forbidden.map(dep));
	}
	if (result.paths.length && result.ok) lines.push('Every touched file is in the plan.');
	if (result.quickExceeded) {
		const { units, files, deps: n } = result.quickExceeded;
		const why = n ? `, ${n} dependency change(s)` : '';
		lines.push(
			`MODE: full (quick limits exceeded: ${units} unit(s), ${files} file(s)${why}; the limit is ${QUICK_LIMITS.units} unit, ${QUICK_LIMITS.files} files and no dependency changes)`
		);
	}
	return lines.join('\n');
}

function countLines(abs) {
	try {
		if (!statSync(abs).isFile()) return null;
		const buf = readFileSync(abs);
		if (buf.includes(0)) return null;
		const text = buf.toString('utf8');
		return text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
	} catch {
		return null;
	}
}

// The content of each file that was dirty at preflight: path → blob, or '' when the file was
// absent. A file without a stored blob (a preflight from before 0.14.0) is left out, so it falls back
// to HEAD.
function dirtyBlobs(repo) {
	const blobs = new Map();
	for (const entry of readDirty(repo.state) ?? []) {
		const sha = entry.slice(0, entry.indexOf(' '));
		if (sha === 'deleted') blobs.set(entryPath(entry), '');
		else if (git(repo.path, ['cat-file', '-e', sha]) !== null) blobs.set(entryPath(entry), sha);
	}
	return blobs;
}

// Lines from the preflight blob to the file now. The empty blob stands for an absent file.
function blobStat(repo, file, from) {
	const empty = git(repo.path, ['hash-object', '-w', '--stdin'], { input: '' })?.trim();
	const to = existsSync(join(repo.path, file))
		? hashObject(repo.path, [file], { write: true })[0]
		: empty;
	const line = git(repo.path, ['diff', '--numstat', from || empty, to])?.split('\n')[0];
	if (!line) return null;
	const [added, deleted] = line.split('\t');
	return {
		added: added === '-' ? null : Number(added),
		deleted: deleted === '-' ? null : Number(deleted),
	};
}

// The reviewers of the config that have one of the files (relative to the project root) in their paths.
export function matchedReviewers(model, config, files) {
	return config.reviewers.filter(
		r =>
			r.agent !== 'workflow-core:simplifier' &&
			files.some(f => matchesAny(f, r.paths.map(normalizeTrigger)))
	);
}

// Added and deleted lines per touched file, against HEAD. A file that was dirty at preflight
// counts from that content, so changes from before the task are left out.
export function diffstat(model, touchedResult) {
	const files = [];
	for (const [key, result] of Object.entries(touchedResult.repos)) {
		const repo = model.repos[key];
		if (result.files.length === 0) continue;
		const dirty = dirtyBlobs(repo);
		const hasHead = refExists(repo.path, 'HEAD');
		const out = hasHead
			? (git(repo.path, ['diff', '--numstat', '--no-renames', 'HEAD', '--', ...result.files]) ?? '')
			: '';
		const stats = new Map();
		for (const line of out.split('\n').filter(Boolean)) {
			const [added, deleted, ...rest] = line.split('\t');
			stats.set(rest.join('\t'), {
				added: added === '-' ? null : Number(added),
				deleted: deleted === '-' ? null : Number(deleted),
			});
		}
		for (const file of result.files) {
			const abs = join(repo.path, file);
			let stat = dirty.has(file) ? blobStat(repo, file, dirty.get(file)) : stats.get(file);
			if (!stat && !dirty.has(file) && existsSync(abs))
				stat = { added: countLines(abs), deleted: 0 };
			if (!stat) continue;
			files.push({ file: relative(model.root, abs), ...stat });
		}
	}
	const sum = key => files.reduce((n, f) => n + (f[key] ?? 0), 0);
	return { files, added: sum('added'), deleted: sum('deleted') };
}

export function renderDiffstat(result) {
	const lines = result.files.map(f => {
		const a = f.added === null ? 'bin' : `+${f.added}`;
		const d = f.deleted === null ? '' : ` -${f.deleted}`;
		return `${a}${d}\t${f.file}`;
	});
	lines.push(`total: +${result.added} -${result.deleted} in ${result.files.length} file(s)`);
	return lines.join('\n');
}
