import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentModel } from './config.mjs';
import { runChecks } from './check.mjs';
import { coverage, renderCoverage } from './coverage.mjs';
import { duplicates, unusedExports } from './duplicates.mjs';
import {
	alsoCheck,
	criteriaUpTo,
	needsTestsFirst,
	rootCause,
	stepIds,
	tasks,
	testsFirst,
} from './plan.mjs';
import { branchTicket, preflight } from './preflight.mjs';
import { fill } from './prompts.mjs';
import { buildReport, reportFile } from './report.mjs';
import { renderRed, runCriteria, runRed } from './red.mjs';
import { snapshotTree } from './replay.mjs';
import {
	addEvent,
	addNote,
	advancePhase,
	nextRound,
	outerName,
	planPath,
	progress,
	projectState,
	readPlan,
	readRun,
	recordDisputes,
	recordReview,
	snapshotRef,
	startTask,
	switchMode,
	writeRun,
} from './runstate.mjs';
import { matchedReviewers, renderScope, scope } from './scope.mjs';
import { testerResult } from './summary.mjs';
import { touched } from './touched.mjs';

const WC = fileURLToPath(new URL('../wc.mjs', import.meta.url));
const SENT_TAGS = ['caused', 'unsure'];
const CHOICES = ['continue', 'accept', 'stop'];
const MEANS = {
	continue:
		'go on; the words of the user go to the agent, with one more round when the rounds are used',
	accept: 'end the run as ACCEPTED (at a red question: accept the changed tests)',
	stop: 'end the run as FAIL',
};
// The choices that fit each kind of question.
const VALID = {
	preflight: ['continue', 'stop'],
	plan: ['continue', 'stop'],
	test: ['continue', 'stop'],
	check: ['continue', 'stop'],
	cause: ['continue', 'stop'],
	red: CHOICES,
	round: CHOICES,
	review: CHOICES,
};
const FIX = 'implementer-fix';

let shown = 0;

// Prints one action: its name, its fields, the WHY line, and a body that comes last. A call of `next`
// or `decide` prints one action only.
export function show(type, fields, why, body) {
	if (shown++) throw new Error(`a second action (${type})`);
	const lines = [`ACTION: ${type}`];
	for (const [key, value] of Object.entries(fields)) if (value) lines.push(`${key}: ${value}`);
	lines.push(`WHY: ${why}`);
	if (body) lines.push(body);
	console.log(lines.join('\n'));
	return 0;
}

const implementerName = task => {
	if (task === 'final') return FIX;
	return task ? `implementer-${task}` : 'implementer';
};
const roundLimit = (c, run) => c.config.process.maxRounds + run.extraRounds;
const context = (model, config, dir) => {
	const plan = readPlan(dir);
	return { model, config, dir, plan, list: tasks(plan) };
};

// A message longer than LONG lines goes to a file. The agent gets the lines that are not indented
// output, and the path of the full text.
const LONG = 60;
function brief(c, run, name, text) {
	const lines = text.split('\n');
	if (lines.length <= LONG) return text;
	const file = join(c.dir, 'messages', `${outerName(run, name)}-${(run.events ?? []).length}.md`);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
	return [
		...lines.filter(line => !/^ {4}/.test(line)),
		`The full text (${lines.length} lines, with the output of each test) is in ${file}. Read it.`,
	].join('\n');
}

// `prompt` is a function of the run: the start is in the events before the prompt names the agent.
function sendAgent(c, run, { agent, name, stage, why, prompt, message }) {
	Object.assign(run, { stage, awaiting: [name], message });
	addEvent(run, 'agent', name);
	writeRun(c.dir, run);
	return show(
		'agent',
		{
			AGENT: `workflow-core:${agent}`,
			NAME: outerName(run, name),
			MODEL: agentModel(c.config, agent),
		},
		why,
		`PROMPT:\n${prompt(run)}`
	);
}

function sendMessage(c, run, { name, stage, why, text }) {
	Object.assign(run, { stage, awaiting: [name], message: { name, text } });
	addEvent(run, 'message', name);
	writeRun(c.dir, run);
	const to = outerName(run, name);
	return show(
		'message',
		{ TO: to },
		why,
		`MESSAGE:\n${brief(c, run, name, text)}\n\nSend this with SendMessage to ${to}. If that agent is lost, run \`node "${WC}" next --fresh\`.`
	);
}

function showAsk(run) {
	return show(
		'ask',
		{ QUESTION: run.ask.question },
		run.ask.why,
		[
			'Show the question to the user. Then run one of these, with the words of the user on stdin:',
			...VALID[run.ask.kind].map(
				choice => `- node "${WC}" next decide ${choice} -   (${MEANS[choice]})`
			),
		].join('\n')
	);
}

// `resume` is the message that `decide continue` sends to the implementer, with one more round.
function ask(c, run, kind, question, why, resume) {
	run.ask = { kind, question, why, ...(resume && { resume }) };
	run.asked = true;
	addEvent(run, 'ask', `${kind}: ${question.split('\n')[0]}`);
	writeRun(c.dir, run);
	return showAsk(run);
}

const repoLines = model =>
	Object.entries(model.repos)
		.map(([key, repo]) => `- repo ${key}: \`git -C ${repo.path}\``)
		.join('\n');

const promptBase = (c, run) => ({
	wc: WC,
	planFile: planPath(c.dir),
	repos: repoLines(c.model),
	dirty: (run.dirty ?? []).join(', ') || 'none',
});

function implementerPrompt(c, run, id) {
	const steps = id ? c.list.find(t => t.id === id).steps : stepIds(c.plan);
	return fill('implementer', {
		...promptBase(c, run),
		name: outerName(run, implementerName(id)),
		task: id ?? 'the whole plan',
		steps: steps.join(', '),
		done: progress(run, c.plan).done.join(', ') || 'none',
	});
}

const fixPrompt = (c, run, findings) =>
	fill('implementer-fix', { ...promptBase(c, run), name: outerName(run, FIX), findings });

function startImplementer(c, id) {
	if (id) startTask(c.dir, id);
	const run = readRun(c.dir);
	return sendAgent(c, run, {
		agent: 'implementer',
		name: implementerName(id),
		stage: 'task',
		why: id ? `task ${id} of the plan starts` : 'the plan has no tasks: it is one task',
		prompt: r => implementerPrompt(c, r, id),
	});
}

// A new agent for a lost one: it gets its start prompt, the finished steps and the open message.
function startFresh(c, run) {
	if (run.stage === 'review') return startLostReviewers(c, run);
	const [name] = run.awaiting;
	const text = run.message?.text && brief(c, run, name, run.message.text);
	const open = text ? `\n\nThe open message for you:\n\n${text}` : '';
	return sendAgent(c, run, {
		agent: 'implementer',
		name,
		stage: run.stage,
		why: `the agent ${name} is lost: a new agent gets the finished steps and the open message`,
		prompt: r =>
			name === FIX
				? fixPrompt(c, r, text)
				: `${implementerPrompt(c, r, name.slice('implementer'.length + 1) || null)}${open}`,
		message: run.message,
	});
}

// A task before the last one of a tests-first run: the tests of later tasks still fail by design. The
// check runs only the checks that are not tests, and `next` runs the criterion tests of the done tasks.
function midTask(c, run) {
	if (!c.list.length || !needsTestsFirst(c.config, run.mode, run.kind)) return false;
	return run.task !== 'final' && run.task !== c.list.at(-1).id;
}

// Runs the checks of the change and records the result as the tester result. `checkStartedAt` marks a
// check that has no end: a next call that finds it asks the user and does not run the checks again.
async function runTester(c, run) {
	if (run.checkStartedAt) {
		return ask(
			c,
			run,
			'check',
			`No result: the checks did not end. They started at ${run.checkStartedAt}, and they may take longer than the 600000 ms limit of one Bash call. Run \`node "${WC}" check --retry --report\` by hand and show the report to the user.`,
			'a check that did not end could loop: the user decides'
		);
	}
	run.checkStartedAt = new Date().toISOString();
	writeRun(c.dir, run);
	const { summary } = await runChecks(c.model, {
		retry: true,
		kinds: midTask(c, run) ? ['typecheck', 'lint', 'other'] : null,
		also: alsoCheck(c.plan),
		reference: run.reference,
		parserReference: run.reference,
	});
	const current = readRun(c.dir);
	delete current.checkStartedAt;
	current.results = { ...current.results, tester: testerResult(summary) };
	addEvent(current, 'check', summary.result);
	writeRun(c.dir, current);
	return afterTester(c, current);
}

// The task is done: the next task starts. After the last task, the final check starts.
// A task whose steps are all done (an earlier implementer did them) does not start.
function advance(c, run) {
	const done = new Set(run.steps ?? []);
	const rest = c.list.slice(c.list.findIndex(t => t.id === run.task) + 1);
	const following = rest.find(t => !t.steps.length || t.steps.some(id => !done.has(id)));
	const skipped = rest.slice(0, following ? rest.indexOf(following) : rest.length);
	if (skipped.length) {
		addEvent(run, 'task', `${skipped.map(t => t.id).join(', ')} skipped: all steps done`);
		writeRun(c.dir, run);
	}
	if (following) return startImplementer(c, following.id);
	startTask(c.dir, 'final');
	return finalCheck(c, readRun(c.dir));
}

// Sends a message to the task implementer, or asks when the task has no round left. The first round of
// the final check starts `implementer-fix`.
function round(c, run, text, why, stage = 'task') {
	const result = nextRound(c.dir, roundLimit(c, run));
	const current = readRun(c.dir);
	if (!result.ok) {
		return ask(
			c,
			current,
			'round',
			`no round left (${result.round} of ${result.maxRounds}).\n${text}`,
			'the task used all its rounds: the user decides',
			{ text, why, stage }
		);
	}
	const name = implementerName(run.task);
	const message = `round ${result.round} of ${result.maxRounds}\n${text}`;
	if (name === FIX && !current.fixStarted) {
		current.fixStarted = true;
		return sendAgent(c, current, {
			agent: 'implementer',
			name,
			stage,
			why,
			prompt: r => fixPrompt(c, r, brief(c, r, name, message)),
			message: { name, text: message },
		});
	}
	return sendMessage(c, current, { name, stage, why, text: message });
}

// An implementer that reports `Stop:` makes the user decide. The stop is used once.
function askStop(c, run, name) {
	const stop = run.results[name]?.stop;
	if (!stop) return null;
	delete run.results[name].stop;
	const what = stop.kind === 'plan' ? 'the correct fix changes the plan' : 'a test is wrong';
	return ask(
		c,
		run,
		stop.kind,
		`The implementer reports that ${what}.\n${stop.reason}`,
		'only the user can change the plan or judge a test'
	);
}

// Runs `red` in a tests-first run. Returns the action of an ask or a fix round, or null when the tests
// are as they must be.
async function redGate(c, why, stage) {
	const red = await runRed(c.model, c.dir, c.plan);
	const current = readRun(c.dir);
	if (red.next === 'ask') {
		return ask(c, current, 'red', renderRed(red), 'the red check needs a decision of the user');
	}
	if (red.next === 'fix') return round(c, current, renderRed(red), why, stage);
	return null;
}

async function afterImplementer(c, run) {
	const stopped = askStop(c, run, implementerName(run.task));
	if (stopped !== null) return stopped;
	const first = c.list[0]?.id;
	if (!first || run.task !== first || !needsTestsFirst(c.config, run.mode, run.kind)) {
		return runTester(c, run);
	}
	if (run.kind === 'bug' && rootCause(c.plan)?.hypothesis && !run.cause) {
		run.cause = run.results[implementerName(run.task)].rootCause;
		writeRun(c.dir, run);
		if (run.cause.status === 'refuted') {
			return ask(
				c,
				run,
				'cause',
				`The implementer refutes the hypothesis of the plan.\nRoot cause: refuted — ${run.cause.evidence}`,
				'the plan rests on a cause that the code does not show: the user decides'
			);
		}
	}
	const gate = await redGate(c, 'the tests do not fail for the right reason');
	return gate ?? advance(c, readRun(c.dir));
}

async function afterTester(c, run) {
	const lines = run.results.tester.failures.filter(f => SENT_TAGS.includes(f.tag)).map(f => f.line);
	const stage = run.task === 'final' ? 'fix' : 'task';
	if (lines.length) {
		return round(
			c,
			run,
			lines.join('\n'),
			'the checks found failures that the change caused',
			stage
		);
	}
	if (midTask(c, run)) {
		const ids = criteriaUpTo(c.plan, run.task);
		const failed = await runCriteria(c.model, c.plan, ids);
		if (failed.length) {
			const text = [
				`The criterion tests of the done tasks (${ids.join(', ') || 'only (holds)'}) must pass:`,
				...failed.flatMap(f => [
					`- ${f.id}: ${f.note}`,
					...f.output.split('\n').map(l => `    ${l}`),
				]),
			].join('\n');
			return round(c, readRun(c.dir), text, 'a criterion test of a done task fails', stage);
		}
	}
	return run.task === 'final' ? finalCheck(c, run) : advance(c, run);
}

// The `## Failures` lines tagged pre-existing in the last tester result of the run.
function preExistingLines(run) {
	const last = Object.values(run.results ?? {})
		.filter(r => r.kind === 'tester')
		.sort((a, b) => a.at.localeCompare(b.at))
		.at(-1);
	return (last?.failures ?? []).filter(f => f.tag === 'pre-existing').map(f => f.line);
}

const disputeLines = run =>
	(run.findings ?? [])
		.filter(f => f.disputed && f.pass === run.pass)
		.map(f => `- ${f.id} (${f.path}): ${f.disputed.evidence}`);

function renderFacts({ duplicates: dups, unusedExports: unused }) {
	const lines = [
		...dups.map(
			d => `- duplicate: ${d.name} (${d.path}:${d.line}) has the same body as ${d.other}`
		),
		...unused.map(
			u => `- unused export: ${u.name} (${u.path}:${u.line}) is named in no other file`
		),
	];
	if (!lines.length) return 'The script found no duplicate function bodies and no unused exports.';
	return `The script found these facts about the change. It already reports each duplicate as a blocking finding: do not list the duplicates again. Judge each unused export.\n${lines.join('\n')}`;
}

// The reviewers of the pass: `reviewer`, and in full mode each matched reviewer of the config. A name
// that repeats gets a number, so that `result` can tell the agents apart.
function reviewerBlocks(c, run) {
	const changed = touched(c.model);
	const found = scope(c.model, changed, c.plan, { mode: run.mode });
	if (found.quickExceeded) switchMode(c.dir, 'full');
	const current = readRun(c.dir);
	const agents = [
		'workflow-core:reviewer',
		...(current.mode === 'full' ? matchedReviewers(c.model, c.config).map(r => r.agent) : []),
	];
	const names = [];
	for (const agent of agents) {
		const base = agent.slice(agent.lastIndexOf(':') + 1);
		let name = base;
		for (let n = 2; names.includes(name); n++) name = `${base}-${n}`;
		names.push(name);
	}
	const disputes = disputeLines(current);
	const preExisting = preExistingLines(current);
	const facts = {
		duplicates: duplicates(c.model, changed),
		unusedExports: unusedExports(c.model, changed),
	};
	const blocks = agents.map((agent, n) => ({
		name: names[n],
		text: [
			`AGENT: ${agent}`,
			`NAME: ${outerName(current, names[n], 1)}`,
			...(agentModel(c.config, agent) ? [`MODEL: ${agentModel(c.config, agent)}`] : []),
			'PROMPT:',
			fill('reviewer', {
				name: outerName(current, names[n], 1),
				wc: WC,
				planFile: planPath(c.dir),
				scopeReport: renderScope(found),
				coverageReport: renderCoverage(coverage(c.model, c.plan)),
				facts: renderFacts(facts),
				preExisting: preExisting.length ? preExisting.join('\n') : 'none',
				disputes: disputes.length
					? `${disputes.join('\n')}\nIf you still find a disputed finding wrong in the code, list it again and end its line with \`(confirms <id>)\` and your new evidence.`
					: 'none',
			}),
		].join('\n'),
	}));
	return { current, names, blocks, facts };
}

function showAgents(blocks, why) {
	return show(
		'agents',
		{ START: `all ${blocks.length} agents below, in one message, so that they run in parallel` },
		why,
		blocks.map(b => b.text).join('\n\n')
	);
}

function startReview(c, run) {
	const { current, names, blocks, facts } = reviewerBlocks(c, run);
	Object.assign(current, {
		facts,
		stage: 'review',
		awaiting: names,
		reviewers: names,
		reviewerBlocks: blocks,
		message: undefined,
	});
	for (const name of names) addEvent(current, 'agent', name);
	writeRun(c.dir, current);
	return showAgents(blocks, 'the final check is done: the reviewers read the change');
}

// The reviewers that gave no result start again, with the open message when it is for them.
function startLostReviewers(c, run) {
	const open = run.message;
	const lost = run.reviewerBlocks
		.filter(b => run.awaiting.includes(b.name))
		.map(b =>
			open?.name === b.name
				? { ...b, text: `${b.text}\n\nThe open message for you:\n\n${open.text}` }
				: b
		);
	// A restart keeps the name of the lost agent: it is not a new start.
	for (const { name } of lost) addEvent(run, 'restart', name);
	writeRun(c.dir, run);
	return showAgents(
		lost,
		'an agent is lost: a new agent gets its start prompt and the open message'
	);
}

// The final check after the last task: `red` in a tests-first run, then the review.
async function finalCheck(c, run) {
	if (c.list.length && needsTestsFirst(c.config, run.mode, run.kind)) {
		const gate = await redGate(c, 'the tests do not hold at the final check', 'fix');
		if (gate !== null) return gate;
	}
	return startReview(c, readRun(c.dir));
}

function afterReview(c, run) {
	const found = run.reviewers.flatMap(name =>
		run.results[name].findings.map(f => ({ ...f, reviewer: name, id: `${name} ${f.id}` }))
	);
	const disputed = new Set((run.findings ?? []).filter(f => f.disputed).map(f => f.id));
	const bad = found.find(f => f.confirms !== undefined && !disputed.has(f.confirms));
	if (bad) {
		return refuse(
			c,
			run,
			bad.reviewer,
			'review',
			`${bad.id} confirms ${bad.confirms}, and the implementer did not dispute that finding. Use \`(confirms <id>)\` only for a finding in the disputed list.`
		);
	}
	found.push(
		...(run.facts?.duplicates ?? []).map((d, n) => ({
			reviewer: 'script',
			id: `script D${n + 1}`,
			severity: 'blocking',
			category: 'reuse',
			path: d.path,
			summary: `${d.name} (line ${d.line}) has the same body as ${d.other}; use that code`,
		}))
	);
	const result = recordReview(c.dir, found, roundLimit(c, run));
	const current = readRun(c.dir);
	if (result.next === 'report') return toReport(c, current, 'PASS');
	const text = found
		.filter(f => f.severity === 'blocking')
		.map(f => `- ${f.id} [${f.category}] ${f.path} — ${f.summary}`)
		.join('\n');
	const why = 'the reviewers found blocking findings';
	if (result.next === 'fix') return round(c, current, text, why, 'fix');
	return ask(
		c,
		current,
		'review',
		`${result.reason}.\n${text}`,
		'the review needs a decision of the user',
		{
			text,
			why,
			stage: 'fix',
		}
	);
}

// A new agent message after a bad report: the result is cleared, so that the agent can record again.
function refuse(c, run, name, stage, error) {
	delete run.results[name];
	return sendMessage(c, run, {
		name,
		stage,
		why: 'the report of the agent does not fit the run',
		text: `${error}\nReport again.`,
	});
}

// The fix is done: its disputes are recorded, then the checks run again.
function afterFix(c, run) {
	const stopped = askStop(c, run, FIX);
	if (stopped !== null) return stopped;
	const { disputes } = run.results[FIX];
	if (disputes.length) {
		try {
			recordDisputes(c.dir, disputes);
		} catch (err) {
			return refuse(
				c,
				run,
				FIX,
				'fix',
				`${err.message}. A dispute is \`- <id> — <evidence> — <why the finding is wrong>\`, and the id is a blocking finding of the last review, for example \`reviewer B1\`.`
			);
		}
	}
	return runTester(c, readRun(c.dir));
}

// The run ends here with its result. `buildReport` records the metrics, and the phase becomes `done`.
function toReport(c, run, result) {
	delete run.ask;
	Object.assign(run, { phase: 'report', result });
	writeRun(c.dir, run);
	return show(
		'report',
		{ RESULT: result },
		'the run is finished',
		`${buildReport(c, run, result)}\n\nShow this report to the user.`
	);
}

// The plan names a ticket (by the ticket pattern), and a branch has another one.
function wrongTicket(c, result) {
	const pattern = c.config.pr.ticketPattern;
	const planned = pattern && branchTicket(c.plan, pattern);
	if (!planned) return [];
	return Object.entries(result.repos)
		.filter(([, r]) => r.ticket && r.ticket.toLowerCase() !== planned.toLowerCase())
		.map(([key, r]) => `Repo ${key}: the branch has ticket ${r.ticket}, the plan has ${planned}.`);
}

async function runPreflight(c) {
	const result = await preflight(c.model, [testsFirst(c.plan)?.unit].filter(Boolean));
	advancePhase(c.dir, 'implement');
	const current = readRun(c.dir);
	current.dirty = Object.values(result.repos).flatMap(repo => repo.dirty);
	current.reference = Object.fromEntries(
		Object.entries(c.model.repos).map(([key, repo]) => [
			key,
			snapshotTree(repo.path, snapshotRef(current, 'preflight')),
		])
	);
	const noTicket = Object.entries(result.repos).filter(([, r]) => r.ticketChecked && !r.ticket);
	const problems = [
		...(current.dirty.length ? [`There are dirty files: ${current.dirty.join(', ')}.`] : []),
		...noTicket.map(([key, r]) => `Repo ${key}: the branch ${r.branch} has no ticket.`),
		...wrongTicket(c, result),
	];
	writeRun(c.dir, current);
	if (!problems.length) return startFirst(c, current);
	return ask(
		c,
		current,
		'preflight',
		`${problems.join('\n')}\nAre the dirty files part of the task? Is the branch right?`,
		'preflight found something that only the user can judge'
	);
}

// A bug plan with no tasks has only manual criteria: `red` asks the user once, before the implementer.
async function startFirst(c, run) {
	if (!c.list.length && !run.redAsked && needsTestsFirst(c.config, run.mode, run.kind)) {
		run.redAsked = true;
		writeRun(c.dir, run);
		const red = await runRed(c.model, c.dir, c.plan);
		if (red.next === 'ask') {
			return ask(
				c,
				readRun(c.dir),
				'red',
				renderRed(red),
				'the red check needs a decision of the user'
			);
		}
	}
	return startImplementer(c, c.list[0]?.id ?? null);
}

const STAGES = { task: afterImplementer, fix: afterFix, review: afterReview };

function proceed(c, run, fresh) {
	if (run.phase === 'report') return toReport(c, run, run.result);
	if (run.awaiting?.length) {
		if (fresh) return startFresh(c, run);
		return show(
			'wait',
			{ WAITING: run.awaiting.map(name => outerName(run, name)).join(', ') },
			'the agents have not given their results: the hooks record each report',
			`Do nothing. Run \`next\` again when each agent has given its result. The hooks record each report. If an agent finished and the hooks did not record its report, run \`node "${WC}" --root "${c.model.root}" result <name> -\` yourself, with the final report of that agent on stdin, word for word. On exit 1, send the output to that agent with SendMessage.`
		);
	}
	if (run.phase === 'preflight') return runPreflight(c);
	if (!run.stage) return startFirst(c, run);
	const expected = {
		task: [implementerName(run.task)],
		fix: [FIX],
		review: run.reviewers,
	}[run.stage];
	const missing = expected.find(name => !run.results?.[name]);
	if (missing) {
		console.error(
			`next: the run is at stage ${run.stage}, and ${missing} has no result. Run \`node "${WC}" state clear\`, then start the run again.`
		);
		return 1;
	}
	return STAGES[run.stage](c, run);
}

export async function next(model, config, { fresh = false } = {}) {
	shown = 0;
	const dir = projectState(model);
	const run = readRun(dir);
	if (!run.phase || run.phase === 'done') {
		return show(
			'none',
			{},
			run.phase ? 'the last run is done' : 'no run is open',
			`${existsSync(reportFile(dir)) && run.phase ? `Details of the last run: ${reportFile(dir)}\n` : ''}Start a run with \`node "${WC}" state start --plan <file>\` after the user approves a plan.`
		);
	}
	if (run.engine !== 2) {
		console.error(
			`This is an old run (engine 1). Run \`node "${WC}" state clear\`, then start the run again.`
		);
		return 1;
	}
	if (run.ask) return showAsk(run);
	return proceed(context(model, config, dir), run, fresh);
}

// The user answers the open question. Every choice leaves a note with the words of the user.
export async function decide(model, config, choice, words) {
	shown = 0;
	if (!CHOICES.includes(choice)) {
		console.error(`next decide: ${choice} is not one of ${CHOICES.join(', ')}`);
		return 2;
	}
	const dir = projectState(model);
	const open = readRun(dir).ask;
	if (!open) {
		console.error('next decide: no question is open');
		return 1;
	}
	if (!VALID[open.kind].includes(choice)) {
		console.error(`next decide: for this question, use one of ${VALID[open.kind].join(', ')}`);
		return 2;
	}
	addNote(dir, `${choice}: ${words}`);
	const run = readRun(dir);
	const c = context(model, config, dir);
	const { kind, resume } = run.ask;
	delete run.ask;
	if (choice === 'stop') return toReport(c, run, 'FAIL');
	if (choice === 'accept') {
		if (kind !== 'red' || !run.red?.changed?.length) return toReport(c, run, 'ACCEPTED');
		writeRun(dir, run);
		await runRed(model, dir, c.plan, { accept: true });
		return proceed(c, readRun(c.dir));
	}
	if (resume) {
		run.extraRounds = (run.extraRounds ?? 0) + 1;
		writeRun(dir, run);
		return round(c, run, `${resume.text}\n\nUser decision: ${words}`, resume.why, resume.stage);
	}
	if (['plan', 'test', 'cause'].includes(kind)) {
		const name = implementerName(run.task);
		return sendMessage(c, run, {
			name,
			stage: run.stage,
			why: 'the user decided on the question of the implementer',
			text: `User decision: ${words}`,
		});
	}
	if (kind === 'check') delete run.checkStartedAt;
	writeRun(dir, run);
	return proceed(c, run);
}
