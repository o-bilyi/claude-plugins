import { ICON } from './check.mjs';

const COUNTER = {
	caused: 'caused',
	unsure: 'unsure',
	environment: 'environment',
	'pre-existing': 'preExisting',
};

// The counts of a check report by the tester rules: `{ caused, unsure, environment, preExisting,
// flaky, failures, result }`. `failures` are the items of `## Failures`: `{ tag, unit, check, ... }`. A parser line has
// `line`, a raw failure has `spec` and `lines`. A raw `unsure` failure of a test check that passed on
// retry is flaky. A line of a dependent unit without a reference is never caused.
export function summarize(report) {
	const sum = {
		caused: 0,
		unsure: 0,
		environment: 0,
		preExisting: 0,
		preExistingBy: {},
		flaky: [],
		failures: [],
	};
	// Counts pre-existing failures, in total and for the `<unit> <check>` of `where`.
	const countOld = (where, n) => {
		const key = `${where.unit} ${where.check}`;
		sum.preExisting += n;
		sum.preExistingBy[key] = (sum.preExistingBy[key] ?? 0) + n;
		if (!sum.preExistingBy[key]) delete sum.preExistingBy[key];
	};
	const add = (item, tag) => {
		if (tag === 'pre-existing') countOld(item, 1);
		else sum[COUNTER[tag]]++;
		if (tag !== 'pre-existing' || item.spec !== undefined) sum.failures.push({ ...item, tag });
	};
	for (const unit of report.units) {
		for (const check of unit.checks) {
			const where = { unit: unit.name, check: check.name };
			const dependentLines = unit.dependentOf && !check.reference && check.tags;
			if (dependentLines) {
				for (const { line, tag, reason, count = 1 } of check.tags) {
					if (tag === 'unsure') add({ ...where, line, reason }, tag);
					else countOld(where, count);
				}
			} else {
				for (const line of check.caused ?? []) add({ ...where, line }, 'caused');
				for (const { line, tag, reason, count } of check.tags ?? []) {
					if (tag !== 'unsure') continue;
					add({ ...where, line, reason }, tag);
					countOld(where, -count);
				}
				countOld(where, check.preExisting ?? 0);
			}
			for (const failure of check.failures ?? []) {
				const item = { ...where, ...failure };
				if (check.retry === 'pass' && failure.tag === 'unsure') sum.flaky.push(item);
				else
					add(
						check.retry === 'pass' && failure.tag === 'caused'
							? { ...item, passedOnRetry: true }
							: item,
						failure.tag
					);
			}
		}
	}
	const { caused, unsure, environment, preExisting } = sum;
	// A check that failed in the environment did not run: the result cannot be PASS.
	const env = environment ? `, ${environment} environment` : '';
	sum.result =
		caused || unsure || environment
			? `RESULT: FAIL (${caused} caused, ${unsure} unsure, ${preExisting} pre-existing${env})`
			: 'RESULT: PASS';
	return sum;
}

const failureLine = ({ tag, unit, check, spec, lines, line, reason, passedOnRetry }) => {
	const what = line ?? `${check} — ${spec ? `${spec}: ` : ''}${lines.join('; ')}`;
	const note = [tag === 'caused' ? null : reason, passedOnRetry && 'passed on retry'].filter(
		Boolean
	);
	return `${tag ? `[${tag}] ` : ''}${unit} — ${what}${note.map(n => ` — ${n}`).join('')}`;
};

// One line for the failures of a group (2 or more specs, not caused, same unit, check, tag and reason).
function groupLine(group) {
	const [first] = group;
	const { tag, unit, check, reason } = first;
	const names = group.slice(0, 3).map(f => f.spec);
	const more = group.length > 3 ? ` and ${group.length - 3} more` : '';
	return `- [${tag}] ${unit} — ${check} — ${group.length} specs: ${reason} — ${names.join(', ')}${more} — ${first.lines.join('; ')}`;
}

export function failureLines({ failures }) {
	const groups = new Map();
	for (const f of failures) {
		const key =
			f.spec && f.tag !== 'caused' ? JSON.stringify([f.unit, f.check, f.tag, f.reason]) : f;
		groups.set(key, [...(groups.get(key) ?? []), f]);
	}
	return [...groups.values()].map(g => (g.length > 1 ? groupLine(g) : `- ${failureLine(g[0])}`));
}
const flakyLines = summary =>
	summary.flaky.map(f => `- ${failureLine({ ...f, tag: null, passedOnRetry: true })}`);

const section = (title, items) => [`## ${title}`, '', ...(items.length ? items : ['none']), ''];

// The tester report of a check report: the table, `## Failures`, `## Flaky` (only when not empty),
// `## Skipped` and the RESULT line.
export function renderReport(summary, report) {
	const rows = report.units.flatMap(unit =>
		unit.checks.map(c => `| ${unit.name} | ${c.name} | ${ICON[c.status]} ${c.status} |`)
	);
	const flaky = flakyLines(summary);
	return [
		'| unit | check | result |',
		'| --- | --- | --- |',
		...rows,
		'',
		...section('Failures', failureLines(summary)),
		...(flaky.length ? section('Flaky', flaky) : []),
		...section(
			'Skipped',
			report.missing.map(m => `- ${m}`)
		),
		summary.result,
		'',
	].join('\n');
}

// The tester result of a run, from the summary of a check report (`summary.report` is its text).
export function testerResult(summary) {
	const { caused, unsure, environment = 0, preExisting, preExistingBy } = summary;
	return {
		kind: 'tester',
		at: new Date().toISOString(),
		result: caused || unsure || environment ? 'FAIL' : 'PASS',
		caused,
		unsure,
		environment,
		preExisting,
		preExistingBy,
		table: summary.report
			.split('\n')
			.filter(l => l.startsWith('|'))
			.join('\n'),
		failures: summary.failures.map(f => ({
			tag: f.tag,
			unit: f.unit,
			reason: f.reason,
			line: `- ${failureLine(f)}`,
			...(f.tag === 'environment' && { item: f }),
		})),
		flaky: flakyLines(summary),
	};
}
