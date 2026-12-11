import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { splitSegments } from './guards.mjs';
import { currentEntries, entryPath } from './touched.mjs';

const DIR = 'sessions';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const safeId = id => (typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null);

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
		const dir = join(repo.state, DIR);
		mkdirSync(dir, { recursive: true });
		prune(dir, Date.now());
		writeFileSync(snapshotFile(repo, sid, tid), JSON.stringify(currentEntries(repo)));
	}
	return true;
}

// After a Bash command: find each file whose entry changed, appeared or went away. Returns the
// repo-relative paths per repo key.
export function bashChanges(model, id, toolId) {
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
		if (changed.size) recorded[key] = [...changed];
	}
	return recorded;
}
