import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { usageEntries } from './usage.mjs';

// Cost weights, in input tokens: a cache write 1.25, a cache read 0.1, an output token 5.
function row(name, file) {
	const t = { name, calls: 0, input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };
	for (const u of usageEntries(file)) {
		t.calls++;
		t.input += u.input_tokens ?? 0;
		t.cacheWrite += u.cache_creation_input_tokens ?? 0;
		t.cacheRead += u.cache_read_input_tokens ?? 0;
		t.output += u.output_tokens ?? 0;
	}
	t.weighted = Math.round(t.input + t.cacheWrite * 1.25 + t.cacheRead * 0.1 + t.output * 5);
	return t;
}

// The newest transcript of the project in `~/.claude/projects`, or null.
export function newestSession(root) {
	const dir = join(homedir(), '.claude', 'projects', root.replace(/[^a-zA-Z0-9]/g, '-'));
	if (!existsSync(dir)) return null;
	const files = readdirSync(dir)
		.filter(f => f.endsWith('.jsonl'))
		.map(f => join(dir, f));
	return files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? null;
}

// The rows of a session transcript and of its subagents (named by their meta file), each with its
// share of the weighted total. The shares are whole numbers that add up to 100.
export function sessionCost(file) {
	const rows = [row('main', file)];
	const dir = join(file.replace(/\.jsonl$/, ''), 'subagents');
	if (existsSync(dir)) {
		for (const f of readdirSync(dir).filter(n => n.endsWith('.jsonl'))) {
			const id = basename(f, '.jsonl').replace(/^agent-/, '');
			const meta = join(dir, `agent-${id}.meta.json`);
			const name = existsSync(meta) ? JSON.parse(readFileSync(meta, 'utf8')).name : null;
			rows.push(row(name ?? id, join(dir, f)));
		}
	}
	const total = rows.reduce((s, r) => s + r.weighted, 0);
	for (const r of rows) r.share = total ? Math.round((100 * r.weighted) / total) : 0;
	const biggest = rows.reduce((a, b) => (b.weighted > a.weighted ? b : a));
	if (total) biggest.share += 100 - rows.reduce((s, r) => s + r.share, 0);
	return rows;
}

export function renderCost(rows) {
	const head = ['agent', 'calls', 'cacheRead', 'cacheWrite', 'output', 'weighted', 'share'];
	const body = rows.map(r => [
		r.name,
		r.calls,
		r.cacheRead,
		r.cacheWrite,
		r.output,
		r.weighted,
		`${r.share}%`,
	]);
	const table = [head, ...body].map(cells => cells.map(String));
	const widths = head.map((_, i) => Math.max(...table.map(r => r[i].length)));
	return table
		.map(r => r.map((c, i) => (i === 0 ? c.padEnd(widths[i]) : c.padStart(widths[i]))).join('  '))
		.join('\n');
}
