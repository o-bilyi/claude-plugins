import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { isTestFile } from './coverage.mjs';

export const MAX_LINES = 8;
const EXTENSIONS = ['.js', '.mjs', '.cjs', '.ts', '.tsx'];

// The spec file of a result line: `node --test` (`test at`), TAP (`location:`), vitest and jest (`FAIL`).
const SPEC_LINES = [
	/\btest at (.+?):\d+:\d+\s*$/,
	/\blocation:\s*'(.+?):\d+:\d+'/,
	/^\s*FAIL\s+(\S+)/,
];

// The failures of a test run that are not about the code: a missing env var, the network, a runner
// timeout and a missing tool. Only the text of the runner counts as a timeout, not an assertion text.
const ENVIRONMENT = [
	[
		/\b([A-Z][A-Z0-9_]{2,}) (?:is not set|is not defined|is required)/,
		m => `missing env var ${m[1]}`,
	],
	[/\b(ECONNREFUSED|ENOTFOUND|ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b/, m => `network (${m[1]})`],
	[/test timed out (?:after|in) \d+ ?ms|Exceeded timeout of \d+ ?ms/i, () => 'timeout'],
	[
		/(?:sh|bash|zsh): (?:line \d+: )?([\w.-]+): command not found|spawn ([\w.-]+) ENOENT/,
		m => `missing tool ${m[1] ?? m[2]}`,
	],
];

const IMPORT =
	/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g;
const REEXPORT = /export\s[^'"]*?from\s*['"]([^'"]+)['"]/g;

// The spec files of the output, each with the lines of its block (up to the next spec line), in order.
function failingSpecs(output, cwd) {
	const blocks = new Map();
	let current = null;
	for (const line of output.split('\n')) {
		for (const re of SPEC_LINES) {
			const match = line.match(re);
			if (!match) continue;
			const spec = relative(cwd, resolve(cwd, match[1]));
			if (spec.startsWith('..') || !isTestFile(spec)) continue;
			current = blocks.get(spec) ?? [];
			blocks.set(spec, current);
			break;
		}
		current?.push(line);
	}
	return [...blocks].map(([spec, lines]) => ({ spec, lines }));
}

const isFile = path => existsSync(path) && statSync(path).isFile();

// The file that the relative specifier of `from` names, as a path relative to `cwd`, or null.
function resolveImport(specifier, from, cwd) {
	if (!specifier.startsWith('.')) return null;
	const base = resolve(cwd, dirname(from), specifier);
	const found = [
		base,
		...EXTENSIONS.map(ext => base + ext),
		...EXTENSIONS.map(ext => `${base}/index${ext}`),
	].find(isFile);
	return found ? relative(cwd, found) : null;
}

const specifiers = (text, re) => [...text.matchAll(re)].map(m => m[1] ?? m[2] ?? m[3]);

// The reason that a spec imports a touched file, directly or through one `export … from` hop, or null.
function touchedImport(spec, cwd, touched) {
	if (!isFile(resolve(cwd, spec))) return null;
	for (const specifier of specifiers(readFileSync(resolve(cwd, spec), 'utf8'), IMPORT)) {
		const file = resolveImport(specifier, spec, cwd);
		if (!file) continue;
		if (touched.has(file)) return `imports touched ${file}`;
		for (const hop of specifiers(readFileSync(resolve(cwd, file), 'utf8'), REEXPORT)) {
			const reexported = resolveImport(hop, file, cwd);
			if (reexported && touched.has(reexported))
				return `imports touched ${reexported} through ${file}`;
		}
	}
	return null;
}

function environmentReason(text) {
	for (const [re, reason] of ENVIRONMENT) {
		const match = text.match(re);
		if (match) return `environment: ${reason(match)}`;
	}
	return null;
}

const keep = lines => lines.filter(line => line.trim()).slice(0, MAX_LINES);

// Tags the failing specs of a test run: `[{ spec, tag, reason, lines }]`. `output` is the full output,
// `cwd` the unit directory, `paths` the touched paths relative to it.
export function tagFailures(output, cwd, paths, dependent) {
	const touched = new Set(paths);
	const specs = failingSpecs(output, cwd);
	if (specs.length === 0) {
		const environment = environmentReason(output);
		return [
			{
				spec: null,
				tag: environment ? 'pre-existing' : 'unsure',
				reason: environment ?? 'no spec file in the output',
				lines: keep(output.split('\n').reverse()).reverse(),
			},
		];
	}
	return specs.map(({ spec, lines }) => {
		const tag = (name, reason) => ({ spec, tag: name, reason, lines: keep(lines) });
		if (touched.has(spec)) return tag('caused', 'touched spec');
		const environment = environmentReason(lines.join('\n'));
		if (environment) return tag('pre-existing', environment);
		if (dependent) return tag('unsure', 'dependent unit');
		const imported = touchedImport(spec, cwd, touched);
		return imported ? tag('unsure', imported) : tag('pre-existing', 'no touched import');
	});
}
