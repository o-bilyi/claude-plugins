// Builds the tasks of a plan: a task is a run of adjacent steps, cut where no file or import links them.

import { importsOf } from './failures.mjs';
import { checkPlan, criteria, needsTestsFirst, stepLines, testsFirst } from './plan.mjs';
import { asPath } from './scope.mjs';

const MAX_UNTASKED_STEPS = 5;

// The paths in backticks after `Files:` on a step line.
const filesOf = text =>
	[...(text.match(/\bFiles\s*:(.*)$/i)?.[1] ?? '').matchAll(/`([^`\s]+)`/g)]
		.map(m => asPath(m[1]))
		.filter(Boolean);

// The tasks of a plan: `{ tasks: [{ id, steps, criteria }], problems }`. The result has no tasks when the
// plan is one task: a plan that is not tests-first, with five steps or fewer.
export function buildTasks(model, text, { mode, kind, config }) {
	const steps = stepLines(text).map(({ id, text: line }) => ({ id, files: filesOf(line) }));
	const first = testsFirst(text);
	const early = criteria(text).some(c => !c.manual) && needsTestsFirst(config, mode, kind);
	if (!early && !(mode === 'full' && steps.length > MAX_UNTASKED_STEPS)) {
		return { tasks: [], problems: [] };
	}
	const problems = steps
		.filter(s => s.files.length === 0)
		.map(s => `the step ${s.id} has no \`Files:\` line`);
	if (early && !first?.steps.length) problems.push('the Tests first part needs a `Steps:` line');
	if (problems.length) return { tasks: [], problems };

	const known = steps.map(s => s.id);
	const head = early ? first.steps : [];
	for (const id of head.filter(id => !known.includes(id))) {
		problems.push(`the Steps: line names the unknown step ${id}`);
	}
	const rest = steps.filter(s => !head.includes(s.id));
	const imports = new Map(
		rest.flatMap(s => s.files).map(file => [file, importsOf(model.root, file)])
	);
	const linked = (a, b) =>
		a.files.some(f => b.files.includes(f) || b.files.some(g => imports.get(f).includes(g))) ||
		b.files.some(g => a.files.some(f => imports.get(g).includes(f)));
	const tasks = head.length ? [{ id: 'T1', steps: head.filter(id => known.includes(id)) }] : [];
	let group = [];
	rest.forEach((step, i) => {
		group.push(step.id);
		const cut = !rest.slice(0, i + 1).some(a => rest.slice(i + 1).some(b => linked(a, b)));
		if (cut) {
			tasks.push({ id: `T${tasks.length + 1}`, steps: group });
			group = [];
		}
	});
	for (const t of tasks) t.criteria = [];
	for (const c of first?.criteria.filter(c => c.expect && !c.holds) ?? []) {
		const unknown = c.steps.filter(id => !known.includes(id));
		for (const id of unknown) problems.push(`the criterion ${c.id} names the unknown step ${id}`);
		const index = Math.max(...c.steps.map(id => tasks.findIndex(t => t.steps.includes(id))));
		if (unknown.length) continue;
		if (c.steps.length && index <= 0 && head.length) {
			problems.push(`the criterion ${c.id} names only steps of T1: its tests fail after T1`);
		} else tasks[c.steps.length ? index : tasks.length - 1].criteria.push(c.id);
	}
	return { tasks, problems };
}

// The steps of a task and the open steps of the earlier tasks.
export function taskSteps(list, taskId, doneSteps) {
	const index = list.findIndex(t => t.id === taskId);
	return [
		...list[index].steps,
		...list.slice(0, index).flatMap(t => t.steps.filter(id => !doneSteps.includes(id))),
	];
}

// The plan check and the built tasks together: the problems of both, and `tasks`.
export function planWithTasks(model, text, { mode, kind, config } = {}) {
	const result = checkPlan(model, text, { mode, kind, config });
	const built = buildTasks(model, text, { mode: result.mode, kind: result.kind, config });
	const problems = [...result.problems, ...built.problems];
	return { ...result, ok: problems.length === 0, problems, tasks: built.tasks };
}
