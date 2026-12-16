import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { estimateOf } from './report.mjs';

export const LESSONS_FILE = '.claude/workflow-lessons.md';
const RULES_DIR = '.claude/rules/';
export const MAX_LESSONS = 30;
const MAX_CHARS = 8000;
export const MAX_OPS = 5;
const MAX_WORDS = 40;

export function addSignal(run, kind, text) {
	run.signals = [...(run.signals ?? []), { kind, text, at: new Date().toISOString() }];
}

// The signals of the run, plus a `review` signal for each finding category that an earlier run had
// too, and a `size` signal when the change is over 2 times or under half of the Size estimate.
export function collectSignals(run, metrics, plan, size) {
	const earlier = new Set(metrics.flatMap(m => (m.findings ?? []).map(f => f.category)));
	const repeated = new Set((run.findings ?? []).map(f => f.category).filter(c => earlier.has(c)));
	const signals = [
		...(run.signals ?? []),
		...[...repeated].map(c => ({
			kind: 'review',
			text: `${c}: a finding category of an earlier run`,
		})),
	];
	const estimate = estimateOf(plan);
	const changed = size.added + size.deleted;
	if (estimate && (changed > 2 * estimate || changed < estimate / 2)) {
		signals.push({ kind: 'size', text: `${changed} changed lines, estimate ${estimate}` });
	}
	return signals;
}

// The lines of the `## Ops` part: `lesson [<unit>|all]: <text>` and `rule .claude/rules/<file>.md: <text>`.
export function parseLessonOps(lines) {
	return lines.map(line => {
		const text = line.replace(/^-\s+/, '');
		const lesson = text.match(/^lesson \[([^\]]+)\]:\s*(.+)$/);
		if (lesson) return { kind: 'lesson', unit: lesson[1], text: lesson[2].trim() };
		const rule = text.match(/^rule (\S+):\s*(.+)$/);
		if (rule) return { kind: 'rule', path: rule[1], text: rule[2].trim() };
		return { kind: 'bad', text };
	});
}

function problemOf(op, model) {
	if (op.kind === 'bad') return 'not a lesson or rule op';
	if (op.text.split(/\s+/).length > MAX_WORDS) return `over ${MAX_WORDS} words`;
	if (op.kind === 'lesson') {
		return op.unit === 'all' || model.units[op.unit] ? null : `unknown unit ${op.unit}`;
	}
	const good = op.path.startsWith(RULES_DIR) && op.path.endsWith('.md') && !op.path.includes('..');
	return good ? null : `a rule file is a .md file under ${RULES_DIR}`;
}

// Sorts the ops of the curator: `valid` ones, `invalid` ones (with the reason), and the lessons that the
// cap refuses (`refused`). `current` is the list of lines of the lessons file.
export function validateLessons(ops, model, current) {
	const valid = [];
	const invalid = [];
	const refused = [];
	let count = current.length;
	let chars = current.join('\n').length;
	for (const op of ops) {
		const problem =
			problemOf(op, model) ?? (valid.length >= MAX_OPS ? `more than ${MAX_OPS} proposals` : null);
		if (problem) invalid.push(`${op.text}: ${problem}`);
		else if (op.kind === 'lesson') {
			const size = op.text.length + op.unit.length + 5;
			if (count >= MAX_LESSONS || chars + size > MAX_CHARS) {
				refused.push(
					`${op.text}: over the cap of ${MAX_LESSONS} lessons and ${MAX_CHARS} characters`
				);
			} else {
				count++;
				chars += size;
				valid.push(op);
			}
		} else valid.push(op);
	}
	return { valid, invalid, refused };
}

export function readLessons(root) {
	const file = join(root, LESSONS_FILE);
	if (!existsSync(file)) return [];
	return readFileSync(file, 'utf8')
		.split('\n')
		.filter(l => l.startsWith('- '));
}

// Appends each approved lesson to the lessons file, and each rule to its rules file. A line that the file
// has already is not written again.
export function writeLessons(root, approved, runId) {
	for (const op of approved) {
		const [file, line, same] =
			op.kind === 'lesson'
				? [
						LESSONS_FILE,
						`- [${op.unit}] ${op.text} (${runId})`,
						l => l.startsWith(`- [${op.unit}] ${op.text} (`),
					]
				: [op.path, `- ${op.text}`, l => l === `- ${op.text}`];
		const path = join(root, file);
		if (existsSync(path) && readFileSync(path, 'utf8').split('\n').some(same)) continue;
		mkdirSync(dirname(path), { recursive: true });
		appendFileSync(path, `${line}\n`);
	}
}

// The lines of the lessons file for `[all]` and for `[<unit>]`.
export const lessonsFor = (root, unit) =>
	readLessons(root).filter(l => l.startsWith('- [all] ') || l.startsWith(`- [${unit}] `));
