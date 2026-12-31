import { randomBytes } from 'node:crypto';
import {
	appendFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { ConfigError, loadConfig } from './config.mjs';
import { commonGitPath, git } from './git.mjs';
import { itemsOf, renderIndex, writeItems } from './items.mjs';
import { buildModel } from './model.mjs';
import { stepIds } from './plan.mjs';
import { saveBuilds, snapshotTree } from './replay.mjs';

const RUN_FILE = 'run.json';
const PLAN_FILE = 'plan.md';
// The copy of the plan that the run keeps: the agents read it.
export const planPath = dir => join(dir, PLAN_FILE);
const PROGRESS_FILE = 'progress.md';
const METRICS_FILE = 'metrics.jsonl';
const MODES = ['quick', 'full'];
const SNAPSHOT_REFS = ['red', 'agreed', 'preflight', 'review', 'replan'];
export const ITEMS_DIR = 'items';
const BUILDS_DIR = 'builds';
const PLANNER_USAGE_FILE = 'planner-usage.json';
// Transcript path of a planner -> the totals that a run already counted.
const PLANNER_COUNTED_FILE = 'planner-counted.json';

// The ref of a snapshot of the run. Each run has its own refs: the worktrees of a repo share them.
// The name of an agent outside the run state: the name with a tag of the run, so that the agents of two
// runs in one session have different names. `result` accepts both forms.
export const agentTag = run => (run.id ? `-${run.id.slice(0, 4)}` : '');
// The number of starts of an agent in the run: each start of the same agent gets a new name.
const starts = (run, name) =>
	(run.events ?? []).filter(e => e.type === 'agent' && e.text === name).length;
// `ahead` counts a start that is not in the events yet.
export const outerName = (run, name, ahead = 0) => {
	const n = starts(run, name) + ahead;
	return `${name}${agentTag(run)}${n > 1 ? `-${n}` : ''}`;
};
export const innerName = (run, name) => {
	const tag = agentTag(run);
	if (!tag) return name;
	const m = name.match(new RegExp(`^(.+)${tag}(?:-\\d+)?$`));
	return m ? m[1] : name;
};

export const snapshotRef = (run, name) => `refs/workflow-core/${run.id}/${name}`;

// The folder of the saved builds of a repo at the snapshot `name`, in the state dir `dir`.
export const buildsDir = (dir, name, key) =>
	join(dir, BUILDS_DIR, name, key === '.' ? 'root' : key);

export const clearBuilds = dir => rmSync(join(dir, BUILDS_DIR), { recursive: true, force: true });

// A snapshot commit of each repo, kept by the ref `name` of the run: repo key -> sha, or null. It also
// saves the builds of each repo, except at `review`: no test copy uses that snapshot.
export const snapshotRepos = (model, run, name) =>
	Object.fromEntries(
		Object.entries(model.repos).map(([key, repo]) => {
			if (name !== 'review') {
				saveBuilds(repo.path, buildsDir(projectState(model), name, key));
			}
			return [key, snapshotTree(repo.path, snapshotRef(run, name))];
		})
	);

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

// The nearest parent folder of `root` with the config whose open run has that folder as its root, else
// null. A nested repo has its own state directory, so the run is found from the parent folders. A parent
// folder with a broken config is skipped.
export function ownerRoot(root) {
	for (let dir = dirname(realpathSync(root)); dir !== dirname(dir); dir = dirname(dir)) {
		let config;
		try {
			config = loadConfig(dir);
		} catch (err) {
			if (!(err instanceof ConfigError)) throw err;
			continue;
		}
		if (!config) continue;
		const model = buildModel(dir, config);
		const run = readRun(projectState(model));
		if (run.phase && run.phase !== 'done' && run.root === model.root) return model.root;
	}
	return null;
}

function projectRepo(model) {
	const keys = Object.keys(model.repos).sort();
	const key = model.repos['.'] ? '.' : keys[0];
	return key ? model.repos[key] : null;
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

const LOCK_DIR = 'run.lock';
const LOCK_WAIT_MS = 5000;
const LOCK_STALE_MS = 30000;

// The sums of the seconds, tokens, output tokens and cache reads of the agents of a run.
export function agentTotals(run) {
	return Object.values(run.agents ?? {}).reduce(
		(t, a) => ({
			seconds: t.seconds + a.seconds,
			tokens: t.tokens + a.tokens,
			output: t.output + a.output,
			cacheRead: t.cacheRead + (a.cacheRead ?? 0),
		}),
		{ seconds: 0, tokens: 0, output: 0, cacheRead: 0 }
	);
}

// Runs `fn` while the process holds `run.lock`, so that parallel hooks do not lose each other's write.
// The lock is a directory: `mkdir` fails when it exists. A lock older than 30 s is a dead owner's.
export function withRunLock(dir, fn) {
	mkdirSync(dir, { recursive: true });
	const lock = join(dir, LOCK_DIR);
	const until = Date.now() + LOCK_WAIT_MS;
	for (;;) {
		try {
			mkdirSync(lock);
			break;
		} catch (err) {
			if (err.code !== 'EEXIST') throw err;
			if (Date.now() - statSync(lock, { throwIfNoEntry: false })?.mtimeMs > LOCK_STALE_MS) {
				rmSync(lock, { recursive: true, force: true });
			} else if (Date.now() > until) {
				throw new Error(`run.lock is held: ${lock}`);
			} else {
				Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
			}
		}
	}
	try {
		return fn();
	} finally {
		rmSync(lock, { recursive: true, force: true });
	}
}

// Adds the time since the last phase change to the total of that phase, in seconds.
function closePhase(run, now) {
	if (!run.phaseSince || !run.lastPhase) return;
	const seconds = Math.round((now - Date.parse(run.phaseSince)) / 1000);
	run.times = { ...run.times, [run.lastPhase]: (run.times?.[run.lastPhase] ?? 0) + seconds };
}

// Adds one event to the run: the ledger lists them in order. The caller writes the run.
export function addEvent(run, type, text, fields) {
	run.events = [...(run.events ?? []), { at: new Date().toISOString(), type, text, ...fields }];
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
	if (run.items?.length) writeFileSync(join(dir, ITEMS_DIR, 'index.md'), renderIndex(run));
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
	rmSync(join(dir, ITEMS_DIR), { recursive: true, force: true });
	clearBuilds(dir);
	// git finds the repo from inside its git dir; a missing ref or no git changes nothing
	if (run.id) {
		const refs = [...SNAPSHOT_REFS, ...(run.items ?? []).map(i => `${ITEMS_DIR}/${i.id}`)];
		for (const name of refs) git(dir, ['update-ref', '-d', snapshotRef(run, name)]);
	}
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

// The saved usage of the planner, or null when there is none or it is not valid JSON. The file is deleted.
function takePlannerUsage(dir) {
	const file = join(dir, PLANNER_USAGE_FILE);
	if (!existsSync(file)) return null;
	let usage = null;
	try {
		usage = JSON.parse(readFileSync(file, 'utf8'));
	} catch {}
	rmSync(file, { force: true });
	return usage;
}

function readCounted(dir) {
	try {
		const counted = JSON.parse(readFileSync(join(dir, PLANNER_COUNTED_FILE), 'utf8'));
		return isObject(counted) ? counted : {};
	} catch {
		return {};
	}
}

function setCounted(dir, file, total) {
	const counted = { ...readCounted(dir), [file]: total };
	writeFileSync(join(dir, PLANNER_COUNTED_FILE), JSON.stringify(counted));
}

// The usage with `sign` times the usage `other` added to each of its values.
const addUsage = (usage, other, sign = 1) =>
	Object.fromEntries(
		Object.entries(usage).map(([key, value]) => [key, value + sign * (other?.[key] ?? 0)])
	);

// The part of the total of a planner transcript that no run counted yet.
const uncounted = (dir, file, total) => addUsage(total, readCounted(dir)[file], -1);

// Adds the new usage of a planner that works in an open run. The caller writes the run.
export function addPlannerUsage(dir, run, file, total) {
	const planner = addUsage(uncounted(dir, file, total), run.agents?.planner);
	run.agents = { ...run.agents, planner };
	setCounted(dir, file, total);
}

// Starts a new run after the plan is approved. It keeps a copy of the plan for `scope`.
export function startRun(dir, model, { mode, plan, planText, kind = 'feature', items = [] }) {
	const chosen = mode ?? planMode(planText) ?? 'full';
	if (!MODES.includes(chosen)) throw new Error(`mode must be one of ${MODES.join(', ')}`);
	clearRun(dir);
	mkdirSync(dir, { recursive: true });
	const planner = takePlannerUsage(dir);
	if (planText) writeFileSync(join(dir, PLAN_FILE), planText);
	if (items.length) writeItems(dir, planText, items);
	const run = {
		id: randomBytes(4).toString('hex'),
		engine: 4,
		mode: chosen,
		kind,
		phase: 'preflight',
		round: 0,
		extraRounds: 0,
		pass: 0,
		plan: plan ?? null,
		items: items.map(({ id, name, file }) => ({ id, name, file, state: 'open', summary: null })),
		branches: repoBranches(model),
		root: model.root,
		findings: [],
		startedAt: new Date().toISOString(),
	};
	if (planner) {
		const { file, total, ...usage } = planner;
		run.agents = { planner: usage };
		setCounted(dir, file, total);
	}
	addEvent(run, 'start', `mode=${chosen}, kind=${kind}`);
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

// Starts an item: an `In` of the plan, or `final` for the last check. The rounds of the old item go into
// `roundsTotal`, and `maxRounds` counts again. The red state of the old item goes into its record. A
// snapshot commit of each repo, kept by the ref `items/<id>`, marks the start of an item. The same item
// again (a resumed run) keeps its rounds and its start.
export function startItem(dir, model, id) {
	const run = readRun(dir);
	if (!run.phase || readPlan(dir) === null) throw new Error('state item needs a run with a plan');
	const item = (run.items ?? []).find(i => i.id === id);
	if (id !== 'final' && !item) {
		throw new Error(`state item: ${id} is not an item of the plan, and not final`);
	}
	if (run.item !== id) {
		run.roundsTotal = (run.roundsTotal ?? 0) + (run.round ?? 0);
		run.round = 0;
		run.extraRounds = 0;
		run.freeTries = 0;
		if (item) {
			delete run.holdsTried;
			delete run.notHolds;
		}
		const last = (run.items ?? []).find(i => i.id === run.item);
		if (item && last && run.red) {
			last.red = run.red;
			delete run.red;
		}
		if (item) {
			item.start = snapshotRepos(model, run, `${ITEMS_DIR}/${id}`);
		}
	}
	if (item) item.state = 'current';
	run.item = id;
	run.phase = id === 'final' ? 'review' : 'implement';
	addEvent(run, 'item', id);
	return writeRun(dir, run);
}

// The file of an item in the state dir.
export const itemFile = (dir, item) => join(dir, ITEMS_DIR, item.file);

// The current item of a run, as the plan describes it, or after a replan as its item file describes it:
// null in a run without items and at `final`.
export function runItem(dir, planText, run) {
	const record = run.items?.find(i => i.id === run.item);
	if (!record) return null;
	const text = record.replanned ? readFileSync(itemFile(dir, record), 'utf8') : planText;
	return itemsOf(text).find(i => i.id === run.item) ?? null;
}

// The parts of an item that decide its red result.
const testsOf = item =>
	item &&
	JSON.stringify({
		criteria: item.criteria,
		checks: item.checks,
		unit: item.unit,
		command: item.command,
	});

// Adds files with no change to an item, by path. An entry that the user kept stays as it is.
export function addNoChange(item, entries) {
	const byPath = new Map((item.noChange ?? []).map(e => [e.path, e]));
	for (const entry of entries) {
		if (!byPath.get(entry.path)?.kept) byPath.set(entry.path, entry);
	}
	item.noChange = [...byPath.values()];
}

// `item <In> --set -`: the new item file after a replan. The replan stage ends, and the next implementer
// of the item starts again from the new file. A good red result stays when the new item has the same
// criteria, Expect texts, unit and command: then the implementer writes the code, not the tests again.
export function setItem(dir, id, text) {
	const run = readRun(dir);
	const item = run.items?.find(i => i.id === id);
	if (!item) throw new Error(`item: ${id} is not an item of the run`);
	if (run.stage !== 'replan' || run.item !== id) {
		throw new Error(`item --set: the run is not at the replan stage of ${id}`);
	}
	const fresh = itemsOf(text).find(i => i.id === id);
	if (!fresh) {
		throw new Error(
			`item --set: the text has no item ${id}: its first line is \`# ${id} — <name>\``
		);
	}
	// The planner edits the item file, so the old item is read from the same file.
	const file = itemFile(dir, item);
	const old = existsSync(file) ? itemsOf(readFileSync(file, 'utf8')).find(i => i.id === id) : null;
	const keepRed = run.red?.status === 'red' && testsOf(old) === testsOf(fresh);
	writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`);
	item.replanned = true;
	delete item.noChange;
	delete run.stage;
	delete run.replan;
	delete run.holdsTried;
	delete run.notHolds;
	if (!keepRed) delete run.red;
	addEvent(run, 'item', `${id} replanned${keepRed ? ': the red result stays' : ''}`);
	return writeRun(dir, run);
}

// A request of the user that the plan does not cover, for example "write manual test cases after".
// It is kept in the run, so that /clear does not lose it, and the report lists it.
export function addRequest(dir, text) {
	const request = text.trim().replace(/\n/g, '; ');
	if (!request) throw new Error('state request needs text on stdin');
	const run = readRun(dir);
	if (!run.phase) throw new Error('state request needs a run');
	addEvent(run, 'request', request);
	return writeRun(dir, run);
}

// The requests of the user in a run, in order.
export const requestsOf = run =>
	(run.events ?? []).filter(e => e.type === 'request').map(e => e.text);

export function addNote(dir, text) {
	const note = text.trim().replace(/\n/g, '; ');
	if (!note) throw new Error('state note needs text on stdin');
	const run = readRun(dir);
	if (!run.phase) throw new Error('state note needs a run');
	addEvent(run, 'note', note);
	return writeRun(dir, run);
}

// The progress of a run against the steps of its plan. `next` is the first step that is not done;
// `itemNext` is the same inside the current item.
export function progress(run, planText) {
	const all = stepIds(planText);
	const groups = run.items?.length
		? itemsOf(planText).map(i => ({ id: i.id, name: i.name, steps: i.steps.map(s => s.id) }))
		: [];
	const doneSteps = new Set(run.steps ?? []);
	const open = list => list.find(id => !doneSteps.has(id)) ?? null;
	const current = groups.find(t => t.id === run.item);
	return {
		item: run.item ?? null,
		items: groups,
		all,
		done: all.filter(id => doneSteps.has(id)),
		next: open(all),
		itemNext: open(current ? current.steps : all),
		blocking: (run.findings ?? []).filter(f => f.pass === run.pass && f.severity === 'blocking'),
	};
}

// A short view of the run for `state`: the place of the run and its last events. `state --json` has
// the full state.
export function renderRun(run) {
	if (!run.phase) return 'No run.';
	const place = ['mode', 'kind', 'phase', 'stage', 'item', 'round', 'result']
		.filter(key => run[key] !== undefined && run[key] !== null)
		.map(key => `${key}=${run[key]}`)
		.join(' ');
	const lines = [`run ${run.id ?? '?'}: ${place}`];
	if (run.awaiting?.length) lines.push(`awaiting: ${run.awaiting.join(', ')}`);
	if (run.ask) lines.push(`question: ${run.ask.question.split('\n')[0]}`);
	const events = (run.events ?? []).slice(-8);
	if (events.length) lines.push('last events:', ...events.map(e => `- ${e.type}: ${e.text}`));
	lines.push('Full state: `state --json`.');
	return lines.join('\n');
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
		`item: ${run.item ?? '-'}`,
		`plan: ${run.plan ?? '-'}`,
	].join(' | ');
	const steps = p.items.length
		? p.items.flatMap(t => [`### ${t.id}`, ...t.steps.map(mark)])
		: p.all.map(mark);
	const finding = f =>
		`- ${f.id} ${f.path}${f.category ? ` (${f.category})` : ''}: ${f.summary ?? ''}`;
	return [
		'# Workflow progress',
		'',
		header,
		...(run.cause ? ['', `root cause: ${run.cause.status} - ${run.cause.evidence}`] : []),
		...(run.red
			? ['', `tests first: ${run.red.status} - ${run.red.files.length} test file(s) hashed`]
			: []),
		'',
		...(run.items?.length ? ['## Items', '', renderIndex(run).trimEnd(), ''] : []),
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
		'## Events',
		'',
		...(run.events ?? []).map(e => `- ${e.at} ${e.type}: ${e.text}`),
		'',
	].join('\n');
}

// Records the findings of one review pass, and decides the next step:
// report (no blocking finding), fix (another round), or ask (no round left). A finding is
// {reviewer, id, severity, path, category, summary}.
export function recordReview(dir, findings, maxRounds) {
	const run = readRun(dir);
	const pass = (run.pass ?? 0) + 1;
	const round = run.round ?? 0;
	const item = run.item ?? null;
	// A should-fix finding that did not go to the fix stays open.
	const older = (run.findings ?? []).map(f =>
		f.item === item && (f.severity === 'blocking' || f.sent) ? { ...f, replaced: true } : f
	);
	const all = [...older, ...findings.map(f => ({ ...f, pass, round, item }))];
	const blocking = findings.filter(f => f.severity === 'blocking');
	let next;
	let reason;
	if (blocking.length === 0) next = 'report';
	else if (round >= maxRounds) {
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
		next,
		reason,
	};
	addEvent(run, 'review', renderReview(result).replace(/\n/g, '; '));
	writeRun(dir, run);
	return result;
}

function renderReview(result) {
	const lines = [
		`pass ${result.pass}: ${result.blocking} blocking, ${result.shouldFix} should fix`,
	];
	lines.push(`NEXT: ${result.next}${result.reason ? ` (${result.reason})` : ''}`);
	return lines.join('\n');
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
	const asks = (run.events ?? []).filter(e => e.type === 'ask');
	const askKeys = asks.map(e => e.key ?? e.text);
	const entry = {
		at: new Date(now).toISOString(),
		mode: run.mode ?? null,
		kind: run.kind ?? 'feature',
		rounds: (run.roundsTotal ?? 0) + (run.round ?? 0),
		passes: run.pass ?? 0,
		...input,
		added: size.added,
		deleted: size.deleted,
		files: size.files.length,
		ratio: input.estimate > 0 ? Math.round((changed / input.estimate) * 100) / 100 : null,
		asked: Boolean(run.asked),
		seconds: run.startedAt ? Math.round((now - Date.parse(run.startedAt)) / 1000) : null,
		times: run.times ?? {},
		tokens: agentTotals(run).tokens,
		agentSeconds: agentTotals(run).seconds,
		red: run.red ? { status: run.red.status, changed: run.red.changed ?? [] } : null,
		cause: run.cause ? { status: run.cause.status, evidence: run.cause.evidence } : null,
		findings: run.findings ?? [],
		signals: run.signals ?? [],
		// `<kind>: <first line of the question>`
		asks: asks.map(e => e.text),
		repeatedAsks: askKeys.length - new Set(askKeys).size,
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
	const askKinds = {};
	let repeatedAsks = 0;
	for (const e of entries) {
		const asks = Array.isArray(e.asks) ? e.asks : [];
		for (const ask of asks) {
			const kind = ask.split(':')[0];
			askKinds[kind] = (askKinds[kind] ?? 0) + 1;
		}
		// An entry of an older version has no count: there, the same text is the same question.
		repeatedAsks += e.repeatedAsks ?? asks.length - new Set(asks).size;
		for (const f of Array.isArray(e.findings) ? e.findings : []) {
			const reviewer = f.reviewer ?? 'unknown';
			if (f.severity === 'blocking') blocking[reviewer] = (blocking[reviewer] ?? 0) + 1;
			if (f.category) categories[f.category] = (categories[f.category] ?? 0) + 1;
		}
	}
	const runs = entries.length;
	const kinds = {};
	for (const e of entries) kinds[e.kind ?? 'feature'] = (kinds[e.kind ?? 'feature'] ?? 0) + 1;
	const ratios = entries.map(e => e.ratio).filter(r => typeof r === 'number');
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
		medianRatio: median(ratios),
		meanSeconds: timed.length ? timed.reduce((n, e) => n + e.seconds, 0) / timed.length : null,
		meanPhaseSeconds: phases,
		blockingByReviewer: blocking,
		categories,
		askKinds,
		repeatedAsks,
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
	];
	if (summary.medianRatio !== null) {
		lines.push(`size against the estimate (median): ${summary.medianRatio.toFixed(2)}x`);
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
	if (Object.keys(summary.askKinds).length) {
		lines.push('questions by kind:', ...pairs(summary.askKinds));
		lines.push(`repeated questions: ${summary.repeatedAsks}`);
	}
	return lines.join('\n');
}

// Keeps the usage of the planner, which ends before a run starts, for `startRun`.
export function savePlannerUsage(dir, file, total) {
	mkdirSync(dir, { recursive: true });
	const saved = { ...uncounted(dir, file, total), file, total };
	writeFileSync(join(dir, PLANNER_USAGE_FILE), JSON.stringify(saved));
}
