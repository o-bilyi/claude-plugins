import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { gitList } from './git.mjs';
import { asPath } from './scope.mjs';

export const PLAN_KINDS = ['feature', 'bug'];

const HEADING = /^#{1,6}\s+(.*)$/;
const BOLD = /^\s*(?:[-*]|\d+\.)?\s*\*\*([^*]+?):?\*\*\s*:?\s*$/;
const FENCE = /^\s*```/;

// The parts of a plan: a heading (`## Steps`) or a bold list item (`- **Steps:**`) starts a part. The
// lines in code fences belong to their part, but they are not read as text.
function parts(text) {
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

const valueOf = (body, name) =>
	body
		.match(new RegExp(`^\\W*${name}\\W*:[ \\t]*(.+)$`, 'im'))?.[1]
		.replace(/^`|`$/g, '')
		.trim() ?? null;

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

// The step IDs of a plan (S1, S2 and so on), in the order of the plan.
export function stepIds(text) {
	const list = parts(text ?? '');
	const steps = findPart(list, /^steps$/i);
	return ids(steps ? steps.body : list.map(p => p.body).join('\n'), 'S');
}

// The `## Tasks` part: lines such as `T1: S1, S2` or `T2: S3 (A1, A2)`, with the criteria that the task
// makes pass. An empty list when the plan has no such part.
export function tasks(text) {
	const part = findPart(parts(text ?? ''), /^tasks$/i);
	const re = /^\s*(?:[-*]|\d+\.)?\s*\**\s*(T\d+)\b\**\s*:(.*)$/;
	return (part?.body.split('\n') ?? []).flatMap(line => {
		const m = line.match(re);
		if (!m) return [];
		return [
			{ id: m[1], steps: m[2].match(/\bS\d+\b/g) ?? [], criteria: m[2].match(/\bA\d+\b/g) ?? [] },
		];
	});
}

// The criteria with an `Expect:` line of the Tests first part that the tasks up to `taskId` make pass.
// A criterion that no task names belongs to the last task.
export function criteriaUpTo(text, taskId) {
	const list = tasks(text);
	const index = list.findIndex(t => t.id === taskId);
	const expected = (testsFirst(text)?.criteria ?? [])
		.filter(c => c.expect && !c.holds)
		.map(c => c.id);
	const named = new Set(list.flatMap(t => t.criteria));
	return expected.filter(id => {
		const owner = list.findIndex(t => t.criteria.includes(id));
		return named.has(id) ? owner <= index : index === list.length - 1;
	});
}

const TESTS_FIRST = /\btests first\b/i;

// The acceptance criteria of a plan. A criterion with the word "(manual)" on its line needs no test; a
// quoted "(manual)" in the text of the criterion does not count. The lines of the `Tests first` part are
// not criteria.
export function criteria(text) {
	return parts(text ?? '')
		.filter(p => !TESTS_FIRST.test(p.title))
		.flatMap(p => p.body.split('\n'))
		.flatMap(line => {
			const m = line.match(CRITERION_LINE);
			return m ? [{ id: m[1], manual: /(?:^|\s)\(manual\)/i.test(m[2]) }] : [];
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

// The `Tests first` part of a plan: the unit, the command with `{id}`, and a line for each criterion
// with its `Expect:` text, or with `(holds)` when it is true before the change. Null when the plan has no
// such part.
export function testsFirst(text) {
	const part = findPart(parts(text ?? ''), TESTS_FIRST);
	if (!part) return null;
	return {
		unit: valueOf(part.body, 'unit'),
		command: valueOf(part.body, 'command'),
		criteria: part.body.split('\n').flatMap(line => {
			const m = line.match(CRITERION_LINE);
			if (!m) return [];
			const expect =
				m[2]
					.match(/\bExpect\s*:\s*(.+)$/i)?.[1]
					.replace(/^`|`$/g, '')
					.trim() ?? null;
			return [{ id: m[1], expect, holds: /\(holds\)/i.test(m[2]) }];
		}),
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

// A plan path with a slash exists when it is relative to the project root, to a repo or to a unit, or
// when a tracked file of a repo ends with it. A bare name is not checked.
function pathExists(model, path) {
	if (!path.includes('/')) return true;
	const repos = Object.values(model.repos).map(r => r.path);
	const bases = [model.root, ...repos, ...Object.values(model.units).map(u => u.path)];
	if (bases.some(base => existsSync(join(base, path)))) return true;
	return repos.some(repo => gitList(repo, ['ls-files']).some(file => file.endsWith(`/${path}`)));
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
	const criterionIds = ids(all, 'A');
	if (steps.length === 0) add('no steps with the IDs S1, S2 and so on');
	if (criterionIds.length === 0) add('no acceptance criteria with the IDs A1, A2 and so on');
	for (const id of duplicates([...steps, ...criterionIds])) add(`the ID ${id} is used two times`);

	const taskList = tasks(text);
	const taskSteps = taskList.flatMap(t => t.steps);
	for (const id of duplicates(taskList.map(t => t.id))) add(`the task ${id} is used two times`);
	for (const t of taskList) {
		for (const id of t.steps.filter(id => !steps.includes(id))) {
			add(`the task ${t.id} has the unknown step ${id}`);
		}
	}
	if (taskList.length) {
		for (const id of steps.filter(id => !taskSteps.includes(id)))
			add(`the step ${id} is in no task`);
		for (const id of duplicates(taskSteps)) add(`the step ${id} is in two tasks`);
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
		else if (!/\d/.test(size.body)) add('the Size estimate part has no number');
	}

	if (chosenKind === 'bug') {
		if (/\breproduction\b/i.test(list.map(p => p.title).join('\n'))) {
			add('a bug plan has no `## Reproduction` part: `## Tests first` replaces it');
		}
	}

	const automatic = criteria(text).filter(c => !c.manual);
	if (automatic.length && needsTestsFirst(config, chosenMode, chosenKind)) {
		const first = testsFirst(text);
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
		if (!taskList.length) add('a tests-first plan needs a `## Tasks` part');
		const expected = (first?.criteria ?? []).filter(c => c.expect && !c.holds).map(c => c.id);
		for (const id of duplicates(taskList.flatMap(t => t.criteria))) {
			add(`the criterion ${id} is in two tasks`);
		}
		for (const t of taskList) {
			for (const id of t.criteria.filter(id => !expected.includes(id))) {
				add(
					`the task ${t.id} names ${id}: a task names only criteria with \`Expect:\` in Tests first`
				);
			}
		}
		for (const id of taskList[0]?.criteria ?? []) {
			add(`the first task ${taskList[0].id} names ${id}: its tests fail after the first task`);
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
	const pathsOn = line => [...line.matchAll(/`([^`\s]+)`/g)].map(m => asPath(m[1])).filter(Boolean);
	const marked = new Set(lines.filter(l => /\b(new|create[sd]?)\b/i.test(l)).flatMap(pathsOn));
	for (const path of new Set(lines.flatMap(pathsOn))) {
		if (!marked.has(path) && !pathExists(model, path)) {
			add(`\`${path}\` does not exist: write "(new)" on a line that names a new file`);
		}
	}
	return {
		ok: problems.length === 0,
		mode: chosenMode,
		kind: chosenKind,
		problems: [...new Set(problems)],
	};
}

export function renderPlanCheck(result) {
	if (result.ok) return `Plan check: ok (mode=${result.mode}, kind=${result.kind}).`;
	return [
		`Plan check: ${result.problems.length} problem(s) (mode=${result.mode}, kind=${result.kind}):`,
		...result.problems.map(p => `- ${p}`),
		'NEXT: fix the plan, then start the run again',
	].join('\n');
}
