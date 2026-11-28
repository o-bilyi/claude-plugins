import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { splitSegments } from './guards.mjs';
import { currentEntries, entryPath } from './touched.mjs';

const DIR = 'sessions';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const safeId = id => (typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null);
const sessionFile = (repo, id) => join(repo.state, DIR, id);
const isInside = rel =>
	rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);

function realFile(file) {
	if (existsSync(file)) return realpathSync(file);
	const dir = dirname(file);
	return existsSync(dir) ? join(realpathSync(dir), basename(file)) : file;
}

function repoFor(model, abs) {
	let best = null;
	for (const repo of Object.values(model.repos)) {
		if (!repo.state || !isInside(relative(repo.path, abs))) continue;
		if (!best || repo.path.length > best.path.length) best = repo;
	}
	return best;
}

function prune(dir, now) {
	for (const name of readdirSync(dir)) {
		const file = join(dir, name);
		try {
			if (now - statSync(file).mtimeMs > MAX_AGE_MS) rmSync(file, { force: true });
		} catch {
			// Another session may have removed it.
		}
	}
}

// Records that session `id` edited `file`, as a path relative to the file's repo.
export function recordEdit(model, id, file, now = Date.now()) {
	const sid = safeId(id);
	if (!sid || typeof file !== 'string' || file === '') return null;
	const abs = realFile(resolve(model.root, file));
	const repo = repoFor(model, abs);
	if (!repo) return null;
	const rel = relative(repo.path, abs).split(sep).join('/');
	const dir = join(repo.state, DIR);
	mkdirSync(dir, { recursive: true });
	prune(dir, now);
	const target = sessionFile(repo, sid);
	const known = existsSync(target) ? readFileSync(target, 'utf8').split('\n') : [];
	if (!known.includes(rel)) appendFileSync(target, `${rel}\n`);
	return { repo: repo.key, path: rel };
}

// Map of repo key → Set of repo-relative paths session `id` edited; null when it edited nothing.
export function sessionFiles(model, id) {
	const sid = safeId(id);
	if (!sid) return null;
	const result = {};
	let any = false;
	for (const [key, repo] of Object.entries(model.repos)) {
		const file = repo.state && sessionFile(repo, sid);
		const paths =
			file && existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
		result[key] = new Set(paths);
		any ||= paths.length > 0;
	}
	return any ? result : null;
}

// Commands that only read: a Bash command made of these segments gets no snapshot.
const READ_ONLY = new Set([
	'cat',
	'cd',
	'echo',
	'grep',
	'head',
	'ls',
	'pwd',
	'rg',
	'stat',
	'tail',
	'test',
	'tree',
	'wc',
	'which',
	'true',
	'false',
	'sort',
	'uniq',
	'cut',
	'tr',
	'diff',
	'file',
	'du',
	'printf',
	'jq',
]);
const READ_ONLY_GIT = new Set([
	'blame',
	'branch',
	'diff',
	'grep',
	'log',
	'ls-files',
	'rev-parse',
	'show',
	'status',
]);

function readOnlySegment(segment) {
	const words = segment
		.replace(/(["'])([\s\S]*?)\1/g, (_, quote, text) => text.replace(/\s/g, '_') || 'Q')
		.split(/\s+/)
		.filter(Boolean);
	while (/^[A-Za-z_]\w*=/.test(words[0] ?? '')) words.shift();
	const [cmd, ...rest] = words;
	if (!cmd) return true;
	if (cmd === 'git') {
		const sub = rest.filter((w, i) => !w.startsWith('-') && rest[i - 1] !== '-C')[0];
		return READ_ONLY_GIT.has(sub) && !(sub === 'branch' && rest.some(w => /^-[dDmMcC]/.test(w)));
	}
	if (cmd === 'find') return !rest.some(w => /^-(exec|execdir|delete|ok|fprint)/.test(w));
	if (cmd === 'node') return /(^|\/)wc\.mjs"?$/.test(rest[0] ?? '');
	return READ_ONLY.has(cmd);
}

// True when each segment of the command only reads, and it writes no file with `>`.
export function isReadOnlyCommand(command) {
	if (typeof command !== 'string') return false;
	const text = command.replace(/\d*>&\d/g, '').replace(/\d*>\s*\/dev\/null/g, '');
	if (/>/.test(text.replace(/(["'])[\s\S]*?\1/g, ''))) return false;
	return splitSegments(text).every(readOnlySegment);
}

const snapshotFile = (repo, sid, tid) => join(repo.state, DIR, `${sid}.${tid}.pre`);

// Before a Bash command: keep the working tree entries of each repo.
export function saveBashSnapshot(model, id, toolId) {
	const sid = safeId(id);
	const tid = safeId(toolId);
	if (!sid || !tid) return false;
	for (const repo of Object.values(model.repos)) {
		if (!repo.state) continue;
		mkdirSync(join(repo.state, DIR), { recursive: true });
		writeFileSync(snapshotFile(repo, sid, tid), JSON.stringify(currentEntries(repo)));
	}
	return true;
}

// After a Bash command: record each file whose entry changed, appeared or went away as an edit of
// the session. Returns the repo-relative paths per repo key.
export function recordBashChanges(model, id, toolId) {
	const sid = safeId(id);
	const tid = safeId(toolId);
	const recorded = {};
	if (!sid || !tid) return recorded;
	for (const [key, repo] of Object.entries(model.repos)) {
		const file = repo.state && snapshotFile(repo, sid, tid);
		if (!file || !existsSync(file)) continue;
		let before;
		try {
			before = new Set(JSON.parse(readFileSync(file, 'utf8')));
		} catch {
			before = null;
		}
		rmSync(file, { force: true });
		if (!before) continue;
		const after = new Set(currentEntries(repo));
		const changed = new Set();
		for (const entry of after) if (!before.has(entry)) changed.add(entryPath(entry));
		for (const entry of before) if (!after.has(entry)) changed.add(entryPath(entry));
		for (const path of changed) recordEdit(model, sid, join(repo.path, path));
		if (changed.size) recorded[key] = [...changed];
	}
	return recorded;
}
