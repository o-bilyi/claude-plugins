// Judges the changed test files of a run from their texts.

import { basename } from 'node:path';
import { isTestFile } from './coverage.mjs';

const IMPORTS =
	/^[ \t]*(?:import\s*\([^)]*\)|import\b(?:[^'";\n]*\{[^}]*\})?.*|from[ \t]+\S+[ \t]+import[ \t]+(?:\([^)]*\)|.*)|(?:const|let|var)\b[^=;]*=\s*(?:await\s+)?(?:require|import)\s*\(.*)/gm;
// The name that starts an assertion. A variable such as `expected = 1` is not one.
const START =
	/(?<![\w$])((?:assert|expect|should|must)[\w$]*(?![\w$]*[ \t]*[=:,;)\]}])|ok(?=[ \t]*\()|t\.(?:Error|Fatal)f?(?=\())/;
// A test call, the definition of a Python, Go or Swift test, or the mark of a Java, Rust or C# test.
const TEST_CALL =
	/((?<![\w$.])(?:Deno\.test|test|it)(?=(?:\.\w+)*[ \t]*\()|\bdef[ \t]+test|\bfunc[ \t]+[Tt]est|@\w*Test\b|#\[(?:\w+::)*test\b|\[(?:Fact|Theory|Test\w*)\b)/;
// An escaped character or a string: a bracket, a name or a line end in it does not count.
const STRING =
	/\\(?:\r\n|[\s\S])|"""(?:\\[\s\S]|[^\\])*?"""|'''(?:\\[\s\S]|[^\\])*?'''|'(?:\\[\s\S]|[^'\\\n])*'|"(?:\\[\s\S]|[^"\\\n])*"/;
// A template string, or a regex literal: a `/` where a value starts.
const SCRIPT_STRING =
	/`(?:\\[\s\S]|[^`\\])*`|\/(?<=(?:[(,=:[!&|?{;]|=>|\breturn)\s*\/)(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\//;

// The patterns of a language. A match has a group only when it is what the pattern looks for, not a string.
const syntax = (comment, skip) => {
	const pattern = wanted => new RegExp(`${wanted.source}|${skip}`, 'g');
	return {
		comments: pattern(comment),
		names: pattern(START),
		calls: pattern(TEST_CALL),
		ends: pattern(/([([{])|([)\]}])|(;|\n(?!\s*\.))/),
		layout: pattern(/(\\\r?\n|\s+|,(?=\s*(?:[)\]}]|$)))/),
	};
};
const PYTHON = syntax(/(#.*)/, STRING.source);
const OTHER = syntax(/(\/\/.*|\/\*[\s\S]*?\*\/)/, `${STRING.source}|${SCRIPT_STRING.source}`);

const replaceCounted = (text, pattern, by) =>
	text.replace(pattern, (match, counted) => (counted === undefined ? match : by));

// Where the assertion at `from` ends: at a `;`, a line end that no `.` line follows or a bracket of the
// code around it, all outside its own brackets. With brackets that never close: the end.
function endOf(code, from, ends) {
	let depth = 0;
	ends.lastIndex = from;
	for (let m = ends.exec(code); m; m = ends.exec(code)) {
		const [, open, close, end] = m;
		if (open) depth++;
		else if (close && depth) depth--;
		else if (!depth && (close || end)) return m.index;
	}
	return code.length;
}

const entry = (file, text, key) => ({ file, text: text.replace(/\s+/g, ' ').trim(), key });

const syntaxOf = file => (file.endsWith('.py') ? PYTHON : OTHER);
// The text without its imports and comments.
const codeOf = ({ file, text }) =>
	replaceCounted(text.replace(IMPORTS, ''), syntaxOf(file).comments, ' ');

function assertions({ file, text }) {
	const { names, ends, layout } = syntaxOf(file);
	const code = codeOf({ file, text });
	const found = [];
	let at = 0;
	for (const m of code.matchAll(names)) {
		if (!m[1] || m.index < at) continue;
		at = endOf(code, m.index, ends);
		const assertion = code.slice(m.index, at);
		found.push(entry(file, assertion, replaceCounted(assertion, layout, '')));
	}
	return found;
}

// The lines that are not empty and not imports.
const lines = ({ file, text }) =>
	text
		.replace(IMPORTS, '')
		.split('\n')
		.map(line => entry(file, line, line.trim()))
		.filter(line => line.key);

// A filter that is true for an entry as often as `entries` has its key.
function taker(entries) {
	const left = new Map();
	for (const { key } of entries) left.set(key, (left.get(key) ?? 0) + 1);
	return ({ key }) => {
		const count = left.get(key) ?? 0;
		left.set(key, count - 1);
		return count > 0;
	};
}

// The first entry of `wanted` that `got` does not have, as multisets.
function missing(wanted, got) {
	const has = taker(got);
	return wanted.find(item => !has(item));
}

// Whether the name or the code of the file shows a test. A test directory alone does not: it has helpers.
// A test name counts only with a bracket or a quote in the code: a file with none has no test.
function hasTests(file) {
	const code = codeOf(file);
	if (isTestFile(basename(file.file)) && /[('"`]/.test(code)) return true;
	return [...code.matchAll(syntaxOf(file.file).calls)].some(m => m[1]);
}

// Why the script cannot judge a change of this file, or null: it has no assertion to compare.
function unreadable(file) {
	if (file.file.endsWith('.snap')) return 'a snapshot changed';
	return hasTests(file) && !assertions(file).length
		? 'a test with no known assertion changed'
		: null;
}

// Each argument is a list of `{ file, text }`: `start` has the files at the start of the run, `before`
// at the red call, `now` in the work tree. Returns `{ reason }` when the change needs the user, else
// null. All files count together, so a test can move. An old line is in `start` and in `before`. A file
// with no test and no assertion is a helper: its old lines do not count.
export function judgeTests({ start, before, now }) {
	const assertion = missing(before.flatMap(assertions), now.flatMap(assertions));
	if (assertion) {
		return { reason: `${assertion.file}: an assertion is gone or changed: ${assertion.text}` };
	}
	for (const file of before) {
		const why = unreadable(file);
		if (why && now.find(f => f.file === file.file)?.text !== file.text) {
			return { reason: `${file.file}: ${why}` };
		}
	}
	const old = before
		.filter(file => assertions(file).length)
		.flatMap(lines)
		.filter(taker(start.flatMap(lines)));
	const line = missing(old, now.flatMap(lines));
	return line ? { reason: `${line.file}: an old line is gone or changed: ${line.text}` } : null;
}
