import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { isTestFile } from './coverage.mjs';
import { errorPath } from './parsers.mjs';

// The reason of a failure that no touched file links to its spec.
export const NO_LINK = 'no touched import or read';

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

// A package in node_modules that cannot load a file of its own: a sandbox rule hides the file, or the
// install is broken. The change does not cause it, and no code round fixes it.
const DEPENDENCY = [
	/Cannot find module '([^']+)'[\s\S]{0,400}?Require stack:\s*-\s*(\S*\/node_modules\/\S+)/,
	/Cannot find module '([^']+)' from '(\S*node_modules\/[^']+)'/,
	/Failed to load url (\S+)[^\n]*? in (\S*\/node_modules\/\S+)/,
];

// A failure of the sandbox: it limits the file watchers and blocks connections.
const SANDBOX = /\bEMFILE: too many open files\b|\bconnect EPERM \S+/;

// The reason that the sandbox stopped a run, or null.
export function sandboxError(text) {
	const match = text.match(SANDBOX);
	return match ? `environment: the sandbox stopped it (${match[0]})` : null;
}

// The package of a path in node_modules: `prop-types` or `@scope/name`.
function packageOf(path) {
	const parts = path
		.split(/(?:^|\/)node_modules\//)
		.pop()
		.split('/');
	return parts[0].startsWith('@') ? `${parts[0]}/${parts[1]}` : parts[0];
}

// The reason of a sandbox failure or of a dependency that cannot load, or null.
export function dependencyError(text) {
	const sandbox = sandboxError(text);
	if (sandbox) return sandbox;
	for (const re of DEPENDENCY) {
		const match = text.match(re);
		if (match)
			return `environment: ${packageOf(match[2])} cannot load ${match[1]} (a sandbox rule hides the file, or the install is broken)`;
	}
	return null;
}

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
	const specs = [...blocks].map(([spec, lines]) => ({ spec, lines }));
	// A header-only block (vitest prints several `FAIL` lines, then one shared error) takes the lines
	// of the next block that has more.
	const hasBody = ({ lines }) => lines.slice(1).some(line => line.trim());
	return specs.map((block, i) => {
		if (hasBody(block)) return block;
		const next = specs.slice(i + 1).find(hasBody);
		return next ? { ...block, lines: [block.lines[0], ...next.lines.slice(1)] } : block;
	});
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

// The unit of a bare specifier that names a workspace package, or null.
const packageUnit = (specifier, packages) =>
	[...packages].find(([name]) => specifier === name || specifier.startsWith(`${name}/`))?.[1] ??
	null;

// The workspace packages of the units with touched files: `Map(package name -> unit name)`. `units` are
// `{ name, path }`, `touched` is a set of absolute paths.
export function workspacePackages(units, touched) {
	const packages = new Map();
	for (const { name, path } of units) {
		const file = resolve(path, 'package.json');
		if (!isFile(file) || ![...touched].some(f => f.startsWith(`${path}/`))) continue;
		const packageName = JSON.parse(readFileSync(file, 'utf8')).name;
		if (packageName) packages.set(packageName, name);
	}
	return packages;
}

// The reason that a file imports a touched file, directly or through one `export … from` hop, or a
// touched workspace package, or null. `touched` is a set of absolute paths.
function touchedImport(spec, cwd, touched, packages) {
	if (!isFile(resolve(cwd, spec))) return null;
	for (const specifier of specifiers(readFileSync(resolve(cwd, spec), 'utf8'), IMPORT)) {
		const unit = packageUnit(specifier, packages);
		if (unit) return `imports touched unit ${unit}`;
		const file = resolveImport(specifier, spec, cwd);
		if (!file) continue;
		if (touched.has(resolve(cwd, file))) return `imports touched ${file}`;
		for (const hop of specifiers(readFileSync(resolve(cwd, file), 'utf8'), REEXPORT)) {
			const reexported = resolveImport(hop, file, cwd);
			if (reexported && touched.has(resolve(cwd, reexported)))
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

// A failed test name of a runner: `node --test` (`✖ name`), TAP (`not ok 3 - name`), vitest and jest
// (`× name`, `✕ name`).
const FAILED_TEST = /^\s*(?:✖|×|✕|not ok \d+ -)\s+(.+?)(?:\s+\(\d[\d.]*\s*m?s\))?\s*$/;

// The lines of a spec block: each failed test name once, then the other lines, up to `MAX_LINES`. All
// names stay, so that each failed test of the spec is in the report.
function specLines(lines) {
	const names = [...new Set(lines.map(line => line.match(FAILED_TEST)?.[1]).filter(Boolean))].map(
		name => `✖ ${name}`
	);
	const rest = lines.filter(line => line.trim() && !FAILED_TEST.test(line));
	return [...names, ...rest].slice(0, Math.max(MAX_LINES, names.length));
}

// A quoted string of a spec that names a touched file by its path: the whole relative path, or its end
// from a `/` on (`'docs/a.md'` for `plugins/x/docs/a.md`). A spec that reads a touched data file this
// way depends on it, as a spec that imports it does.
const QUOTED = /['"`]([^'"`\s]+\.[A-Za-z]\w*)['"`]/g;

function touchedRead(spec, cwd, touched) {
	if (!isFile(resolve(cwd, spec))) return null;
	const files = [...touched].map(f => relative(cwd, f)).filter(f => !f.startsWith('..'));
	for (const [, quoted] of readFileSync(resolve(cwd, spec), 'utf8').matchAll(QUOTED)) {
		const name = quoted.replace(/^\.\//, '');
		if (!name.includes('/')) continue;
		const file = files.find(f => f === name || f.endsWith(`/${name}`));
		if (file && resolve(cwd, file) !== resolve(cwd, spec)) return `reads touched ${file}`;
	}
	return null;
}

// Tags the failing specs of a test run: `[{ spec, tag, reason, lines }]`. A spec that fails because of
// the sandbox or because a dependency cannot load is `environment`, also when the change touched it.
// `output` is the full output, `cwd` the unit directory, `paths` the touched paths relative to it,
// `project` the absolute touched paths of the whole project.
export function tagFailures(output, cwd, paths, dependent, project = []) {
	const touched = new Set([...paths.map(p => resolve(cwd, p)), ...project]);
	const specs = failingSpecs(output, cwd);
	if (specs.length === 0) {
		const dependency = dependencyError(output);
		const environment = environmentReason(output);
		return [
			{
				spec: null,
				tag: dependency ? 'environment' : environment ? 'pre-existing' : 'unsure',
				reason: dependency ?? environment ?? 'no spec file in the output',
				lines: keep(output.split('\n').reverse()).reverse(),
			},
		];
	}
	return specs.map(({ spec, lines }) => {
		const tag = (name, reason) => ({ spec, tag: name, reason, lines: specLines(lines) });
		const dependency = dependencyError(lines.join('\n'));
		if (dependency) return tag('environment', dependency);
		if (touched.has(resolve(cwd, spec))) return tag('caused', 'touched spec');
		const environment = environmentReason(lines.join('\n'));
		if (environment) return tag('pre-existing', environment);
		if (dependent) return tag('unsure', 'dependent unit');
		const linked = touchedImport(spec, cwd, touched, new Map()) ?? touchedRead(spec, cwd, touched);
		return linked ? tag('unsure', linked) : tag('pre-existing', NO_LINK);
	});
}

// The failed test names of a failure or a spec block.
const failedNames = lines => lines.map(line => line.match(FAILED_TEST)?.[1]).filter(Boolean);

// Retags the failures with the reason `no touched import or read` by the output of the same test run at
// the reference: all its failed test names fail there too -> `pre-existing`, else `unsure`. `cwd` is the
// unit directory of the reference.
export function retagByReference(failures, referenceOutput, cwd) {
	const reference = new Map(
		failingSpecs(referenceOutput, cwd).map(({ spec, lines }) => [spec, new Set(failedNames(lines))])
	);
	return failures.map(failure => {
		if (failure.reason !== NO_LINK) return failure;
		const names = failedNames(failure.lines);
		const there = reference.get(failure.spec);
		const fails = there && names.every(name => there.has(name));
		return fails
			? { ...failure, tag: 'pre-existing', reason: 'fails at the reference' }
			: { ...failure, tag: 'unsure', reason: 'passes at the reference' };
	});
}

// Retags the failures with the reason \`no touched import or read\` when the reference run is not
// possible: without a reference, such a failure is \`unsure\`, never \`pre-existing\`.
export function withoutReference(failures) {
	return failures.map(failure =>
		failure.reason === NO_LINK
			? { ...failure, tag: 'unsure', reason: 'reference unavailable' }
			: failure
	);
}

// Tags one parser line by the imports of its file: `{ line, tag, reason }`. `touched` is a set of
// absolute paths, `packages` the map of `workspacePackages`.
export function tagLine(line, cwd, touched, packages) {
	const reason = touchedImport(errorPath(line), cwd, touched, packages);
	return reason
		? { line, tag: 'unsure', reason }
		: { line, tag: 'pre-existing', reason: 'no touched import' };
}
