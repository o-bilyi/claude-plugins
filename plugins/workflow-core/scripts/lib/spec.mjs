import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const QUOTES = ['"', "'", '`'];
const TEST_LINE = /\b(?:test|it|describe)\(/;
const LITERAL = /(['"`])((?:(?!\1).)*)\1/g;
const OVERLAP = 0.5;

const specFile = (repoPath, unit) => join(repoPath, 'docs', 'specs', `${unit}.md`);

export function readSpec(repoPath, unit) {
	const file = specFile(repoPath, unit);
	return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

export function writeSpec(repoPath, unit, entries) {
	const file = specFile(repoPath, unit);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, renderSpec(unit, entries));
}

// The entries of a spec file: `{ sid, title, file, test, run, date, doubt, source }`. `source` is the
// criterion text of a reworded entry.
export function parseSpec(text) {
	return text
		.split(/^### /m)
		.slice(1)
		.flatMap(block => {
			const head = block.match(/^(S\d+) (.*)$/m);
			const test = block.match(/^Test: (.+?) › "(.*)"$/m);
			if (!head || !test) return [];
			const run = block.match(/^Run: (.+?), (\S+)$/m);
			return [
				{
					sid: head[1],
					title: head[2],
					file: test[1],
					test: test[2],
					run: run?.[1] ?? '',
					date: run?.[2] ?? '',
					doubt: block.match(/^Doubt: (.+)$/m)?.[1],
					source: block.match(/^From: "(.*)"$/m)?.[1],
				},
			];
		});
}

function renderSpec(unit, entries) {
	const blocks = entries.map(e =>
		[
			`### ${e.sid} ${e.title}`,
			'',
			`Test: ${e.file} › "${e.test}"`,
			`Run: ${e.run}, ${e.date}`,
			...(e.doubt ? [`Doubt: ${e.doubt}`] : []),
			...(e.source && e.source !== e.title ? [`From: "${e.source}"`] : []),
			'',
		].join('\n')
	);
	return `# Spec: ${unit}\n\n${blocks.join('\n')}`;
}

// The test of a criterion: the first string literal with the word `id` on a line with `test(`, `it(` or
// `describe(`, in the files (relative to the repo). Null when none matches.
export function testOf(repoPath, testFiles, id) {
	const word = new RegExp(String.raw`\b${id}\b`);
	for (const file of testFiles) {
		const path = join(repoPath, file);
		if (!existsSync(path)) continue;
		for (const line of readFileSync(path, 'utf8').split('\n')) {
			if (!TEST_LINE.test(line)) continue;
			const title = [...line.matchAll(LITERAL)].map(m => m[2]).find(t => word.test(t));
			if (title) return { file, title };
		}
	}
	return null;
}

// The test file exists and holds the quoted title.
export function testExists(repoPath, entry) {
	const path = join(repoPath, entry.file);
	if (!existsSync(path)) return false;
	const body = readFileSync(path, 'utf8');
	return QUOTES.some(q => body.includes(`${q}${entry.test}${q}`));
}

const wordsOf = text => new Set(text.toLowerCase().match(/[a-z]{3,}/g) ?? []);

function shares(a, b) {
	const [x, y] = [wordsOf(a), wordsOf(b)];
	const shared = [...x].filter(w => y.has(w)).length;
	return shared > 0 && shared / Math.min(x.size, y.size) >= OVERLAP;
}

// What the criteria of the run (`found`: `{ id, text, file, title }`) do to the spec. `exists(entry)` tells
// if the test of an entry is still there. Pure: `new` criteria, `changed` entries (same test, other text
// than the one the entry was written from, kept as `source`),
// `stale` entries (no test) and `overlap` entries (same test file, or 50% shared words).
export function specDelta(entries, found, exists) {
	const same = f => entries.find(e => e.file === f.file && e.test === f.title);
	const fresh = found.filter(f => !same(f));
	const changed = found.flatMap(f =>
		same(f) && (same(f).source ?? same(f).title) !== f.text
			? [{ ...same(f), id: f.id, source: f.text }]
			: []
	);
	const stale = entries.filter(e => !exists(e));
	const overlap = entries.filter(
		e =>
			!stale.includes(e) &&
			fresh.some(f => f.file === e.file || shares(f.text, e.title)) &&
			!changed.some(c => c.sid === e.sid)
	);
	return { new: fresh, changed, stale, overlap };
}

// The lines of the `## Ops` part: `keep S3`, `replace S3 -> A7`, `reword S3: "<text>"`, `drop S3: <reason>`.
export function parseSpecOps(lines) {
	return lines
		.map(line => line.replace(/^-\s+/, '').trim())
		.filter(line => line !== 'none')
		.map(text => {
			let m = text.match(/^keep (S\d+)$/);
			if (m) return { kind: 'keep', sid: m[1] };
			m = text.match(/^replace (S\d+) -> (A\d+)$/);
			if (m) return { kind: 'replace', sid: m[1], id: m[2] };
			m = text.match(/^reword (S\d+):\s*"(.+)"$/);
			if (m) return { kind: 'reword', sid: m[1], text: m[2] };
			m = text.match(/^drop (S\d+):\s*(\S.*)$/);
			if (m) return { kind: 'drop', sid: m[1], reason: m[2] };
			return { kind: 'bad', text };
		});
}

// The reasons why the ops are not valid; none when they are. An op can name only the entries of the delta.
export function validateSpecOps(ops, delta, entries) {
	const sids = new Set(entries.map(e => e.sid));
	const candidates = new Set([...delta.changed, ...delta.stale, ...delta.overlap].map(e => e.sid));
	const newIds = new Set([...delta.new, ...delta.changed].map(f => f.id));
	const stale = new Set(delta.stale.map(e => e.sid));
	return ops.flatMap(op => {
		if (op.kind === 'bad') return [`${op.text}: not a spec op`];
		if (!sids.has(op.sid)) return [`${op.sid}: no such entry`];
		if (op.kind !== 'keep' && !candidates.has(op.sid)) return [`${op.sid}: not an entry in doubt`];
		if (op.kind === 'keep' && stale.has(op.sid))
			return [`${op.sid}: the test of the entry is gone`];
		if (op.kind === 'replace' && !newIds.has(op.id)) return [`${op.id}: not a new criterion`];
		return [];
	});
}

// New entries get the IDs after the highest S-ID of the file.
function withNew(entries, found, meta) {
	let n = Math.max(0, ...entries.map(e => Number(e.sid.slice(1))));
	return [
		...entries,
		...found.map(f => ({
			sid: `S${++n}`,
			title: f.text,
			file: f.file,
			test: f.title,
			run: meta.runId,
			date: meta.date,
		})),
	];
}

// The new entries are added and each `reword` applies at once: the entry keeps the criterion text it was
// written from. A changed entry takes the new criterion text as its source, so the next run does not list
// it again. A stale entry gets a `Doubt:` line: it stays marked when the user does not approve its drop.
// A `drop` and a `replace` are `pending`: the user approves them. `replace S3 -> A7` drops S3, and A7 is
// a new entry.
export function applySpec(entries, delta, ops, meta) {
	const stale = new Set(delta.stale.map(e => e.sid));
	const reworded = entries.map(e => {
		const op = ops.find(o => o.kind === 'reword' && o.sid === e.sid);
		const changed = delta.changed.find(c => c.sid === e.sid);
		const marked = stale.has(e.sid) ? { ...e, doubt: 'the test is gone' } : e;
		if (!op && !changed) return marked;
		return {
			...marked,
			title: op?.text ?? e.title,
			source: changed?.source ?? e.source ?? e.title,
		};
	});
	const pending = ops
		.filter(o => o.kind === 'drop' || o.kind === 'replace')
		.map(o => ({ sid: o.sid, text: o.kind === 'drop' ? o.reason : `replaced by ${o.id}` }));
	return { entries: withNew(reworded, delta.new, meta), pending };
}

// The ops are not valid: the new entries are added, and each other entry that the delta names gets a
// `Doubt:` line.
export function fallbackSpec(entries, delta, meta) {
	const reason = new Map([
		...delta.overlap.map(e => [e.sid, 'overlaps a new test']),
		...delta.changed.map(e => [e.sid, `the criterion text changed (${e.id})`]),
		...delta.stale.map(e => [e.sid, 'the test is gone']),
	]);
	const marked = entries.map(e => (reason.has(e.sid) ? { ...e, doubt: reason.get(e.sid) } : e));
	return withNew(marked, delta.new, meta);
}
