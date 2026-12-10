import { rootCause } from './plan.mjs';
import { addEvent, innerName, readPlan, readRun, withRunLock, writeRun } from './runstate.mjs';
import { readSummary } from './summary.mjs';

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
const SECTIONS = [...REQUIRED_SECTIONS, 'Disputed findings'];

const TAILS = {
	tester:
		'The last line of the report is `RESULT: PASS` or `RESULT: FAIL (<c> caused, <u> unsure, <p> pre-existing)`. Put nothing after it.',
	reviewer:
		'Each finding is `- B1 [<category>] <path:line> — <problem> — <scenario> — <fix>` (`F1` under "## Should fix"). The last line is `REVIEW: CLEAN` or `REVIEW: BLOCKING (<n>)`.',
	implementer: `The report has the sections ${REQUIRED_SECTIONS.map(s => `**${s}**`).join(', ')}, and **Disputed findings** in a fix round. Each dispute is \`- <id> — <evidence> — <why the finding is wrong>\`. An optional \`Stop: plan change — <reason>\` or \`Stop: wrong test — <reason>\` line makes the user decide. A bug T1 report with a hypothesis also has \`Root cause: confirmed|refuted — <path>:<line> — <evidence>\`.`,
};

class FormatError extends Error {}

const short = name => name.slice(name.lastIndexOf(':') + 1);
const kindOf = name => {
	const type = short(name);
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

function parseTester(text, dir) {
	const m = lastLine(text).match(
		/^RESULT: (?:PASS|FAIL \((\d+) caused, (\d+) unsure, (\d+) pre-existing\))$/
	);
	if (!m) throw new FormatError('the last line is not a RESULT line');
	const saved = readSummary(dir);
	if (!saved) throw new FormatError('there is no saved summary: run `check --json` first');
	if (lastLine(text) !== saved.result) {
		throw new FormatError(
			`the RESULT line differs from the saved summary. The right line is: ${saved.result}`
		);
	}
	const lines = part(text, 'Failures') ?? [];
	const want = (part(saved.report, 'Failures') ?? []).sort();
	if (want.join('\n') !== [...lines].sort().join('\n')) {
		throw new FormatError(
			`the "## Failures" lines differ from the saved summary. Copy the report of \`check --json\` (\`summary.report\`) exactly:\n${saved.report}`
		);
	}
	const failures = lines.map(line => ({
		tag: line.match(/^- \[([\w-]+)\]/)?.[1] ?? null,
		line,
	}));
	const sent = failures.filter(f => ['caused', 'unsure'].includes(f.tag)).length;
	if (Number(m[1] ?? 0) + Number(m[2] ?? 0) > sent) {
		throw new FormatError(
			'the RESULT line counts more caused and unsure failures than the "## Failures" part lists as `- [caused] …` or `- [unsure] …`'
		);
	}
	return {
		result: m[1] === undefined ? 'PASS' : 'FAIL',
		caused: Number(m[1] ?? 0),
		unsure: Number(m[2] ?? 0),
		preExisting: Number(m[3] ?? failures.filter(f => f.tag === 'pre-existing').length),
		table: text
			.split('\n')
			.filter(l => l.startsWith('|'))
			.join('\n'),
		failures,
		flaky: part(text, 'Flaky') ?? [],
	};
}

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
			const confirms = f[4].match(/\(confirms ([^)]+)\)\s*$/)?.[1];
			findings.push({
				id: f[1],
				severity,
				category: f[2],
				path: f[3],
				summary: f[4],
				...(confirms && { confirms }),
			});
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

// The sections of an implementer report: `**Steps**`, `## Steps` and `- **Steps**: text` all count.
function sections(text) {
	const found = {};
	let current = null;
	for (const line of text.split('\n')) {
		const m = line.trim().match(HEADING);
		if (m) {
			current = SECTIONS.find(s => s.toLowerCase() === m[1].toLowerCase());
			found[current] = m[2] ? [m[2]] : [];
		} else if (current && line.trim()) found[current].push(line.trim());
	}
	return found;
}

function parseImplementer(text, { needsCause }) {
	const found = sections(text);
	const missing = REQUIRED_SECTIONS.filter(s => !found[s]);
	if (missing.length) throw new FormatError(`the report has no ${missing.join(', ')} section`);
	const cause = text.match(/^\W*Root cause\W*:\W*(confirmed|refuted)\b\s*[—-]+\s*(.+)$/im);
	if (needsCause && !cause) throw new FormatError('the report has no `Root cause:` line');
	const stop = text.match(/^\W*Stop\W*:\s*(plan change|wrong test)\s*[—-]+\s*(.+)$/im);
	const disputes = (found['Disputed findings'] ?? [])
		.filter(l => l !== 'none')
		.map(l => l.replace(/^[-*]\s+/, '').split(' — '))
		.map(([id, ...evidence]) => ({ id: id.trim(), evidence: evidence.join(' — ').trim() }));
	if (disputes.some(d => !d.id || !d.evidence)) {
		throw new FormatError('a dispute is `- <id> — <evidence> — <why the finding is wrong>`');
	}
	const body = key => (found[key] ?? []).join('\n');
	return {
		steps: body('Steps'),
		reused: body('Reused'),
		duplication: body('Duplication found'),
		uncertainties: body('Uncertainties'),
		disputes,
		...(stop && {
			stop: {
				kind: stop[1].toLowerCase() === 'plan change' ? 'plan' : 'test',
				reason: stop[2].trim(),
			},
		}),
		...(cause && { rootCause: { status: cause[1].toLowerCase(), evidence: cause[2].trim() } }),
	};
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
			const parsed =
				kind === 'tester'
					? parseTester(text, dir)
					: kind === 'reviewer'
						? parseReview(text)
						: parseImplementer(text, {
								needsCause:
									resolved === 'implementer-T1' &&
									run.kind === 'bug' &&
									!run.cause &&
									Boolean(rootCause(readPlan(dir))?.hypothesis),
							});
			run.results = {
				...run.results,
				[resolved]: { kind, at: new Date().toISOString(), ...parsed },
			};
			run.awaiting = (run.awaiting ?? []).filter(n => n !== resolved);
			addEvent(run, 'result', resolved);
			writeRun(dir, run);
			return { code: 0, name: resolved, message: `Recorded the result of ${resolved}.` };
		} catch (err) {
			if (!(err instanceof FormatError)) throw err;
			return {
				code: 1,
				name,
				message: `result ${name}: ${err.message}\nExpected: ${TAILS[kindOf(name)]}`,
			};
		}
	});
}
