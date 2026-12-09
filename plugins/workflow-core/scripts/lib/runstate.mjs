import { createHash, randomBytes } from 'node:crypto';
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { commonGitPath, git } from './git.mjs';
import { stepIds, tasks } from './plan.mjs';

const RUN_FILE = 'run.json';
const PLAN_FILE = 'plan.md';
const PROGRESS_FILE = 'progress.md';
const METRICS_FILE = 'metrics.jsonl';
const DRAFTS_DIR = 'drafts';
const MODES = ['quick', 'full'];
const REPEAT_PASSES = 3;
const SNAPSHOT_REFS = ['red', 'repro'];

// The ref of a snapshot of the run. Each run has its own refs: the worktrees of a repo share them.
export const snapshotRef = (run, name) => `refs/workflow-core/${run.id}/${name}`;

// The metrics file: `metrics.jsonl` in the state directory that all worktrees of the project's repo
// share, so the runs of a worktree stay when the worktree goes away.
export function metricsFile(model) {
	const repo = projectRepo(model);
	const dir = repo ? commonGitPath(repo.path, 'workflow-core') : null;
	return dir ? join(dir, METRICS_FILE) : null;
}

// The project's state directory: the root repo's, else the first repo's (sorted by key).
export function projectState(model) {
	return projectRepo(model)?.state ?? null;
}

function projectRepo(model) {
	const keys = Object.keys(model.repos).sort();
	const key = model.repos['.'] ? '.' : keys[0];
	return key ? model.repos[key] : null;
}

function parseValue(text) {
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

function parseJson(text, what) {
	try {
		return JSON.parse(text);
	} catch {
		throw new Error(`${what} needs JSON`);
	}
}

const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

export function readRun(dir) {
	const file = dir && join(dir, RUN_FILE);
	if (!file || !existsSync(file)) return {};
	try {
		return JSON.parse(readFileSync(file, 'utf8'));
	} catch {
		return {};
	}
}

// Adds the time since the last phase change to the total of that phase, in seconds.
function closePhase(run, now) {
	if (!run.phaseSince || !run.lastPhase) return;
	const seconds = Math.round((now - Date.parse(run.phaseSince)) / 1000);
	run.times = { ...run.times, [run.lastPhase]: (run.times?.[run.lastPhase] ?? 0) + seconds };
}

// Adds one event to the run: the ledger lists them in order. The caller writes the run.
export function addEvent(run, type, text) {
	run.events = [...(run.events ?? []), { at: new Date().toISOString(), type, text }];
}

export function writeRun(dir, run) {
	if (!dir) throw new Error('no git state directory for the run state');
	mkdirSync(dir, { recursive: true });
	const now = Date.now();
	if (run.phase && run.phase !== run.lastPhase) {
		closePhase(run, now);
		run.lastPhase = run.phase;
		run.phaseSince = new Date(now).toISOString();
	}
	run.updatedAt = new Date(now).toISOString();
	writeFileSync(join(dir, RUN_FILE), `${JSON.stringify(run, null, 2)}\n`);
	if (run.phase) writeFileSync(join(dir, PROGRESS_FILE), renderProgress(run, readPlan(dir)));
	return run;
}

export function readPlan(dir) {
	const file = dir && join(dir, PLAN_FILE);
	return file && existsSync(file) ? readFileSync(file, 'utf8') : null;
}

export function clearRun(dir) {
	if (!dir) return;
	const run = readRun(dir);
	rmSync(join(dir, RUN_FILE), { force: true });
	rmSync(join(dir, PLAN_FILE), { force: true });
	rmSync(join(dir, PROGRESS_FILE), { force: true });
	// git finds the repo from inside its git dir; a missing ref or no git changes nothing
	if (run.id)
		for (const name of SNAPSHOT_REFS) git(dir, ['update-ref', '-d', snapshotRef(run, name)]);
}

// The path of the ledger file of a run.
export const progressFile = dir => join(dir, PROGRESS_FILE);

// The mode that the `## Execution` part of a plan names (`Mode: quick`), else null.
export function planMode(text) {
	return text?.match(/^\W*mode\W*:\W*(quick|full)\b/im)?.[1].toLowerCase() ?? null;
}

// The current branch of each repo, to tell a run of this branch from a run of another branch.
export function repoBranches(model) {
	const branches = {};
	for (const [key, repo] of Object.entries(model.repos)) {
		branches[key] = git(repo.path, ['branch', '--show-current'])?.trim() || '(detached)';
	}
	return branches;
}

// The drafts of a plan: one file for each version that the user saw, in the order of saving.
// The file name starts with a hash of the plan path, so a plan file has its own drafts.
const draftPrefix = plan =>
	`${createHash('sha1')
		.update(plan ? resolve(plan) : '')
		.digest('hex')
		.slice(0, 12)}-`;

function draftFiles(dir, plan) {
	const drafts = join(dir, DRAFTS_DIR);
	if (!existsSync(drafts)) return [];
	const prefix = draftPrefix(plan);
	return readdirSync(drafts)
		.filter(name => name.startsWith(prefix))
		.sort()
		.map(name => join(drafts, name));
}

export function saveDraft(dir, plan, text) {
	if (!dir) throw new Error('no git state directory for the plan drafts');
	const next = draftFiles(dir, plan).length + 1;
	const file = join(dir, DRAFTS_DIR, `${draftPrefix(plan)}${String(next).padStart(4, '0')}.md`);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
	return next;
}

// The lines that differ between two texts, counted both ways.
function changedLines(a, b) {
	const counts = new Map();
	for (const line of a.split('\n')) counts.set(line, (counts.get(line) ?? 0) + 1);
	for (const line of b.split('\n')) counts.set(line, (counts.get(line) ?? 0) - 1);
	return [...counts.values()].reduce((n, c) => n + Math.abs(c), 0);
}

// Starts a new run after the plan is approved. It keeps a copy of the plan for `scope`. The drafts of
// the same plan file give `planChanges` and `planDiff`, and go away; the drafts of other plan files stay.
export function startRun(dir, model, { mode, plan, planText, kind = 'feature' }) {
	const chosen = mode ?? planMode(planText) ?? 'full';
	if (!MODES.includes(chosen)) throw new Error(`mode must be one of ${MODES.join(', ')}`);
	const drafts = draftFiles(dir, plan);
	const planChanges = drafts.length ? drafts.length - 1 : null;
	const planDiff =
		drafts.length && planText !== undefined
			? changedLines(readFileSync(drafts[0], 'utf8'), planText)
			: null;
	for (const file of drafts) rmSync(file, { force: true });
	clearRun(dir);
	mkdirSync(dir, { recursive: true });
	if (planText) writeFileSync(join(dir, PLAN_FILE), planText);
	const run = {
		id: randomBytes(4).toString('hex'),
		mode: chosen,
		kind,
		phase: 'preflight',
		round: 0,
		pass: 0,
		plan: plan ?? null,
		planChanges,
		planDiff,
		branches: repoBranches(model),
		findings: [],
		startedAt: new Date().toISOString(),
	};
	addEvent(run, 'start', `mode=${chosen}, kind=${kind}`);
	return writeRun(dir, run);
}

// `key=value` pairs. A value is JSON when it parses, else a string.
export function setRun(dir, pairs) {
	if (pairs.length === 0) throw new Error('state set needs key=value');
	const run = readRun(dir);
	for (const pair of pairs) {
		const at = pair.indexOf('=');
		if (at < 1) throw new Error(`state set needs key=value, not ${pair}`);
		run[pair.slice(0, at)] = parseValue(pair.slice(at + 1));
	}
	return writeRun(dir, run);
}

// Phase changes that the scripts make. They do nothing when no run started.
export function advancePhase(dir, phase) {
	const run = readRun(dir);
	if (!run.phase || run.phase === 'done') return null;
	run.phase = phase;
	addEvent(run, 'phase', phase);
	return writeRun(dir, run);
}

export function switchMode(dir, mode) {
	const run = readRun(dir);
	if (!run.phase) return null;
	run.mode = mode;
	return writeRun(dir, run);
}

// One round is one message of failures or findings to the implementer.
export function nextRound(dir, maxRounds) {
	const run = readRun(dir);
	const round = run.round ?? 0;
	if (round >= maxRounds) {
		run.asked = true;
		addEvent(run, 'round', `no round left (${round} of ${maxRounds})`);
		writeRun(dir, run);
		return { ok: false, round, maxRounds };
	}
	run.round = round + 1;
	run.phase = 'fix';
	addEvent(run, 'round', `round ${run.round} of ${maxRounds}`);
	writeRun(dir, run);
	return { ok: true, round: run.round, maxRounds };
}

// Marks a step of the plan as done. The ID must be a step of the plan copy.
export function markStep(dir, id) {
	const run = readRun(dir);
	const planText = readPlan(dir);
	if (!run.phase || planText === null) throw new Error('state step needs a run with a plan');
	if (!stepIds(planText).includes(id))
		throw new Error(`state step: ${id} is not a step of the plan`);
	if (!(run.steps ?? []).includes(id)) run.steps = [...(run.steps ?? []), id];
	addEvent(run, 'step', `${id} done`);
	writeRun(dir, run);
	return progress(run, planText);
}

// Starts a task: a `Tn` of the plan, or `final` for the last review. The rounds of the old task go
// into `roundsTotal`, and `maxRounds` counts again. The same task again (a resumed run) keeps its rounds.
export function startTask(dir, id) {
	const run = readRun(dir);
	const planText = readPlan(dir);
	if (!run.phase || planText === null) throw new Error('state task needs a run with a plan');
	if (id !== 'final' && !tasks(planText).some(t => t.id === id)) {
		throw new Error(`state task: ${id} is not a task of the plan, and not final`);
	}
	if (run.task !== id) {
		run.roundsTotal = (run.roundsTotal ?? 0) + (run.round ?? 0);
		run.round = 0;
	}
	run.task = id;
	run.phase = id === 'final' ? 'review' : 'implement';
	addEvent(run, 'task', id);
	return writeRun(dir, run);
}

export function addNote(dir, text) {
	const note = text.trim().replace(/\n/g, '; ');
	if (!note) throw new Error('state note needs text on stdin');
	const run = readRun(dir);
	if (!run.phase) throw new Error('state note needs a run');
	addEvent(run, 'note', note);
	return writeRun(dir, run);
}

// The progress of a run against the steps of its plan. `next` is the first step that is not done;
// `taskNext` is the same inside the current task.
export function progress(run, planText) {
	const all = stepIds(planText);
	const groups = tasks(planText);
	const doneSteps = new Set(run.steps ?? []);
	const open = list => list.find(id => !doneSteps.has(id)) ?? null;
	const current = groups.find(t => t.id === run.task);
	return {
		task: run.task ?? null,
		tasks: groups,
		all,
		done: all.filter(id => doneSteps.has(id)),
		next: open(all),
		taskNext: open(current ? current.steps : all),
		blocking: (run.findings ?? []).filter(f => f.pass === run.pass && f.severity === 'blocking'),
	};
}

// The ledger: the Markdown that a new session reads to continue a run.
export function renderProgress(run, planText) {
	const p = progress(run, planText);
	const mark = id => `- [${p.done.includes(id) ? 'x' : ' '}] ${id}`;
	const header = [
		`mode: ${run.mode ?? '?'}`,
		`kind: ${run.kind ?? 'feature'}`,
		`phase: ${run.phase ?? '?'}`,
		`round: ${run.round ?? 0}`,
		`task: ${run.task ?? '-'}`,
		`plan: ${run.plan ?? '-'}`,
	].join(' | ');
	const steps = p.tasks.length
		? p.tasks.flatMap(t => [`### ${t.id}`, ...t.steps.map(mark)])
		: p.all.map(mark);
	const finding = f =>
		`- ${f.id} ${f.path}${f.category ? ` (${f.category})` : ''}: ${f.summary ?? ''}${f.disputed ? ' [disputed]' : ''}`;
	const disputes = (run.findings ?? []).filter(f => f.disputed);
	const disputeState = f => {
		if ((run.findings ?? []).some(g => g.confirms === f.id && g.pass > f.pass)) return 'confirmed';
		const key = findingKey(f);
		const relisted = (run.findings ?? []).some(
			g => g.pass > f.pass && g.severity === 'blocking' && findingKey(g) === key
		);
		if (relisted) return 'unanswered';
		return run.pass > f.pass ? 'withdrawn' : 'open';
	};
	return [
		'# Workflow progress',
		'',
		header,
		...(run.cause ? ['', `root cause: ${run.cause.status} - ${run.cause.evidence}`] : []),
		...(run.red
			? ['', `tests first: ${run.red.status} - ${run.red.files.length} test file(s) hashed`]
			: []),
		'',
		'## Steps',
		'',
		...steps,
		'',
		'## Next step',
		'',
		p.next ?? 'all steps done',
		'',
		'## Open blocking findings',
		'',
		...(p.blocking.length ? p.blocking.map(finding) : ['none']),
		'',
		...(disputes.length
			? [
					'## Disputes',
					'',
					...disputes.map(f => `- ${f.id}: ${disputeState(f)} - ${f.disputed.evidence}`),
					'',
				]
			: []),
		'## Events',
		'',
		...(run.events ?? []).map(e => `- ${e.at} ${e.type}: ${e.text}`),
		'',
	].join('\n');
}

const SEVERITIES = ['blocking', 'should-fix'];

function validFinding(f) {
	return (
		isObject(f) &&
		typeof f.reviewer === 'string' &&
		typeof f.id === 'string' &&
		SEVERITIES.includes(f.severity) &&
		typeof f.path === 'string' &&
		(f.confirms === undefined || typeof f.confirms === 'string')
	);
}

// The same finding: the same reviewer, file and category. A line number does not count.
const findingKey = f => [f.reviewer, f.path.replace(/:\d.*$/, ''), f.category ?? ''].join(' | ');

// Records the findings of one review pass, and decides the next step:
// report (no blocking finding), fix (another round), or ask (the same blocking finding in the last
// three passes, or no round left).
export function recordReview(dir, text, maxRounds) {
	const findings = parseJson(text, 'state review');
	if (!Array.isArray(findings) || !findings.every(validFinding)) {
		throw new Error(
			`state review needs a JSON array of {"reviewer","id","severity","path","category","summary"}; severity is ${SEVERITIES.join(' or ')}`
		);
	}
	const run = readRun(dir);
	for (const f of findings) {
		if (
			f.confirms !== undefined &&
			!(run.findings ?? []).some(g => g.id === f.confirms && g.disputed)
		) {
			throw new Error(`state review: ${f.confirms} is not a disputed finding of an earlier pass`);
		}
	}
	const pass = (run.pass ?? 0) + 1;
	const round = run.round ?? 0;
	const all = [...(run.findings ?? []), ...findings.map(f => ({ ...f, pass, round }))];
	// A disputed finding does not count: the reviewer had to withdraw it or confirm it.
	const blockingKeys = p =>
		new Set(
			all.filter(f => f.pass === p && f.severity === 'blocking' && !f.disputed).map(findingKey)
		);
	const blocking = findings.filter(f => f.severity === 'blocking');
	let repeated = [];
	if (pass >= REPEAT_PASSES) {
		const earlier = Array.from({ length: REPEAT_PASSES - 1 }, (_, i) => blockingKeys(pass - 1 - i));
		repeated = [...blockingKeys(pass)].filter(key => earlier.every(keys => keys.has(key)));
	}
	let next;
	let reason;
	const confirmed = blocking.find(f => f.confirms !== undefined);
	const disputedKeys = new Map(
		(run.findings ?? []).filter(g => g.pass === pass - 1 && g.disputed).map(g => [findingKey(g), g])
	);
	const unanswered = blocking.map(f => disputedKeys.get(findingKey(f))).find(g => g !== undefined);
	if (blocking.length === 0) next = 'report';
	else if (confirmed) {
		next = 'ask';
		reason = `the reviewer confirms the dispute of ${confirmed.confirms}`;
	} else if (unanswered) {
		next = 'ask';
		reason = `the reviewer lists the disputed finding ${unanswered.id} again without confirms`;
	} else if (repeated.length) {
		next = 'ask';
		reason = `the same blocking finding in the last ${REPEAT_PASSES} review passes`;
	} else if (round >= maxRounds) {
		next = 'ask';
		reason = `no round left (${round} of ${maxRounds})`;
	} else next = 'fix';
	if (next === 'ask') run.asked = true;
	Object.assign(run, {
		pass,
		findings: all,
		phase: next === 'report' ? 'report' : 'review',
		next,
	});
	const result = {
		pass,
		blocking: blocking.length,
		shouldFix: findings.length - blocking.length,
		repeated,
		next,
		reason,
	};
	addEvent(run, 'review', renderReview(result).replace(/\n/g, '; '));
	writeRun(dir, run);
	return result;
}

export function renderReview(result) {
	const lines = [
		`pass ${result.pass}: ${result.blocking} blocking, ${result.shouldFix} should fix`,
	];
	if (result.repeated.length) lines.push('repeated:', ...result.repeated.map(k => `  ${k}`));
	lines.push(`NEXT: ${result.next}${result.reason ? ` (${result.reason})` : ''}`);
	return lines.join('\n');
}

// Records the disputes of the implementer: each ID must be a blocking finding of the last review pass.
export function recordDisputes(dir, text) {
	const disputes = parseJson(text, 'state dispute');
	const valid = d =>
		isObject(d) && typeof d.id === 'string' && typeof d.evidence === 'string' && d.evidence.trim();
	if (!Array.isArray(disputes) || !disputes.every(valid)) {
		throw new Error('state dispute needs a JSON array of {"id","evidence"}');
	}
	const run = readRun(dir);
	const targets = disputes.map(d => {
		const found = (run.findings ?? []).find(
			f => f.id === d.id && f.pass === run.pass && f.severity === 'blocking'
		);
		if (!found)
			throw new Error(`state dispute: ${d.id} is not a blocking finding of the last pass`);
		return [found, d.evidence.trim()];
	});
	for (const [found, evidence] of targets) found.disputed = { evidence, round: run.round ?? 0 };
	addEvent(run, 'dispute', targets.map(([f]) => f.id).join(', '));
	writeRun(dir, run);
	return targets.map(([f]) => f.id);
}

const CAUSES = ['confirmed', 'refuted'];

// Records the check of the root cause of a bug: a refuted cause asks the user.
export function recordCause(dir, status, text) {
	if (!CAUSES.includes(status)) throw new Error(`state cause needs ${CAUSES.join(' or ')}`);
	const evidence = text.trim().replace(/\n/g, '; ');
	if (!evidence) throw new Error('state cause needs the evidence on stdin');
	const run = readRun(dir);
	if (run.kind !== 'bug') throw new Error('state cause needs a bug run');
	run.cause = { status, evidence, at: new Date().toISOString() };
	const next = status === 'refuted' ? 'ask' : 'fix';
	if (next === 'ask') run.asked = true;
	addEvent(run, 'cause', `${status}: ${evidence}`);
	writeRun(dir, run);
	return { status, evidence, next };
}

const METRIC_INPUT = ['result', 'caused', 'unsure', 'flaky', 'estimate'];

// Records a run. The script adds what it knows: the mode, the rounds, the passes, the size and the
// findings (with their summaries, for `learn`). The input gives only the tester counts, the result and the size estimate of the plan.
export function recordMetrics(dir, text, size, file = dir && join(dir, METRICS_FILE)) {
	const input = text.trim() ? parseJson(text, 'metrics record') : {};
	if (!isObject(input)) throw new Error('metrics record needs a JSON object');
	const unknown = Object.keys(input).filter(k => !METRIC_INPUT.includes(k));
	if (unknown.length) {
		throw new Error(
			`metrics record takes only ${METRIC_INPUT.join(', ')}; not ${unknown.join(', ')}`
		);
	}
	if (!dir) throw new Error('no git state directory for metrics');
	const run = readRun(dir);
	if (run.phase === 'done') throw new Error('metrics record: this run is already recorded');
	const now = Date.now();
	closePhase(run, now);
	const changed = size.added + size.deleted;
	const entry = {
		at: new Date(now).toISOString(),
		mode: run.mode ?? null,
		kind: run.kind ?? 'feature',
		rounds: (run.roundsTotal ?? 0) + (run.round ?? 0),
		passes: run.pass ?? 0,
		planChanges: run.planChanges ?? null,
		planDiff: run.planDiff ?? null,
		...input,
		added: size.added,
		deleted: size.deleted,
		files: size.files.length,
		ratio: input.estimate > 0 ? Math.round((changed / input.estimate) * 100) / 100 : null,
		asked: Boolean(run.asked),
		seconds: run.startedAt ? Math.round((now - Date.parse(run.startedAt)) / 1000) : null,
		times: run.times ?? {},
		repro: run.repro ? { status: run.repro.status, changed: run.repro.changed ?? [] } : null,
		red: run.red ? { status: run.red.status, changed: run.red.changed ?? [] } : null,
		cause: run.cause ? { status: run.cause.status, evidence: run.cause.evidence } : null,
		findings: run.findings ?? [],
	};
	mkdirSync(dirname(file), { recursive: true });
	appendFileSync(file, `${JSON.stringify(entry)}\n`);
	if (run.phase) {
		run.phase = 'done';
		run.phaseSince = new Date(now).toISOString();
		addEvent(run, 'metrics', `recorded${input.result ? `: ${input.result}` : ''}`);
		writeRun(dir, run);
	}
	return entry;
}

export function readMetrics(file) {
	if (!file || !existsSync(file)) return [];
	return readFileSync(file, 'utf8')
		.split('\n')
		.filter(Boolean)
		.flatMap(line => {
			try {
				return [JSON.parse(line)];
			} catch {
				return [];
			}
		});
}

function median(xs) {
	if (xs.length === 0) return null;
	const sorted = [...xs].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const minutes = s => `${(s / 60).toFixed(1)} min`;

export function summarizeMetrics(entries) {
	const num = v => (typeof v === 'number' ? v : 0);
	const blocking = {};
	const categories = {};
	let disputes = 0;
	let confirmedDisputes = 0;
	for (const e of entries) {
		for (const f of Array.isArray(e.findings) ? e.findings : []) {
			if (f.disputed) disputes++;
			if (f.confirms) confirmedDisputes++;
			const reviewer = f.reviewer ?? 'unknown';
			if (f.severity === 'blocking') blocking[reviewer] = (blocking[reviewer] ?? 0) + 1;
			if (f.category) categories[f.category] = (categories[f.category] ?? 0) + 1;
		}
	}
	const runs = entries.length;
	const kinds = {};
	for (const e of entries) kinds[e.kind ?? 'feature'] = (kinds[e.kind ?? 'feature'] ?? 0) + 1;
	const ratios = entries.map(e => e.ratio).filter(r => typeof r === 'number');
	const planChanges = entries.map(e => e.planChanges).filter(n => typeof n === 'number');
	const timed = entries.filter(e => typeof e.seconds === 'number');
	const phases = {};
	for (const e of timed) {
		for (const [phase, s] of Object.entries(e.times ?? {}))
			phases[phase] = (phases[phase] ?? 0) + s;
	}
	for (const phase of Object.keys(phases)) phases[phase] = phases[phase] / timed.length;
	return {
		runs,
		kinds,
		meanRounds: runs ? entries.reduce((n, e) => n + num(e.rounds), 0) / runs : null,
		caused: entries.reduce((n, e) => n + num(e.caused), 0),
		asked: entries.filter(e => e.asked).length,
		disputes,
		confirmedDisputes,
		medianRatio: median(ratios),
		medianPlanChanges: median(planChanges),
		meanSeconds: timed.length ? timed.reduce((n, e) => n + e.seconds, 0) / timed.length : null,
		meanPhaseSeconds: phases,
		blockingByReviewer: blocking,
		categories,
	};
}

export function renderMetrics(summary) {
	if (summary.runs === 0) return 'No workflow runs recorded.';
	const pairs = (obj, show = v => v) =>
		Object.entries(obj)
			.sort((a, b) => b[1] - a[1])
			.map(([k, v]) => `  ${k}: ${show(v)}`);
	const kinds = Object.entries(summary.kinds)
		.map(([k, v]) => `${v} ${k}`)
		.join(', ');
	const lines = [
		`runs: ${summary.runs} (${kinds})`,
		`mean rounds: ${summary.meanRounds.toFixed(1)}`,
		`caused failures: ${summary.caused}`,
		`stopped to ask: ${summary.asked} of ${summary.runs}`,
		`disputes: ${summary.disputes} (${summary.confirmedDisputes} confirmed)`,
	];
	if (summary.medianRatio !== null) {
		lines.push(`size against the estimate (median): ${summary.medianRatio.toFixed(2)}x`);
	}
	if (summary.medianPlanChanges !== null) {
		lines.push(`plan changes before the approval (median): ${summary.medianPlanChanges}`);
	}
	if (summary.meanSeconds !== null) {
		lines.push(`mean time: ${minutes(summary.meanSeconds)}`);
		if (Object.keys(summary.meanPhaseSeconds).length) {
			lines.push('mean time by phase:', ...pairs(summary.meanPhaseSeconds, minutes));
		}
	}
	if (Object.keys(summary.blockingByReviewer).length) {
		lines.push('blocking findings by reviewer:', ...pairs(summary.blockingByReviewer));
	}
	if (Object.keys(summary.categories).length) {
		lines.push('findings by category:', ...pairs(summary.categories));
	}
	return lines.join('\n');
}
