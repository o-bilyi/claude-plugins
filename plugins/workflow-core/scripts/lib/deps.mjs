import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { git } from './git.mjs';

const NPM_SECTIONS = [
	'dependencies',
	'devDependencies',
	'peerDependencies',
	'optionalDependencies',
];

// name → version, with the section when it is not `dependencies` (`devDependencies ^1.0.0`).
function parseNpm(text) {
	let json;
	try {
		json = JSON.parse(text);
	} catch {
		return null;
	}
	const deps = new Map();
	for (const section of NPM_SECTIONS) {
		for (const [name, version] of Object.entries(json?.[section] ?? {})) {
			deps.set(name, section === 'dependencies' ? String(version) : `${section} ${version}`);
		}
	}
	return deps;
}

// The direct requirements of a go.mod. `// indirect` lines change with `go mod tidy`, so they are left out.
function parseGoMod(text) {
	const deps = new Map();
	let block = false;
	for (const raw of text.split('\n')) {
		const line = raw.trim();
		if (/^require\s*\($/.test(line)) block = true;
		else if (block && line === ')') block = false;
		else if (block || line.startsWith('require ')) {
			if (/\/\/\s*indirect\b/.test(line)) continue;
			const m = line.replace(/^require\s+/, '').match(/^(\S+)\s+(\S+)/);
			if (m) deps.set(m[1], m[2]);
		}
	}
	return deps;
}

// Python names compare without case, and `-`, `_` and `.` are the same.
export const pythonName = name => name.toLowerCase().replace(/[-_.]+/g, '-');

function parseRequirements(text) {
	const deps = new Map();
	for (const raw of text.split('\n')) {
		const line = raw.replace(/(^|\s)#.*$/, '').trim();
		if (!line || line.startsWith('-')) continue;
		const m = line.match(/^([A-Za-z0-9][A-Za-z0-9._-]*)(\[[^\]]*\])?\s*([^;]*)/);
		if (m) deps.set(pythonName(m[1]), m[3].trim() || '*');
	}
	return deps;
}

const MANIFESTS = {
	'package.json': parseNpm,
	'go.mod': parseGoMod,
	'requirements.txt': parseRequirements,
};

export const isManifest = file => Object.hasOwn(MANIFESTS, basename(file));

// The manifest before the task: its preflight blob when it was dirty, else HEAD. '' for a new file.
function before(repoPath, file, blob) {
	if (blob !== undefined)
		return blob === '' ? '' : (git(repoPath, ['cat-file', 'blob', blob]) ?? '');
	return git(repoPath, ['show', `HEAD:${file}`]) ?? '';
}

// The dependencies that a manifest adds, removes or changes. `blob`: the preflight blob of a file that
// was dirty before the task ('' when it was absent). A manifest that does not parse gives no changes.
export function manifestChanges(repoPath, file, blob) {
	const parse = MANIFESTS[basename(file)];
	const abs = join(repoPath, file);
	const read = text => (text.trim() === '' ? new Map() : parse(text));
	const now = read(existsSync(abs) ? readFileSync(abs, 'utf8') : '');
	const old = read(before(repoPath, file, blob));
	if (!now || !old) return [];
	const changes = [];
	for (const [name, version] of now) {
		if (!old.has(name)) changes.push({ name, change: 'added', to: version });
		else if (old.get(name) !== version) {
			changes.push({ name, change: 'changed', from: old.get(name), to: version });
		}
	}
	for (const [name, version] of old) {
		if (!now.has(name)) changes.push({ name, change: 'removed', from: version });
	}
	return changes;
}

// The dependency names that a backticked plan token can name: `date-fns`, `date-fns@3`,
// `@types/node@20`, `requests==2.31`, `github.com/pkg/errors v0.9.1`.
export function depNames(token) {
	const name = token
		.split(/\s/)[0]
		.replace(/(?<=.)@[^@/]*$/, '')
		.replace(/[=<>~!].*$/, '');
	return name ? [name, pythonName(name)] : [];
}
