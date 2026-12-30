// The items of a plan: read the `## Items` part, write the files of the `items/` folder.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkOf, criteria, parts, stepLines, testsFirst, valueOf } from './plan.mjs';
import { asPath } from './scope.mjs';

const ITEM_TITLE = /^(I\d+)\s*[—–-]\s*(.+)$/;
const MARKS = { done: 'x', current: '~' };

const slug = name =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');

// The items of a plan in order: `### I1 — <name>` with the lines `Goal:`, `Files:`, `Uses:`, `Criteria:`,
// `Unit:`, `Command:` and `Out of scope:`, and the step lines under the heading. An item file has the
// criteria as list lines `- A1 Expect: ...` under an empty `Criteria:` line: they are the `checks`. Empty
// without items.
export function itemsOf(text) {
	return parts(text ?? '').flatMap(({ title, body }) => {
		const m = title.match(ITEM_TITLE);
		if (!m) return [];
		// valueOf strips a backtick at the ends of the line: the paths are read from the raw line.
		const checks = body.split('\n').flatMap(line => checkOf(line) ?? []);
		const files = body.match(/^\W*Files\W*:[ \t]*(.+)$/im)?.[1].trim() ?? null;
		return [
			{
				id: m[1],
				name: m[2].trim(),
				file: `${m[1]}-${slug(m[2])}.md`,
				goal: valueOf(body, 'goal'),
				files,
				paths: [...(files ?? '').matchAll(/`([^`\s]+)`/g)].map(t => asPath(t[1])).filter(Boolean),
				uses: valueOf(body, 'uses'),
				criteria: valueOf(body, 'criteria')?.match(/\bA\d+\b/g) ?? checks.map(c => c.id),
				checks: checks.map(({ id, expect, holds }) => ({ id, expect, holds })),
				unit: valueOf(body, 'unit'),
				command: valueOf(body, 'command'),
				outOfScope: valueOf(body, 'out of scope'),
				steps: stepLines(body),
			},
		];
	});
}

// The file of an item: its lines, each criterion with its `Expect:` text from the Tests first part and
// its own text from the plan, and the nested lines of criteria and steps.
function itemText(item, planText) {
	const lines = testsFirst(planText)?.criteria ?? [];
	const own = criteria(planText);
	const criterion = id => {
		const line = lines.find(c => c.id === id);
		const note = line?.expect ? ` Expect: ${line.expect}` : line?.holds ? ' (holds)' : '';
		const full = own.find(c => c.id === id);
		return [
			`- ${id}${note}`,
			...(full ? [`  Criterion: ${full.text}${full.manual ? ' (manual)' : ''}`, ...full.more] : []),
		];
	};
	return [
		`# ${item.id} — ${item.name}`,
		`Goal: ${item.goal ?? 'none'}`,
		`Files: ${item.files ?? 'none'}`,
		`Uses: ${item.uses ?? 'none'}`,
		...(item.unit ? [`Unit: ${item.unit}`] : []),
		...(item.command ? [`Command: ${item.command}`] : []),
		'Criteria:',
		...item.criteria.flatMap(criterion),
		...(item.steps.length
			? ['Steps:', ...item.steps.flatMap(s => [`- ${s.id}${s.text}`, ...s.more])]
			: []),
		`Out of scope: ${item.outOfScope ?? 'none'}`,
		'',
	].join('\n');
}

// The checklist of the items from their states: `[ ]` open, `[~]` current, `[x]` done.
export const renderIndex = run =>
	`${run.items.map(i => `- [${MARKS[i.state] ?? ' '}] ${i.id} — ${i.name} (${i.file})`).join('\n')}\n`;

// Writes `items/` in the state dir `dir`: one file for each item and the index.
export function writeItems(dir, planText, items) {
	const folder = join(dir, 'items');
	mkdirSync(folder, { recursive: true });
	for (const item of items) writeFileSync(join(folder, item.file), itemText(item, planText));
	writeFileSync(join(folder, 'index.md'), renderIndex({ items }));
}
