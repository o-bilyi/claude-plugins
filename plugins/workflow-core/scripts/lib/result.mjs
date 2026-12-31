import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { addSignal } from './lessons.mjs';
import { rootCause } from './plan.mjs';
import {
	addEvent,
	addNoChange,
	innerName,
	outerName,
	readPlan,
	readRun,
	withRunLock,
	writeRun,
} from './runstate.mjs';

const CATEGORIES = [
	'plan',
	'correctness',
	'data',
	'contracts',
	'security',
	'tests',
	'structure',
	'reuse',
	'conventions',
	'writing',
];
const REQUIRED_SECTIONS = ['Steps', 'Reused', 'Duplication found', 'Uncertainties'];
const SECTIONS = [...REQUIRED_SECTIONS, 'Item summary'];
const ITEM_AGENT = /^implementer-(I\d+)$/;

const TAILS = {
	curator: 'The report has a `## Ops` part, with one op on each line, or `none`.',
	reviewer:
		'Each finding is `- B1 [<category>] <path:line> — <problem> — <scenario> — <fix>` (`F1` under "## Should fix"). The last line is `REVIEW: CLEAN` or `REVIEW: BLOCKING (<n>)`.',
	implementer: `The report has the sections ${REQUIRED_SECTIONS.map(s => `**${s}**`).join(', ')}. An optional \`Stop: plan change — <reason>\`, \`Stop: wrong test — <reason>\` or \`Stop: wrong finding — <id> — <evidence>\` line makes the user decide. The report of an item implementer also has the section **Item summary** (new exports, paths, changes against the plan). A planned file that needs no change has the line \`No change: <path> — <reason>\`. The first report of a bug run with a hypothesis also has \`Root cause: confirmed|refuted — <path>:<line> — <evidence>\`.`,
};

const STOP_KINDS = { 'plan change': 'plan', 'wrong test': 'test', 'wrong finding': 'finding' };

class FormatError extends Error {}

const short = name => name.slice(name.lastIndexOf(':') + 1);
const kindOf = name => {
	const type = short(name);
	if (type.startsWith('curator')) return 'curator';
	if (type.startsWith('implementer')) return 'implementer';
	return type.startsWith('tester') ? 'tester' : 'reviewer';
};

// A name with no `:` that the run awaits is that agent. Else the name is an agent type, and it works
// when the run awaits exactly one agent of that type.
export function resolveName(name, awaiting) {
	if (!name.includes(':') && awaiting.includes(name)) return name;
	const type = short(name);
	const same = awaiting.filter(n => short(n) === type || short(n).startsWith(`${type}-`));
	if (same.length > 1) {
		throw new FormatError(
			`${name} is an agent type, and the run waits for ${same.join(', ')}. Use one of these names.`
		);
	}
	return same[0] ?? name;
}

// The lines of the `## <heading>` part of a report, up to the next `## ` heading.
function part(text, heading) {
	const lines = text.split('\n');
	const start = lines.findIndex(l => l.trim().toLowerCase() === `## ${heading}`.toLowerCase());
	if (start < 0) return null;
	const rest = lines.slice(start + 1);
	const end = rest.findIndex(l => /^## /.test(l));
	return (end < 0 ? rest : rest.slice(0, end))
		.map(l => l.trim())
		.filter(l => l && l !== 'none' && !/^(REVIEW|RESULT):/.test(l));
}

const lastLine = text => text.trimEnd().split('\n').pop().trim();

function parseReview(text) {
	const m = lastLine(text).match(/^REVIEW: (?:CLEAN|BLOCKING \((\d+)\))$/);
	if (!m) throw new FormatError('the last line is not a REVIEW line');
	const findings = [];
	for (const [heading, severity, prefix] of [
		['Blocking', 'blocking', 'B'],
		['Should fix', 'should-fix', 'F'],
	]) {
		const lines = part(text, heading);
		if (lines === null) throw new FormatError(`the report has no "## ${heading}" part`);
		for (const line of lines) {
			const f = line.match(/^- (\w+) \[(\w+)\] (\S+) — (.+)$/);
			if (!f || !f[1].startsWith(prefix) || !CATEGORIES.includes(f[2])) {
				throw new FormatError(`this line is not a finding of "## ${heading}": ${line}`);
			}
			findings.push({ id: f[1], severity, category: f[2], path: f[3], summary: f[4] });
		}
	}
	const blocking = findings.filter(f => f.severity === 'blocking').length;
	if (blocking !== Number(m[1] ?? 0)) {
		throw new FormatError(
			`the REVIEW line gives ${m[1] ?? 0} blocking findings, the report lists ${blocking}`
		);
	}
	return { verdict: m[1] === undefined ? 'CLEAN' : 'BLOCKING', findings };
}

const HEADING = new RegExp(
	`^(?:[-*]\\s+)?(?:#{1,6}\\s+|\\*\\*)(${SECTIONS.join('|')}):?(?:\\*\\*)?:?\\s*(.*)$`,
	'i'
);

// A heading or a bold label of another report section ends the current section.
const OTHER_HEADING =
	/^(?:[-*]\s+)?(?:#{1,6}\s|\*\*(?:Files changed|Diff trace|Dependency or lockfile changes|Fixed findings)\b)/i;

// The sections of an implementer report: `**Steps**`, `## Steps` and `- **Steps**: text` all count.
function sections(text) {
	const found = {};
	let current = null;
	for (const line of text.split('\n')) {
		const m = line.trim().match(HEADING);
		if (!m && OTHER_HEADING.test(line.trim())) current = null;
		else if (m) {
			current = SECTIONS.find(s => s.toLowerCase() === m[1].toLowerCase());
			found[current] = m[2] ? [m[2]] : [];
		} else if (current && line.trim()) found[current].push(line.trim());
	}
	return found;
}

function parseImplementer(text, { needsCause, needsSummary }) {
	const found = sections(text);
	const missing = [...REQUIRED_SECTIONS, ...(needsSummary ? ['Item summary'] : [])].filter(
		s => !found[s]
	);
	if (missing.length) throw new FormatError(`the report has no ${missing.join(', ')} section`);
	const cause = text.match(/^\W*Root cause\W*:\W*(confirmed|refuted)\b\s*[—-]+\s*(.+)$/im);
	if (needsCause && !cause) throw new FormatError('the report has no `Root cause:` line');
	const stop = text.match(
		/^\W*Stop\W*:\s*(plan change|wrong test|wrong finding)\s*[—-]+\s*(.+)$/im
	);
	const noChange = [
		...text.matchAll(/^\W*No change\W*:[\s*]*`?(?:\.\/)?([^\s`]+)`?\s+[—-]+\s*(.+)$/gim),
	].map(m => ({ path: m[1], reason: m[2].trim() }));
	const body = key => (found[key] ?? []).join('\n');
	return {
		steps: body('Steps'),
		reused: body('Reused'),
		duplication: body('Duplication found'),
		uncertainties: body('Uncertainties'),
		...(found['Item summary'] && { itemSummary: body('Item summary') }),
		...(stop && {
			stop: {
				kind: STOP_KINDS[stop[1].toLowerCase()],
				reason: stop[2].trim(),
			},
		}),
		...(noChange.length && { noChange }),
		...(cause && { rootCause: { status: cause[1].toLowerCase(), evidence: cause[2].trim() } }),
	};
}

function parseCurator(text) {
	const ops = part(text, 'Ops');
	if (ops === null) throw new FormatError('the report has no "## Ops" part');
	return { ops };
}

const count = (text, one, many) => {
	const n = text
		.split('\n')
		.filter(
			l => l.trim() && l.trim() !== 'none' && !/^\W*(Stop|Root cause|No change)\W*:/i.test(l)
		).length;
	return `${n} ${n === 1 ? one : many}`;
};

// The short message for the caller: the verdict, the counts and the path of the full report, in 4
// lines or fewer.
function shortReport(kind, parsed, file) {
	const lines = [];
	if (kind === 'reviewer') {
		lines.push(
			parsed.verdict === 'CLEAN'
				? 'REVIEW: CLEAN'
				: `REVIEW: BLOCKING (${parsed.findings.filter(f => f.severity === 'blocking').length})`
		);
		if (parsed.findings.length) lines.push(parsed.findings.map(f => f.id).join(', '));
	} else if (kind === 'curator') {
		lines.push(`Ops: ${parsed.ops.length}`);
	} else {
		lines.push(
			`${count(parsed.steps, 'step', 'steps')}, ${count(parsed.uncertainties, 'uncertainty', 'uncertainties')}`
		);
		if (parsed.stop) {
			const label = Object.keys(STOP_KINDS).find(k => STOP_KINDS[k] === parsed.stop.kind);
			lines.push(`Stop: ${label} — ${parsed.stop.reason}`);
		}
		if (parsed.rootCause) lines.push(`Root cause: ${parsed.rootCause.status}`);
	}
	lines.push(`Full report: ${file}`);
	return lines.join('\n');
}

// Parses and records the report of one agent in the run. Returns the exit code, the name that it
// recorded and the message for the caller to print.
export function recordResult(dir, name, text) {
	return withRunLock(dir, () => {
		const run = readRun(dir);
		if (!run.phase) return { code: 0, name, message: 'no run: nothing recorded' };
		try {
			const resolved = resolveName(innerName(run, name), run.awaiting ?? []);
			const kind = kindOf(resolved);
			if (kind === 'tester') {
				throw new FormatError('the script records the tester result; no agent reports it');
			}
			const parsed =
				kind === 'curator'
					? parseCurator(text)
					: kind === 'reviewer'
						? parseReview(text)
						: parseImplementer(text, {
								needsSummary: ITEM_AGENT.test(resolved) && run.stage !== 'tests',
								needsCause:
									run.stage === 'tests' &&
									run.kind === 'bug' &&
									!run.cause &&
									Boolean(rootCause(readPlan(dir))?.hypothesis),
							});
			if (parsed.stop && parsed.stop.kind !== 'finding') {
				addSignal(run, 'stop', `${parsed.stop.kind}: ${parsed.stop.reason}`);
			}
			run.results = {
				...run.results,
				[resolved]: { kind, at: new Date().toISOString(), ...parsed },
			};
			const item = run.items?.find(i => i.id === resolved.match(ITEM_AGENT)?.[1]);
			if (item && parsed.itemSummary) item.summary = parsed.itemSummary;
			// With no current item, the run keeps the entries.
			if (parsed.noChange && run.stage !== 'tests') addNoChange(item ?? run, parsed.noChange);
			run.awaiting = (run.awaiting ?? []).filter(n => n !== resolved);
			// The error and the tries of another awaited agent stay.
			if (run.apiError?.name === resolved) delete run.apiError;
			if (run.apiTries?.name === resolved) delete run.apiTries;
			const file = join(
				dir,
				'reports',
				`${outerName(run, resolved)}-${(run.events ?? []).length}.md`
			);
			// The report file comes first: if the write fails, the hook throws and records no result.
			mkdirSync(dirname(file), { recursive: true });
			writeFileSync(file, text);
			addEvent(run, 'result', resolved);
			writeRun(dir, run);
			return {
				code: 0,
				name: resolved,
				message: `Recorded the result of ${resolved}. Full report: ${file}`,
				summary: shortReport(kind, parsed, file),
			};
		} catch (err) {
			if (!(err instanceof FormatError)) throw err;
			const tail = TAILS[kindOf(name)];
			return {
				code: 1,
				name,
				message: `result ${name}: ${err.message}${tail ? `\nExpected: ${tail}` : ''}`,
			};
		}
	});
}
