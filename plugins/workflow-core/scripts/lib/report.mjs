import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { coverageReport } from './coverage.mjs';
import { readLessons, WAITING_FILE } from './lessons.mjs';
import { parts } from './plan.mjs';
import { agentTotals, recordMetrics, metricsFile } from './runstate.mjs';
import { say } from './say.mjs';
import { parseSpec } from './spec.mjs';
import { diffstat, renderDiffstat, renderScope, scope } from './scope.mjs';
import { touched } from './touched.mjs';

// Writes the full report to the state directory and returns the file.
export const reportFile = dir => join(dir, 'report.md');

export function saveDetails(dir, details) {
	mkdirSync(dir, { recursive: true });
	const file = reportFile(dir);
	writeFileSync(file, `${details}\n`);
	return file;
}

// The number before "lines" in the Size estimate part of the plan, else the first number.
export function estimateOf(plan) {
	const part = parts(plan).find(p => /\bsize estimate\b/i.test(p.title))?.body;
	const n = part?.match(/(\d[\d,]*)\s+(?:\w+\s+)?lines\b/i)?.[1] ?? part?.match(/\d[\d,]*/)?.[0];
	return n ? Number(n.replace(/,/g, '')) : undefined;
}

const bullets = lines => (lines.length ? lines.map(l => `- ${l}`).join('\n') : 'none');
const section = (title, body) => `## ${title}\n\n${body}`;

const byCheck = ({ preExistingBy = {} }) => {
	const named = Object.entries(preExistingBy).map(([check, n]) => `${check}: ${n}`);
	return named.length ? ` (${named.join(', ')})` : '';
};
const duration = s => `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
const thousands = n => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const usageText = a =>
	`${duration(a.seconds)} — ${thousands(a.tokens)} tokens (${thousands(a.output)} output, ${thousands(a.cacheRead ?? 0)} cache reads)`;

function reviewLine(run) {
	if (!run.pass) return 'REVIEW: not run';
	const blocking = run.findings.filter(
		f => f.pass === run.pass && f.severity === 'blocking'
	).length;
	return blocking ? `REVIEW: BLOCKING (${blocking})` : 'REVIEW: CLEAN';
}

// The spec files that the run wrote, with the entries that carry a `Doubt:` line.
function specText(c, run) {
	const files = (run.closed?.files ?? []).filter(f => /(^|\/)docs\/specs\//.test(f));
	if (!files.length) return run.red ? 'not written' : 'not written (no red)';
	return files
		.map(file => {
			const text = readFileSync(join(c.model.root, file), 'utf8');
			const doubtful = parseSpec(text)
				.filter(e => e.doubt)
				.map(e => e.sid);
			return doubtful.length ? `${file} (doubtful: ${doubtful.join(', ')})` : file;
		})
		.join('\n');
}

// The lessons and rules that the user approved, or the reason that there are none. Then the new lessons
// that wait, and the number of lines in the waiting file.
function lessonsText(run, count) {
	const none = run.results?.['curator-learn'] ? 'none written' : 'no signals';
	const written = run.closed?.lessons?.length ? bullets(run.closed.lessons) : none;
	if (!count) return written;
	const added = run.closed?.waiting;
	const fresh = added ? `\nNew lessons that wait:\n${bullets(added)}` : '';
	return `${written}${fresh}\nLessons in \`${WAITING_FILE}\`: ${count} in total. Run /workflow-core:learn.`;
}

// Builds the report, records the metrics once, and returns the text for `ACTION: report`.
export function buildReport(c, run, result) {
	const changes = touched(c.model);
	const size = diffstat(c.model, changes, {});
	const found = scope(c.model, changes, c.plan, { mode: run.mode, own: run.closed?.files });
	const tester = run.results?.tester;
	const estimate = estimateOf(c.plan);
	const shouldFix = (run.findings ?? []).filter(f => f.severity === 'should-fix' && !f.replaced);
	const implementers = Object.entries(run.results ?? {}).filter(([name]) =>
		name.startsWith('implementer')
	);
	const ofImplementers = (title, key) =>
		section(
			title,
			implementers.map(([name, r]) => `**${name}**\n${r[key] || 'none'}`).join('\n\n') || 'none'
		);
	const agents = Object.entries(run.agents ?? {});
	const total = agentTotals(run);
	const redLine = `RED: ${run.red?.status ?? 'not used'}`;
	const review = reviewLine(run);
	const waiting = readLessons(c.model.root, WAITING_FILE).length;
	const lines = [
		`RESULT: ${result}`,
		section('Files', renderDiffstat(size)),
		section(
			'Size',
			`+${size.added} -${size.deleted}, estimate ${estimate ?? 'none'}${estimate ? ` (${Math.round(((size.added + size.deleted) / estimate) * 100)}%)` : ''}`
		),
		section('Scope', renderScope(found)),
		section(
			'Files with no change',
			bullets(
				[...(run.items ?? []), run]
					.flatMap(i => i.noChange ?? [])
					.map(e => `${e.path} — ${e.reason}`)
			)
		),
		section('Spec', specText(c, run)),
		section('Lessons', lessonsText(run, waiting)),
		section('Tests', tester ? `${tester.table}\n\nRESULT: ${tester.result}` : 'No tester result.'),
		section('Checks', [redLine, coverageReport(c.model, c.plan, run.red), review].join('\n')),
		section(
			'Should fix',
			bullets(
				shouldFix.map(f => `${f.id} [${f.category}] ${f.path} — ${f.summary} (pass ${f.pass})`)
			)
		),
		section(
			'Pre-existing failures',
			bullets(tester?.failures.filter(f => f.tag === 'pre-existing').map(f => f.line) ?? [])
		),
		section('Flaky tests', bullets(tester?.flaky ?? [])),
		ofImplementers('Reused', 'reused'),
		ofImplementers('Duplication found', 'duplication'),
		ofImplementers('Uncertainties', 'uncertainties'),
		section(
			'Agents',
			bullets([
				...agents.map(([name, a]) => `${name} — ${usageText(a)}`),
				...(agents.length ? [`Total — ${usageText(total)}`] : []),
			])
		),
		section(
			'Open questions',
			bullets(
				(run.events ?? [])
					.filter(e => e.type === 'ask' || e.type === 'note')
					.map(e => `${e.type}: ${e.text}`)
			)
		),
	];
	const message = {
		points: [
			`Result: ${result}.`,
			`Size: +${size.added} -${size.deleted} in ${size.files.length} files${estimate ? `, estimate ${estimate}` : ''}.`,
			found.ok ? 'Scope: all files are in the plan.' : 'Scope: some files are outside the plan.',
			tester
				? `Tests: ${tester.result}, ${tester.caused} caused, ${tester.unsure} unsure, ${tester.preExisting ?? 0} pre-existing${byCheck(tester)}${tester.environment ? `, ${tester.environment} environment` : ''}.`
				: 'Tests: no tester result.',
			`${redLine}; ${review}.`,
			`Spec: ${specText(c, run).split('\n')[0]}; lessons: ${run.closed?.lessons?.length ?? 0}${waiting ? `, ${waiting} waiting: run /workflow-core:learn` : ''}.`,
			`Should-fix items: ${shouldFix.length}.`,
			agents.length
				? `Agents: ${thousands(total.tokens)} tokens (${thousands(total.output)} output) in ${duration(total.seconds)}.`
				: 'Agents: no usage recorded.',
		],
		details: lines.join('\n\n'),
	};
	const said = say('report', message, c.config.writing?.limits);
	if (said.issues.length)
		throw new Error(`the report breaks the writing limits:\n${said.issues.join('\n')}`);
	const file = saveDetails(c.dir, message.details);
	recordMetrics(
		c.dir,
		JSON.stringify({
			result,
			caused: tester?.caused ?? 0,
			unsure: tester?.unsure ?? 0,
			flaky: tester?.flaky.length ?? 0,
			...(estimate && { estimate }),
		}),
		size,
		metricsFile(c.model)
	);
	return `${said.text}\n\nDetails: ${file}`;
}
