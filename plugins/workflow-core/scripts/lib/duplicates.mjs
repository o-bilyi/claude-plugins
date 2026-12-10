import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isTestFile } from './coverage.mjs';
import { git, gitList } from './git.mjs';

const CODE = /\.(js|mjs|cjs|ts|tsx)$/;
const MIN_LINES = 5;
const FUNCTION_HEAD =
	/^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s*(\w+)[^{\n]*\{|^(?:export\s+)?const\s+(\w+)\s*=\s*(?:async\s*)?\([^)\n]*\)\s*=>\s*\{/gm;
const EXPORT = /^export\s+(?:async\s+)?(?:function\s*\*?|const|let|var|class)\s+(\w+)/gm;

const skipped = path => isTestFile(path) || path.split('/').includes('fixtures');
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

// The text between the brace at `open` and its match. Braces in strings and comments are not told apart.
function braceBody(text, open) {
	let depth = 0;
	for (let i = open; i < text.length; i++) {
		if (text[i] === '{') depth++;
		else if (text[i] === '}' && --depth === 0) return text.slice(open + 1, i);
	}
	return null;
}

// The top-level functions of a text with 5 or more non-empty body lines: whitespace is ignored.
function functions(text) {
	const found = [];
	for (const m of text.matchAll(FUNCTION_HEAD)) {
		const body = braceBody(text, m.index + m[0].length - 1);
		const lines = (body ?? '')
			.split('\n')
			.map(l => l.replace(/\s+/g, ' ').trim())
			.filter(Boolean);
		if (lines.length >= MIN_LINES) {
			found.push({ name: m[1] ?? m[2], line: lineOf(text, m.index), body: lines.join('\n') });
		}
	}
	return found;
}

function readText(path) {
	try {
		return readFileSync(path, 'utf8');
	} catch {
		return null;
	}
}

// The tracked and untracked JS/TS files of the repo: project path → text.
function repoCode(model, repo) {
	const files = [
		...gitList(repo.path, ['ls-files']),
		...gitList(repo.path, ['ls-files', '--others', '--exclude-standard']),
	].filter(f => CODE.test(f));
	return files.flatMap(f => {
		const text = readText(join(repo.path, f));
		return text === null ? [] : [{ path: relative(model.root, join(repo.path, f)), text }];
	});
}

// The touched JS/TS files that are not tests: { path, file, text, old } with the HEAD text of the file.
function changedCode(model, touchedResult) {
	return Object.entries(touchedResult.repos).flatMap(([key, result]) => {
		const repo = model.repos[key];
		return result.files
			.filter(f => CODE.test(f) && !skipped(f))
			.flatMap(file => {
				const text = readText(join(repo.path, file));
				if (text === null) return [];
				const path = relative(model.root, join(repo.path, file));
				return [{ repo, path, text, old: git(repo.path, ['show', `HEAD:${file}`]) ?? '' }];
			});
	});
}

// The JS/TS files of each repo, read once for one call: repo path -> [{ path, text }].
function repoIndex(model) {
	const cache = new Map();
	return repo => {
		if (!cache.has(repo.path)) cache.set(repo.path, repoCode(model, repo));
		return cache.get(repo.path);
	};
}

// The bodies of the functions of the files that are not tests: body -> each { path, line }.
function bodyIndex(files) {
	const bodies = new Map();
	for (const f of files) {
		if (skipped(f.path)) continue;
		for (const fn of functions(f.text)) {
			const list = bodies.get(fn.body) ?? [];
			list.push({ path: f.path, line: fn.line });
			bodies.set(fn.body, list);
		}
	}
	return bodies;
}

// Each function that the change adds and whose body equals the body of a function in another file.
// Two changed files that add the same body give one entry.
export function duplicates(model, touchedResult) {
	const found = [];
	const seen = new Set();
	const index = repoIndex(model);
	const bodies = new Map();
	for (const { repo, path, text, old } of changedCode(model, touchedResult)) {
		const had = new Set(functions(old).map(f => f.body));
		const added = functions(text).filter(f => !had.has(f.body));
		if (!added.length) continue;
		if (!bodies.has(repo.path)) bodies.set(repo.path, bodyIndex(index(repo)));
		for (const fn of added) {
			const other = bodies
				.get(repo.path)
				.get(fn.body)
				?.find(o => o.path !== path);
			if (!other) continue;
			const pair = `${[path, other.path].sort().join('\0')}\0${fn.body}`;
			if (seen.has(pair)) continue;
			seen.add(pair);
			found.push({ path, line: fn.line, name: fn.name, other: `${other.path}:${other.line}` });
		}
	}
	return found;
}

// Each export that the change adds to a non-test file and that no other file of the repo names.
export function unusedExports(model, touchedResult) {
	const found = [];
	const index = repoIndex(model);
	for (const { repo, path, text, old } of changedCode(model, touchedResult)) {
		const had = new Set([...old.matchAll(EXPORT)].map(m => m[1]));
		const added = [...text.matchAll(EXPORT)].filter(m => !had.has(m[1]));
		if (!added.length) continue;
		const others = index(repo).filter(f => f.path !== path);
		for (const m of added) {
			const word = new RegExp(`\\b${m[1]}\\b`);
			if (!others.some(f => word.test(f.text))) {
				found.push({ path, line: lineOf(text, m.index), name: m[1] });
			}
		}
	}
	return found;
}
