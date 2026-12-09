import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runScript } from './helpers.mjs';

const PLUGIN = fileURLToPath(new URL('..', import.meta.url));
const read = path =>
	existsSync(join(PLUGIN, path)) ? readFileSync(join(PLUGIN, path), 'utf8') : '';

// The text outside code fences.
const prose = text => {
	let fenced = false;
	return text
		.split('\n')
		.filter(line => (/^\s*```/.test(line) ? ((fenced = !fenced), false) : !fenced));
};
const headings = text => prose(text).flatMap(l => l.match(/^#{1,6}\s+(.*)$/)?.[1] ?? []);
const slug = heading =>
	heading
		.toLowerCase()
		.replace(/[^\p{L}\p{N}_\- ]/gu, '')
		.replace(/ /g, '-');

test('A1: the docs skill is user-only', () => {
	const text = read('skills/docs/SKILL.md');
	assert.match(text, /^disable-model-invocation:\s*true\s*$/m, 'the docs skill is not user-only');
});

test('A2: the README is a short core README', () => {
	const lines = read('README.md').split('\n');
	const quickstart = lines.findIndex(l => l === '## Quickstart');
	const moved = ['Config reference', 'Hook behavior', 'State and baseline', 'Parsers', 'CLI'];
	const short =
		lines.length <= 200 &&
		quickstart >= 0 &&
		quickstart < 40 &&
		!moved.some(name => lines.includes(`## ${name}`));
	assert.ok(short, 'the README is not a short core README');
});

test('A3: the extras are in docs/extras.md and the reference in docs/reference.md', () => {
	const extras = headings(read('docs/extras.md'));
	const reference = headings(read('docs/reference.md'));
	const has = (list, re) => list.some(h => re.test(h));
	const readme = read('README.md');
	const ok =
		['commit', 'pr', 'docs', 'learn', 'prose'].every(name =>
			has(extras, new RegExp(`(^|[^\\w-])${name}([^\\w-]|$)`, 'i'))
		) &&
		[/config/i, /hook/i, /state/i, /parser/i, /cli/i].every(re => has(reference, re)) &&
		readme.includes('](docs/reference.md') &&
		readme.includes('](docs/extras.md');
	assert.ok(ok, 'the extras are not in docs/extras.md');
});

test('A4: the README has a language support part', () => {
	const lines = read('README.md').split('\n');
	const start = lines.findIndex(l => /^#{1,6}\s.*language/i.test(l));
	const rest = start < 0 ? [] : lines.slice(start + 1);
	const end = rest.findIndex(l => /^#{1,6}\s/.test(l));
	const section = (end < 0 ? rest : rest.slice(0, end)).join('\n');
	const ok =
		start >= 0 && /JS\/TS|JavaScript|TypeScript/.test(section) && /best-effort/i.test(section);
	assert.ok(ok, 'the README has no language support part');
});

test('A5: each relative link and anchor in the README and the new docs resolves (holds)', () => {
	for (const file of ['README.md', 'docs/reference.md', 'docs/extras.md']) {
		if (!existsSync(join(PLUGIN, file))) continue;
		const text = prose(read(file))
			.join('\n')
			.replace(/`[^`\n]*`/g, '');
		for (const m of text.matchAll(/\]\(([^)\s]*)\)/g)) {
			const [target, anchor] = m[1].split('#');
			if (/^(https?:|mailto:)/.test(target)) continue;
			const path = target ? join(dirname(join(PLUGIN, file)), target) : join(PLUGIN, file);
			assert.ok(existsSync(path), `${file}: ${m[1]}: the file does not exist`);
			if (anchor && path.endsWith('.md')) {
				const slugs = headings(readFileSync(path, 'utf8')).map(slug);
				assert.ok(slugs.includes(anchor), `${file}: ${m[1]}: no such heading`);
			}
		}
	}
});

test('A6: the new docs pass the writing check', () => {
	const files = ['docs/reference.md', 'docs/extras.md'].map(f => join(PLUGIN, f));
	const r = runScript('wc.mjs', ['prose', '--strict', ...files], { root: PLUGIN });
	assert.equal(r.status, 0, 'the new docs do not pass the writing check');
});
