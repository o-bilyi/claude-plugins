import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitList } from './git.mjs';
import { itemsOf } from './items.mjs';
import { asPath } from './scope.mjs';

export const PLAN_TEMPLATE = fileURLToPath(new URL('../../templates/plan.md', import.meta.url));

export const PLAN_KINDS = ['feature', 'bug'];

const HEADING = /^#{1,6}\s+(.*)$/;
const BOLD = /^\s*(?:[-*]|\d+\.)?\s*\*\*([^*]+?):?\*\*\s*:?\s*$/;
const FENCE = /^\s*```/;

// The parts of a plan: a heading (`## Steps`) or a bold list item (`- **Steps:**`) starts a part. The
// lines in code fences belong to their part, but they are not read as text.
export function parts(text) {
	const list = [{ title: '', lines: [] }];
	let fenced = false;
	for (const line of text.split('\n')) {
		if (FENCE.test(line)) {
			fenced = !fenced;
			continue;
		}
		if (fenced) continue;
		const title = line.match(HEADING)?.[1] ?? line.match(BOLD)?.[1];
		if (title) list.push({ title: title.trim(), lines: [line] });
		else list.at(-1).lines.push(line);
	}
	return list.map(p => ({ title: p.title, body: p.lines.join('\n') }));
}

const findPart = (list, re) => list.find(p => re.test(p.title));

// Removes the backticks only when one pair holds the whole value.
const unquote = value =>
	value
		.trim()
		.replace(/^`([^`]*)`$/, '$1')
		.trim();

export const valueOf = (body, name) => {
	const value = body.match(new RegExp(`^\\W*${name}\\W*:[ \\t]*(.+)$`, 'im'))?.[1];
	return value === undefined ? null : unquote(value);
};

// `Kind: bug` in the plan, else feature.
export function planKind(text) {
	return valueOf(text ?? '', 'kind')?.toLowerCase() ?? 'feature';
}

// The `Root cause` part of a bug plan: the cause with its evidence, or a hypothesis. Null when the plan
// has no such part.
export function rootCause(text) {
	const part = findPart(parts(text ?? ''), /\broot cause\b/i);
	if (!part) return null;
	return {
		cause: valueOf(part.body, 'cause'),
		evidence: valueOf(part.body, 'evidence'),
		hypothesis: valueOf(part.body, 'hypothesis'),
	};
}

// The `Interview` part: the why, the chosen approach and the question lines (`Q: … — A: …`). Null when
// the plan has no such part.
export function interview(text) {
	const part = findPart(parts(text ?? ''), /\binterview\b/i);
	if (!part) return null;
	return {
		why: valueOf(part.body, 'why'),
		approach: valueOf(part.body, 'approach'),
		questions: part.body.split('\n').filter(line => /^\W*Q\s*:.*\bA\s*:\s*\S/.test(line)).length,
	};
}

const ITEM_PREFIX = String.raw`^\s*(?:[-*]|\d+\.)?\s*\**\s*`;
const CRITERION_LINE = new RegExp(String.raw`${ITEM_PREFIX}(A\d+)\b(.*)$`);

function ids(text, letter) {
	const re = new RegExp(String.raw`${ITEM_PREFIX}(${letter}\d+)\b`);
	return text.split('\n').flatMap(line => line.match(re)?.[1] ?? []);
}

function stepPart(text) {
	const list = parts(text ?? '');
	const steps = findPart(list, /^steps$/i);
	return steps ? steps.body : list.map(p => p.body).join('\n');
}

// The step IDs of a plan (S1, S2 and so on), in the order of the plan.
export const stepIds = text => ids(stepPart(text), 'S');

// Each line that matches `re`, with its nested lines: the indented lines up to the next line with no
// indent.
function withNested(lines, re) {
	const found = [];
	let open = false;
	for (const line of lines) {
		const match = line.match(re);
		if (match) {
			found.push({ match, more: [] });
			open = true;
		} else if (/^\S/.test(line)) open = false;
		else if (open && line.trim()) found.at(-1).more.push(line);
	}
	return found;
}

// The steps of a plan in order, each with the text after its ID and its nested lines:
// `[{ id, text, more }]`. An indented `Files:` line under a step belongs to its text.
export function stepLines(text) {
	const re = new RegExp(String.raw`${ITEM_PREFIX}(S\d+)\b(.*)$`);
	const isFiles = line => /^\s+Files:/.test(line);
	return withNested(stepPart(text).split('\n'), re).map(({ match, more }) => ({
		id: match[1],
		text: [match[2], ...more.filter(isFiles).map(line => line.trim())].join('. '),
		more: more.filter(line => !isFiles(line)),
	}));
}

const TESTS_FIRST = /\btests first\b/i;
const CRITERIA_PART = /\bacceptance criteria\b/i;

// The acceptance criteria of a plan. A criterion with the word "(manual)" on its line needs no test; a
// quoted "(manual)" or `Expect:` in the text of the criterion does not count. The lines of the
// `Tests first` part are not criteria.
export function criteria(text) {
	const list = parts(text ?? '');
	const own = findPart(list, CRITERIA_PART);
	return (own ? [own] : list.filter(p => !TESTS_FIRST.test(p.title)))
		.flatMap(p => withNested(p.body.split('\n'), CRITERION_LINE))
		.map(({ match: m, more }) => {
			const masked = m[2].replace(/`[^`]*`/g, quoted => 'x'.repeat(quoted.length));
			const end = masked.search(/(?:^|\s)Expect\s*:/i);
			const text = (end < 0 ? m[2] : m[2].slice(0, end))
				.replace(/(`[^`]*`)|(?:^|\s)\(manual\)/gi, (_, quoted) => quoted ?? ' ')
				.replace(/^\s*[:—–-]?\s*/, '')
				.trim();
			return { id: m[1], manual: /(?:^|\s)\(manual\)/i.test(masked), text, more };
		});
}

// The unit names of the `Also check: <unit>[, <unit>]` line of a plan, or none.
export function alsoCheck(text) {
	return (
		valueOf(text ?? '', 'also check')
			?.split(',')
			.map(name => name.trim())
			.filter(Boolean) ?? []
	);
}

// A criterion line `- A1 S2 Expect: <text>` or `- A1 (holds)`: `{ id, steps, expect, holds }`, or null.
export function checkOf(line) {
	const m = line.match(CRITERION_LINE);
	if (!m) return null;
	const quoted = m[2].match(/\bExpect\s*:\s*(.+)$/i)?.[1];
	const expect = quoted === undefined ? null : unquote(quoted);
	const steps = m[2].split(/\bExpect\b/i)[0].match(/\bS\d+\b/g) ?? [];
	return { id: m[1], steps, expect, holds: /\(holds\)/i.test(m[2]) };
}

// The `Tests first` part of a plan: the unit, the command with `{id}`, and a line for each criterion
// with its `Expect:` text, or with `(holds)` when it is true before the change. Null when the plan has no
// such part.
export function testsFirst(text) {
	const part = findPart(parts(text ?? ''), TESTS_FIRST);
	if (!part) return null;
	return {
		unit: valueOf(part.body, 'unit'),
		command: valueOf(part.body, 'command'),
		steps: valueOf(part.body, 'steps')?.match(/\bS\d+\b/g) ?? [],
		criteria: part.body.split('\n').flatMap(line => checkOf(line) ?? []),
	};
}

// A bug run is always tests-first. A feature run is tests-first with `process.testsFirst` "always", or
// "full" in full mode.
export function needsTestsFirst(config, mode, kind) {
	const setting = config?.process?.testsFirst;
	return kind === 'bug' || setting === 'always' || (setting === 'full' && mode === 'full');
}

function duplicates(list) {
	return [...new Set(list.filter((id, i) => list.indexOf(id) !== i))];
}

// A plan path exists when it is relative to the project root, to a repo or to a unit, or when a tracked
// file of a repo ends with it.
export function fileExists(model, path) {
	const repos = Object.values(model.repos).map(r => r.path);
	const states = Object.values(model.repos).flatMap(r => r.state ?? []);
	const bases = [model.root, ...repos, ...states, ...Object.values(model.units).map(u => u.path)];
	if (bases.some(base => existsSync(join(base, path)))) return true;
	return repos.some(repo => gitList(repo, ['ls-files']).some(file => file.endsWith(`/${path}`)));
}

// `fileExists` for a path with a slash. A bare name is not checked.
export const pathExists = (model, path) => !path.includes('/') || fileExists(model, path);

// The units that the paths after `Files:` in the plan belong to. A path is relative to the project root
// or to a repo. Of nested units, the deepest one counts.
function unitsOfFiles(model, text) {
	const bases = [model.root, ...Object.values(model.repos).map(r => r.path)];
	const units = Object.values(model.units);
	const found = new Set();
	for (const line of text.split('\n').filter(l => /\bFiles\s*:/i.test(l))) {
		for (const [, raw] of line.matchAll(/`([^`\s]+)`/g)) {
			const path = asPath(raw);
			const abs = path && bases.map(base => join(base, path));
			const unit = units
				.filter(u => abs?.some(a => a === u.path || a.startsWith(`${u.path}/`)))
				.sort((a, b) => b.path.length - a.path.length)[0];
			if (unit) found.add(unit.name);
		}
	}
	return found;
}

// Checks that a plan has the parts that the workflow uses. Quick plans need fewer parts. A bug plan also
// needs a root cause.
export function checkPlan(model, text, { mode, kind, config } = {}) {
	const list = parts(text);
	const all = list
		.filter(p => !TESTS_FIRST.test(p.title))
		.map(p => p.body)
		.join('\n');
	const chosenKind = kind ?? planKind(text);
	const problems = [];
	const add = message => problems.push(message);

	const execution = findPart(list, /\bexecution\b/i);
	const planMode = execution ? valueOf(execution.body, 'mode')?.toLowerCase() : null;
	const chosenMode = mode ?? planMode ?? 'full';
	if (!execution) add('no `## Execution` part');
	else if (!planMode) add('the `## Execution` part has no `Mode: quick|full` line');
	if (!PLAN_KINDS.includes(chosenKind)) add(`Kind must be one of ${PLAN_KINDS.join(', ')}`);

	const steps = stepIds(text);
	const criterionIds = ids(findPart(list, CRITERIA_PART)?.body ?? all, 'A');
	if (steps.length === 0) add('no steps with the IDs S1, S2 and so on');
	if (criterionIds.length === 0) add('no acceptance criteria with the IDs A1, A2 and so on');
	for (const id of duplicates([...steps, ...criterionIds])) add(`the ID ${id} is used two times`);

	const items = itemsOf(text);
	if (!items.length && unitsOfFiles(model, text).size > 1) {
		add('a plan for two units needs an Items part: write `## Items` with `### I1 — <name>`');
	}
	for (const item of items) {
		for (const name of ['goal', 'files']) {
			if (!item[name])
				add(`the item ${item.id} needs a \`${name === 'goal' ? 'Goal' : 'Files'}:\` line`);
		}
		if (!item.criteria.length) add(`the item ${item.id} needs a \`Criteria:\` line with IDs`);
		for (const id of item.criteria.filter(id => !criterionIds.includes(id))) {
			add(`the item ${item.id} names the unknown criterion ${id}`);
		}
		if (item.unit && !model.units[item.unit]) {
			add(`the item ${item.id} has the unit ${item.unit}, which is not a unit of the config`);
		}
		for (const step of item.steps) {
			if (!/\bFiles:/.test(step.text) && /`[^`\s]+`/.test(step.text)) {
				add(`the step ${step.id} of the item ${item.id} needs a \`Files:\` part with the paths`);
			}
		}
		if (item.command && !item.command.includes('{id}')) {
			add(`the item ${item.id} needs a \`Command:\` line with \`{id}\``);
		}
	}
	const owned = items.flatMap(i => i.criteria);
	for (const id of duplicates(owned)) add(`the criterion ${id} belongs to two items`);

	const first = testsFirst(text);
	const unitNames = Object.keys(model.units);
	const commands = [
		first,
		...items.map(i => ({ unit: i.unit ?? first?.unit, command: i.command })),
	];
	for (const { unit, command } of commands.filter(c => c?.command)) {
		const own = model.units[unit ?? (unitNames.length === 1 ? unitNames[0] : '')];
		if (!own) continue;
		if (own.dir === '.') continue;
		const [, option, target] =
			command.match(/\bpnpm\s+(--dir|-C)(?:\s+|=)["']?(?:\.\/)?([^\s"']+)/) ?? [];
		if (target === own.dir && !existsSync(join(own.path, target))) {
			add(
				`\`${command}\` runs in the unit folder \`${own.dir}\`: do not use \`pnpm ${option} ${own.dir}\``
			);
		}
		for (const token of command.split(/[\s'"=]+/)) {
			const path = token.replace(/^\.\//, '');
			if (path.startsWith(`${own.dir}/`) && !existsSync(join(own.path, path))) {
				add(
					`\`${path}\` in a command: the command runs in \`${own.dir}\`, so write the path from there`
				);
			}
		}
	}

	const talk = interview(text);
	if (!talk) add('no Interview part: talk to the user before the plan');
	else {
		if (!talk.why) add('the Interview part needs a `Why:` line that is not empty');
		if (chosenMode === 'full') {
			if (!talk.approach) add('the Interview part needs an `Approach:` line');
			if (!talk.questions) add('the Interview part needs a `Q: … — A: …` line');
		}
	}

	if (!findPart(list, /\breuse map\b/i)) add('no Reuse map part');
	const outOfScope = findPart(list, /\b(out of scope|non-goals?)\b/i);
	if (!outOfScope) add('no Out of scope part');
	if (chosenMode === 'full') {
		const size = findPart(list, /\bsize estimate\b/i);
		if (!size) add('no Size estimate part');
		else if (!/\d[\d,]*\s+(?:\w+\s+)?lines\b/i.test(size.body)) {
			add(
				'the Size estimate part needs a number with the word "lines", for example "about 300 lines"'
			);
		}
	}

	if (chosenKind === 'bug') {
		if (/\breproduction\b/i.test(list.map(p => p.title).join('\n'))) {
			add('a bug plan has no `## Reproduction` part: `## Tests first` replaces it');
		}
	}

	const automatic = criteria(text).filter(c => !c.manual);
	if (automatic.length && needsTestsFirst(config, chosenMode, chosenKind)) {
		if (!first) add('a tests-first plan needs a `## Tests first` part');
		else {
			if (!first.command?.includes('{id}')) {
				add('the Tests first part needs a `Command:` line with `{id}`');
			}
			if (first.unit && !model.units[first.unit]) {
				add(`the Tests first unit ${first.unit} is not a unit of the config`);
			} else if (!first.unit && Object.keys(model.units).length > 1) {
				add('the Tests first part needs a `Unit:` line: the config has more than one unit');
			}
			for (const { id } of automatic) {
				const line = first.criteria.find(c => c.id === id);
				if (!line?.expect && !line?.holds) {
					add(`the Tests first part needs \`${id} Expect: <text>\` or \`${id} (holds)\``);
				}
			}
		}
	}

	if (chosenKind === 'bug') {
		const cause = rootCause(text);
		if (!cause) add('a bug plan needs a `## Root cause` part');
		else if (!cause.hypothesis && !cause.cause) {
			add('the Root cause part needs a `Cause:` line with evidence, or a `Hypothesis:` line');
		} else if (!cause.hypothesis && !/[\w./-]+:\d+/.test(cause.evidence ?? '')) {
			add('the Root cause part needs an `Evidence: <path>:<line>` line');
		}
	}

	// A path that does not exist is new when a line of the plan says so ("(new)", "create"). The
	// criteria and the Tests first part describe behaviour, often with the paths of test fixtures: they
	// are not checked.
	const behaviour = /\b(acceptance criteria|tests first)\b/i;
	const lines = list
		.filter(p => p !== outOfScope && !behaviour.test(p.title))
		.flatMap(p => p.body.split('\n'));
	// A token that starts with "/" is a URL path of the app (`/favicon.ico`), not a file, except on a
	// `Files:` line.
	const pathsOn = line =>
		[...line.matchAll(/`([^`\s]+)`/g)]
			.map(m => asPath(m[1]))
			.filter(path => path && (!path.startsWith('/') || /\bFiles\s*:/i.test(line)));
	const unquoted = l => l.replace(/`[^`]*`/g, '');
	const marked = new Set(
		lines.filter(l => /\b(new|create[sd]?)\b/i.test(unquoted(l))).flatMap(pathsOn)
	);
	for (const path of new Set(lines.flatMap(pathsOn))) {
		if (!marked.has(path) && !pathExists(model, path)) {
			add(`\`${path}\` does not exist: write "(new)" on a line that names a new file`);
		}
	}
	const repoPaths = Object.values(model.repos).map(r => r.path);
	const tracked = repoPaths.flatMap(repo => gitList(repo, ['ls-files']));
	for (const name of lines.flatMap(l => pathsOn(l.match(/\bFiles\s*:.*$/i)?.[0] ?? ''))) {
		if (name.includes('/') || marked.has(name)) continue;
		if ([model.root, ...repoPaths].some(base => existsSync(join(base, name)))) continue;
		const full = tracked.find(file => file.endsWith(`/${name}`));
		if (full)
			add(`\`${name}\` on a \`Files:\` line is a bare name: write the full path \`${full}\``);
	}
	return {
		ok: problems.length === 0,
		mode: chosenMode,
		kind: chosenKind,
		items,
		problems: [...new Set(problems)],
	};
}

export function renderPlanCheck(result) {
	if (result.ok) {
		return [
			`Plan check: ok (mode=${result.mode}, kind=${result.kind}).`,
			...(result.items.length
				? ['Items:', ...result.items.map(i => `${i.id} — ${i.name}: ${i.criteria.join(', ')}`)]
				: []),
		].join('\n');
	}
	return [
		`Plan check: ${result.problems.length} problem(s) (mode=${result.mode}, kind=${result.kind}):`,
		...result.problems.map(p => `- ${p}`),
		`NEXT: fix the plan (template: ${PLAN_TEMPLATE}), then start the run again`,
	].join('\n');
}
