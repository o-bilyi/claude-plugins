import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentModel } from './config.mjs';
import { runChecks } from './check.mjs';
import { coverageReport } from './coverage.mjs';
import { duplicates, unusedExports } from './duplicates.mjs';
import { itemsOf, renderIndex } from './items.mjs';
import { alsoCheck, criteria, needsTestsFirst, rootCause, stepIds, testsFirst } from './plan.mjs';
import { branchTicket, preflight } from './preflight.mjs';
import {
	addSignal,
	collectSignals,
	lessonsFor,
	MAX_LESSONS,
	MAX_OPS,
	parseLessonOps,
	readLessons,
	validateLessons,
	writeLessons,
	LESSONS_FILE,
} from './lessons.mjs';
import { fill } from './prompts.mjs';
import { buildReport, reportFile } from './report.mjs';
import { pathOf, redHolds, renderRed, runRed, unitOf } from './red.mjs';
import { snapshotTree } from './replay.mjs';
import {
	applySpec,
	fallbackSpec,
	parseSpec,
	parseSpecOps,
	readSpec,
	specDelta,
	testExists,
	testOf,
	validateSpecOps,
	writeSpec,
} from './spec.mjs';
import {
	addEvent,
	addNote,
	advancePhase,
	itemFile,
	metricsFile,
	nextRound,
	outerName,
	planPath,
	progress,
	projectState,
	readMetrics,
	readPlan,
	readRun,
	recordReview,
	requestsOf,
	runItem,
	snapshotRef,
	startItem,
	switchMode,
	writeRun,
} from './runstate.mjs';
import { diffstat, matchedReviewers, renderScope, scope } from './scope.mjs';
import { missingStepFiles } from './step-files.mjs';
import { testerResult } from './summary.mjs';
import { touched, touchedKey } from './touched.mjs';

const WC = fileURLToPath(new URL('../wc.mjs', import.meta.url));
const SENT_TAGS = ['caused', 'unsure'];
// The tags of failures that make the checks run again after the next change.
const OPEN_TAGS = [...SENT_TAGS, 'environment'];
const ANSWERS = ['continue', 'accept', 'stop'];
const CHOICES = ['fix', 'keep', ...ANSWERS];
const MEANS = {
	fix: 'fix: at an item question, fix the findings of the item in the same item',
	continue:
		'continue: go on; your words go to the agent, with one more round when the rounds are used',
	keep: 'keep: at a plan question, keep the plan as it is; your words go to the implementer',
	accept: 'accept: end the run as ACCEPTED (at a red question: accept the changed tests)',
	stop: 'stop: end the run as FAIL (at an item question: as STOPPED, with the items that are done)',
};
// The meaning of a choice that is different at one kind of question.
const MEANS_OF = {
	spec: {
		continue:
			'continue: apply the drops whose S-IDs are in your words (for example "S1 S3"); "none" keeps every entry',
	},
	lessons: {
		continue:
			'continue: write the lessons whose IDs are in your words (for example "L1 L3"); "none" writes no lesson',
	},
	plan: {
		continue:
			'continue: the user agrees with the change: the planner writes a new item from the reason and the words of the user',
	},
};
// The choices that fit each kind of question.
const VALID = {
	preflight: ['continue', 'stop'],
	plan: ['continue', 'keep', 'stop'],
	test: ['continue', 'stop'],
	finding: ['continue', 'stop'],
	check: ['continue', 'stop'],
	environment: ANSWERS,
	cause: ['continue', 'stop'],
	item: ['fix', 'continue', 'stop'],
	red: ANSWERS,
	round: ANSWERS,
	review: ANSWERS,
	lessons: ['continue'],
	spec: ['continue'],
	api: ['continue', 'stop'],
};
const FIX = 'implementer-fix';
// The questions whose answers are signals: the user corrects the work of the agents.
const USER_ASKS = ['plan', 'test', 'finding', 'cause', 'review', 'round'];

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
const context = (model, config, dir) => ({
	model,
	config,
	dir,
	plan: readPlan(dir),
});

// A message body goes to a file in the `messages` folder. The agent gets one line that names the file.
// A filled prompt of more than LONG_PROMPT lines goes to a file too.
const LONG_PROMPT = 20;
function stash(c, run, name, text, suffix = '') {
	const file = join(
		c.dir,
		'messages',
		`${outerName(run, name)}-${(run.events ?? []).length}${suffix}.md`
	);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
	return file;
}
const brief = (c, run, name, text) =>
	`Read the file ${stash(c, run, name, text)}. It has the full message.`;

function promptLine(c, run, name, prompt, label = outerName(run, name)) {
	if (prompt.split('\n').length <= LONG_PROMPT) return prompt;
	return `You are ${label}. Read the file ${stash(c, run, name, prompt, '-prompt')}. It has your full prompt.`;
}

// `prompt` is a function of the run: the start is in the events before the prompt names the agent.
function sendAgent(c, run, { agent, name, stage, why, prompt, message }) {
	// The planner of a replan ends with `item --set`, not with a `result`: nothing waits for its name.
	Object.assign(run, { stage, awaiting: agent === 'planner' ? [] : [name], message });
	addEvent(run, 'agent', name);
	writeRun(c.dir, run);
	return show(
		'agent',
		{
			AGENT: `workflow-core:${agent}`,
			NAME: outerName(run, name),
			// A fix round starts a new implementer on opus.
			MODEL: agent === 'implementer' && run.round > 0 ? 'opus' : agentModel(c.config, agent),
		},
		why,
		`PROMPT:\n${promptLine(c, run, name, prompt(run))}`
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
				choice =>
					`- node "${WC}" next decide ${choice} -   (${(MEANS_OF[run.ask.kind] ?? MEANS)[choice] ?? MEANS[choice]})`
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

const inItems = run => Boolean(run.items?.length);
const itemRecord = run => run.items?.find(i => i.id === run.item);

// The item of the run that is current: null in a run without items and at `final`.
const currentItem = (c, run) => (inItems(run) ? runItem(c.dir, c.plan, run) : null);

const summaries = run =>
	run.items
		.filter(i => i.state === 'done' && i.summary)
		.map(i => `- ${i.id}: ${i.summary}`)
		.join('\n') || 'none';

// The work needs tests before the code: a tests-first run, and an automatic criterion in the item (in
// the plan, for a run without items).
function hasTests(c, run) {
	if (!needsTestsFirst(c.config, run.mode, run.kind)) return false;
	const checks = currentItem(c, run)?.checks;
	if (checks?.length) return checks.some(x => x.expect || x.holds);
	const automatic = criteria(c.plan)
		.filter(x => !x.manual)
		.map(x => x.id);
	return (currentItem(c, run)?.criteria ?? automatic).some(id => automatic.includes(id));
}

// One line for each unit whose tests cannot load in the sandbox.
const sandboxNotes = run =>
	Object.entries(run.environment ?? {})
		.map(
			([unit, reason]) =>
				`\n\nThe tests of \`${unit}\` cannot load in the sandbox (${reason}). Run \`red\` and the tests of \`${unit}\` with the sandbox off.`
		)
		.join('');

// The lessons of the unit of the item (of the Tests first unit, or the first unit without items).
function lessonLines(c, item) {
	const unit = item?.unit ?? testsFirst(c.plan)?.unit ?? Object.keys(c.model.units)[0];
	return lessonsFor(c.model.root, unit).join(' ') || 'none';
}

function implementerPrompt(c, run) {
	const item = currentItem(c, run);
	const what = item ? `item ${item.id} of the plan` : 'the plan';
	const job =
		run.stage === 'tests'
			? `Write the tests and the stubs of ${what}: tests and stubs only, no other code. A stub has its signature and no logic. Run \`node "${WC}" red\`, and fix the tests until it prints \`RED: red\`. Then report: \`next\` sends you a message to write the code.`
			: `${redKept(run) ? `The tests of ${what} are written, and \`red\` showed that they fail as they must. Do not change the tests. ` : ''}Implement ${what}.${item ? ' Your report has the section **Item summary**.' : ''}`;
	const read = item
		? `The item file is \`${itemFile(c.dir, itemRecord(run))}\`. Read it first: it is your item. The summaries of the done items:\n\n${summaries(run)}`
		: `The plan file is \`${planPath(c.dir)}\`. Read it first: it is the plan of the run.`;
	const steps = item ? item.steps.map(step => step.id) : stepIds(c.plan);
	return `${fill('implementer', {
		wc: WC,
		repos: repoLines(c.model),
		dirty: (run.dirty ?? []).join(', ') || 'none',
		name: outerName(run, implementerName(run.item)),
		job,
		read,
		steps: steps.join(', ') || 'none',
		done: progress(run, c.plan).done.join(', ') || 'none',
		lessons: lessonLines(c, item),
	})}${sandboxNotes(run)}`;
}

const fixPrompt = (c, run, findings) =>
	`${fill('implementer-fix', { ...promptBase(c, run), name: outerName(run, FIX), findings })}${sandboxNotes(run)}`;

// After a replan with the same tests, the red result of the item stays: the tests stage is done.
const redKept = run => run.red?.status === 'red';

function startImplementer(c, id) {
	if (id) startItem(c.dir, c.model, id);
	const run = readRun(c.dir);
	return sendAgent(c, run, {
		agent: 'implementer',
		name: implementerName(id),
		stage: hasTests(c, run) && !redKept(run) ? 'tests' : 'task',
		why: id ? `item ${id} of the plan starts` : 'the plan has no items: it is one task',
		prompt: r => implementerPrompt(c, r),
	});
}

// The prompt of a new implementer: its start prompt (`fixPrompt` for the fix agent), the finished steps
// and the open message.
function implementerStart(c, run, name, message) {
	const text = message && brief(c, run, name, message);
	if (name === FIX) return fixPrompt(c, run, text);
	return `${implementerPrompt(c, run)}${text ? `\n\nThe open message for you:\n\n${text}` : ''}`;
}

// A new agent for a lost one.
function startFresh(c, run) {
	if (run.stage === 'spec') return startSpec(c, run);
	if (run.stage === 'learn') return startLearn(c, run);
	if (run.stage === 'review') return startLostReviewers(c, run);
	const [name] = run.awaiting;
	return sendAgent(c, run, {
		agent: 'implementer',
		name,
		stage: run.stage,
		why: `the agent ${name} is lost: a new agent gets the finished steps and the open message`,
		prompt: r => implementerStart(c, r, name, run.message?.text),
		message: run.message,
	});
}

// The item of a check. A run with no items starts `final` after its first check, so all its checks are `final`.
const checkItem = run => (inItems(run) ? run.item : 'final');

// Runs the checks of the change and records the result as the tester result. `checkStartedAt` marks a
// check that has no end: a next call that finds it asks the user and does not run the checks again.
async function runTester(c, run) {
	if (run.checkStartedAt) {
		return ask(
			c,
			run,
			'check',
			`The checks did not end. Did you run them by hand, so that the run can go on?\nNo result: the checks did not end. They started at ${run.checkStartedAt}, and they may take longer than the 600000 ms limit of one Bash call. Run \`node "${WC}" check --retry --report\` by hand and show the report to the user.`,
			'a check that did not end could loop: the user decides'
		);
	}
	const last = run.results?.tester;
	const unchanged = run.checked?.key === touchedKey(c.model) && run.checked.item === checkItem(run);
	if (last && !last.failures.some(f => OPEN_TAGS.includes(f.tag)) && unchanged) {
		addEvent(run, 'check', 'unchanged');
		writeRun(c.dir, run);
		return afterTester(c, run);
	}
	run.checkStartedAt = new Date().toISOString();
	writeRun(c.dir, run);
	const { summary, units } = await runChecks(c.model, {
		retry: true,
		// After the last item, the checks run in every unit, not only in the units that the change touched.
		units: run.item === 'final' && inItems(run) ? Object.keys(c.model.units) : [],
		also: alsoCheck(c.plan),
		reference: run.reference,
		parserReference: run.reference,
	});
	const current = readRun(c.dir);
	delete current.checkStartedAt;
	current.results = { ...current.results, tester: testerResult(summary) };
	if (summary.caused || summary.unsure || summary.environment) delete current.checked;
	else {
		const tests = units
			.filter(u =>
				u.checks.some(x => x.kind === 'test' && x.status === 'pass' && x.mode !== 'changed')
			)
			.map(u => u.name);
		current.checked = { key: touchedKey(c.model), item: checkItem(run), tests };
	}
	addEvent(current, 'check', summary.result);
	writeRun(c.dir, current);
	return afterTester(c, current);
}

// Starts a new implementer for the round, or asks when the item has no round left. The final check
// starts `implementer-fix`.
function round(c, run, text, why, stage = 'task') {
	const result = nextRound(c.dir, roundLimit(c, run));
	const current = readRun(c.dir);
	if (!result.ok) {
		return ask(
			c,
			current,
			'round',
			`The item used all its rounds and still fails. Give one more round, accept, or stop?\nno round left (${result.round} of ${result.maxRounds}).\n${text}`,
			'the item used all its rounds: the user decides',
			{ text, why, stage }
		);
	}
	const name = implementerName(run.item);
	const message = `round ${result.round} of ${result.maxRounds}\n${text}`;
	return sendAgent(c, current, {
		agent: 'implementer',
		name,
		stage,
		why,
		prompt: r => implementerStart(c, r, name, message),
		message: { name, text: message },
	});
}

// An implementer that reports `Stop:` makes the user decide. The stop is used once.
function askStop(c, run, name) {
	const stop = run.results[name]?.stop;
	if (!stop) return null;
	delete run.results[name].stop;
	const question = {
		plan: 'The implementer says that the plan must change. Do you agree with the change below?',
		test: 'The implementer says that a test is wrong. Do you agree that the test must change?',
		finding: 'The implementer says that a review finding is wrong. Do you agree to skip it?',
	}[stop.kind];
	return ask(
		c,
		run,
		stop.kind,
		`${question}\n${stop.reason}`,
		'only the user can change the plan or judge a test or a finding'
	);
}

const redQuestion = red =>
	red.status === 'environment'
		? `The test run failed in the environment, so the new tests did not run. Fix the environment and continue, or stop?\n${renderRed(red)}`
		: `The new tests do not fail as the plan expects. Fix them, accept them, or stop?\n${renderRed(red)}`;

// Runs `red` in a tests-first run. Returns the action of an ask or a fix round, or null when the tests
// are as they must be. In the stage `tests`, a red with only `free` problems goes back to the same
// implementer with no round, two times for each item.
async function redGate(c, why, stage, testsPassed = []) {
	const red = await runRed(c.model, c.dir, c.plan, {
		item: currentItem(c, readRun(c.dir)),
		testsPassed,
	});
	const current = readRun(c.dir);
	if (red.status === 'environment') {
		if (!current.environment?.[red.unit]) addSignal(current, 'env', `${red.unit}: ${red.reason}`);
		current.environment = { ...current.environment, [red.unit]: red.reason };
	}
	if (red.next === 'ask') {
		return ask(c, current, 'red', redQuestion(red), 'the red check needs a decision of the user');
	}
	if (red.next !== 'fix') return null;
	const free = red.criteria.filter(x => !x.ok).every(x => x.free);
	if (stage === 'tests' && free && (current.freeTries ?? 0) < 2) {
		current.freeTries = (current.freeTries ?? 0) + 1;
		return sendMessage(c, current, {
			name: implementerName(current.item),
			stage,
			why: 'no test ran or a test does not load: the implementer fixes the tests, with no round',
			text: renderRed(red),
		});
	}
	return round(c, current, renderRed(red), why, stage);
}

// The tests of the item (or of the plan) are written: the recorded red of the implementer, else `red`,
// checks them. Then the implementer gets the message to write the code.
async function afterTests(c, run) {
	const name = implementerName(run.item);
	const stopped = askStop(c, run, name);
	if (stopped !== null) return stopped;
	if (run.kind === 'bug' && rootCause(c.plan)?.hypothesis && !run.cause) {
		run.cause = run.results[name].rootCause;
		writeRun(c.dir, run);
		if (run.cause.status === 'refuted') {
			return ask(
				c,
				run,
				'cause',
				`The implementer says that the cause in the plan is wrong. Do you agree?\nThe implementer refutes the hypothesis of the plan.\nRoot cause: refuted — ${run.cause.evidence}`,
				'the plan rests on a cause that the code does not show: the user decides'
			);
		}
	}
	if (!redHolds(c.model, run)) {
		const gate = await redGate(c, 'the tests do not fail for the right reason', 'tests');
		if (gate !== null) return gate;
	}
	return sendMessage(c, readRun(c.dir), {
		name,
		stage: 'task',
		why: 'the tests fail as they must: the implementer writes the code',
		text: 'The tests fail as they must. Now write the code that makes them pass, then report again.',
	});
}

function afterImplementer(c, run) {
	const stopped = askStop(c, run, implementerName(run.item));
	return stopped ?? runTester(c, run);
}

async function afterTester(c, run) {
	const environment = run.results.tester.failures.filter(f => f.tag === 'environment');
	if (environment.length) {
		for (const { unit, reason } of environment)
			run.environment = { ...run.environment, [unit]: reason };
		return ask(
			c,
			run,
			'environment',
			`Some checks did not run: a dependency cannot load. Fix the environment and continue, accept, or stop?\n${environment.map(f => f.line).join('\n')}\nTo fix: allow the file in the sandbox (/sandbox), run \`next\` outside the sandbox, or install the dependencies again. "continue" runs the checks again.`,
			'no code round can fix the environment: the user decides'
		);
	}
	const lines = run.results.tester.failures.filter(f => SENT_TAGS.includes(f.tag)).map(f => f.line);
	const stage = run.item === 'final' ? 'fix' : 'task';
	if (lines.length) {
		return round(
			c,
			run,
			lines.join('\n'),
			'the checks found failures that the change caused',
			stage
		);
	}
	if (run.item === 'final' && inItems(run)) return toReport(c, run, 'PASS');
	const item = run.item === 'final' ? null : currentItem(c, run);
	const missing = item ? missingStepFiles(c.model, item, itemRecord(run).start) : [];
	if (missing.length) {
		return round(
			c,
			run,
			`Steps not done: these files of the item are not in its diff: ${missing.join(', ')}`,
			'the diff of the item misses a file of its steps',
			stage
		);
	}
	if (!inItems(run) && run.item !== 'final') startItem(c.dir, c.model, 'final');
	return finalCheck(c, readRun(c.dir));
}

// The `## Failures` lines tagged pre-existing in the last tester result of the run.
function preExistingLines(run) {
	const last = Object.values(run.results ?? {})
		.filter(r => r.kind === 'tester')
		.sort((a, b) => a.at.localeCompare(b.at))
		.at(-1);
	return (last?.failures ?? []).filter(f => f.tag === 'pre-existing').map(f => f.line);
}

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

// What the reviewer reads first: the plan, or in an item run the item file and the diff since the start
// of the item.
function reviewRead(c, run) {
	const item = itemRecord(run);
	if (!item) {
		return `The plan file is \`${planPath(c.dir)}\`. Read it first: it is the plan of the run.`;
	}
	const diffs = Object.entries(item.start ?? {})
		.filter(([, sha]) => sha)
		.map(([key, sha]) => `- \`git -C ${c.model.repos[key].path} diff ${sha}\``);
	return [
		`The item file is \`${itemFile(c.dir, item)}\`. Read it first: it is the item that you review.`,
		'Review the change of this item only: the diff since the start of the item. A new file is not in that diff: find it with `git status --short`.',
		...diffs,
	].join('\n');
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
			promptLine(
				c,
				current,
				names[n],
				fill('reviewer', {
					name: outerName(current, names[n], 1),
					wc: WC,
					read: reviewRead(c, current),
					scopeReport: renderScope(found),
					coverageReport: coverageReport(
						c.model,
						c.plan,
						current.red,
						currentItem(c, current)?.criteria
					),
					facts: renderFacts(facts),
					preExisting: preExisting.length ? preExisting.join('\n') : 'none',
				}),
				outerName(current, names[n], 1)
			),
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
	return showAgents(blocks, 'the checks are done: the reviewers read the change');
}

// The reviewers that gave no result start again.
function startLostReviewers(c, run) {
	const lost = run.reviewerBlocks.filter(b => run.awaiting.includes(b.name));
	// A restart keeps the name of the lost agent: it is not a new start.
	for (const { name } of lost) addEvent(run, 'restart', name);
	writeRun(c.dir, run);
	return showAgents(lost, 'an agent is lost: a new agent gets its start prompt');
}

// The check after the work of an item, or of the whole plan: `red` in a tests-first run, then the review.
async function finalCheck(c, run) {
	const kept = run.red?.status === 'green' && run.red.greenKey === touchedKey(c.model);
	if (hasTests(c, run) && !kept) {
		const gate = await redGate(
			c,
			'the tests do not hold at the final check',
			run.item === 'final' ? 'fix' : 'task',
			run.checked?.key === touchedKey(c.model) ? run.checked.tests : []
		);
		if (gate !== null) return gate;
	}
	return startReview(c, readRun(c.dir));
}

// The review of an item has no blocking finding. A clean item starts the next item. An item with
// should-fix findings waits for the user. After the last item, the checks of all units run and the
// report follows: the items were reviewed one by one.
function itemDone(c, run) {
	itemRecord(run).state = 'done';
	const steps = currentItem(c, run)?.steps.map(s => s.id) ?? [];
	run.steps = [...new Set([...(run.steps ?? []), ...steps])];
	addEvent(run, 'steps', `steps of ${run.item} done`);
	Object.assign(run, { phase: 'implement', stage: undefined });
	const open = run.items.filter(i => i.state !== 'done');
	if (!open.length) {
		writeRun(c.dir, run);
		startItem(c.dir, c.model, 'final');
		return runTester(c, readRun(c.dir));
	}
	const item = itemRecord(run);
	const [following] = open;
	const found = lastFindings(run);
	if (!found.length) {
		addEvent(run, 'item', `${item.id} clean: go on`);
		writeRun(c.dir, run);
		return proceed(c, readRun(c.dir));
	}
	return ask(
		c,
		run,
		'item',
		[
			`${item.id} — ${item.name} is done. The review found ${found.length} should-fix finding(s): ${findingLines(found).replace(/\n/g, '; ')}. Fix them in ${item.id}, go on with ${following.id} — ${following.name}, or stop?`,
			'You can run /clear first. After "continue", this question shows again.',
			`Done criteria: ${currentItem(c, run).criteria.join(', ') || 'none'}`,
			`Changes against the plan, from the item summary:\n${item.summary ?? 'none'}`,
		].join('\n'),
		'an item is done with findings: the user decides'
	);
}

const lastFindings = run => (run.findings ?? []).filter(f => f.pass === run.pass);
const findingLines = found =>
	found.map(f => `- ${f.id} [${f.category}] ${f.path} — ${f.summary}`).join('\n');

function afterReview(c, run) {
	const found = run.reviewers.flatMap(name =>
		run.results[name].findings.map(f => ({ ...f, reviewer: name, id: `${name} ${f.id}` }))
	);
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
	if (result.next === 'report') {
		return inItems(current) ? itemDone(c, current) : toReport(c, current, 'PASS');
	}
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
		`The review still has blocking findings. Fix them, accept, or stop?\n${result.reason}.\n${text}`,
		'the review needs a decision of the user',
		{
			text,
			why,
			stage: 'fix',
		}
	);
}

// The fix is done: the checks run again.
function afterFix(c, run) {
	const stopped = askStop(c, run, implementerName(run.item));
	if (stopped !== null) return stopped;
	return runTester(c, readRun(c.dir));
}

// The run ends here with its result. `buildReport` records the metrics, and the phase becomes `done`.
function toReport(c, run, result) {
	delete run.ask;
	Object.assign(run, { phase: 'report', result });
	writeRun(c.dir, run);
	return closeRun(c, run);
}

// The spec stage and the learn stage run once each before the report. The spec stage needs a PASS run with
// red. The learn stage needs signals: no signals, no curator.
function closeRun(c, run) {
	if (!run.closed?.spec) {
		return run.results?.['curator-spec'] ? afterSpec(c, run) : startSpec(c, run);
	}
	if (run.closed?.learn) return showReport(c, run);
	return run.results?.['curator-learn'] ? afterLearn(c, run) : startLearn(c, run);
}

const closeSpec = run => {
	run.closed = { ...run.closed, spec: true };
	delete run.specPending;
};

const closeLearn = run => {
	run.closed = { ...run.closed, learn: true };
	delete run.proposals;
};

// The files and the facts of the spec of this run: the repo and unit of the Tests first part, the entries
// of the file, and the delta of the criteria of this run against them.
function specState(c, run) {
	const unit = unitOf(c.model, testsFirst(c.plan).unit);
	const repoPath = c.model.repos[unit.repo].path;
	const files = run.red.files
		.map(entry => relative(repoPath, join(c.model.root, pathOf(entry))))
		.filter(file => !file.startsWith('..'));
	const found = criteria(c.plan).flatMap(x => {
		const test = x.manual ? null : testOf(repoPath, files, x.id);
		return test ? [{ id: x.id, text: x.text, ...test }] : [];
	});
	const entries = parseSpec(readSpec(repoPath, unit.name));
	const delta = specDelta(entries, found, e => testExists(repoPath, e));
	const meta = { runId: run.id, date: new Date().toISOString().slice(0, 10) };
	return { unit: unit.name, repoPath, entries, delta, meta };
}

function startSpec(c, run) {
	if (run.result !== 'PASS' || !run.red || !testsFirst(c.plan)) {
		closeSpec(run);
		return closeRun(c, run);
	}
	const { unit, repoPath, entries, delta, meta } = specState(c, run);
	if (!delta.changed.length && !delta.stale.length && !delta.overlap.length) {
		if (delta.new.length) writeSpec(repoPath, unit, applySpec(entries, delta, [], meta).entries);
		return finishSpec(c, run, delta.new.length ? unit : null, repoPath);
	}
	const line = (e, why) => `- ${e.sid} ${e.title} (${e.file} › "${e.test}"): ${why}`;
	return sendAgent(c, run, {
		agent: 'curator',
		name: 'curator-spec',
		stage: 'spec',
		why: 'the spec has entries that the run puts in doubt: the curator proposes ops',
		prompt: r =>
			fill('curator-spec', {
				name: outerName(r, 'curator-spec'),
				unit,
				file: `docs/specs/${unit}.md`,
				fresh:
					delta.new.map(f => `- ${f.id} ${f.text} (${f.file} › "${f.title}")`).join('\n') || 'none',
				candidates: [
					...delta.changed.map(e => line(e, `the criterion ${e.id} has other text`)),
					...delta.stale.map(e => line(e, 'the test is gone')),
					...delta.overlap.map(e => line(e, 'overlaps a new test')),
				].join('\n'),
			}),
	});
}

// The spec file is written (`written` is its unit, or null): the stage is done, and the files it wrote are
// kept in the run.
function finishSpec(c, run, written, repoPath) {
	if (written) {
		const file = relative(c.model.root, join(repoPath, 'docs', 'specs', `${written}.md`));
		run.closed = { ...run.closed, files: [...(run.closed?.files ?? []), file] };
	}
	closeSpec(run);
	writeRun(c.dir, run);
	return closeRun(c, run);
}

// The curator gave its ops. Valid ops: the new entries and the rewords are written, and the drops go to
// the user. Invalid ops: the fallback adds the new entries and marks the doubtful ones.
function afterSpec(c, run) {
	const { unit, repoPath, entries, delta, meta } = specState(c, run);
	const ops = parseSpecOps(run.results['curator-spec'].ops);
	const problems = validateSpecOps(ops, delta, entries);
	if (problems.length) {
		addEvent(run, 'spec', `ops not valid, fallback: ${problems.join('; ')}`);
		writeSpec(repoPath, unit, fallbackSpec(entries, delta, meta));
		return finishSpec(c, run, unit, repoPath);
	}
	const applied = applySpec(entries, delta, ops, meta);
	writeSpec(repoPath, unit, applied.entries);
	if (!applied.pending.length) return finishSpec(c, run, unit, repoPath);
	run.specPending = { unit, repoPath, drops: applied.pending };
	return ask(
		c,
		run,
		'spec',
		[
			'The curator proposes to drop these spec entries. Which do you drop? Answer with the S-IDs, or "none".',
			...applied.pending.map(p => `${p.sid}: ${p.text}`),
		].join('\n'),
		'only the drops that the user approves are applied'
	);
}

function startLearn(c, run) {
	const signals = collectSignals(
		run,
		readMetrics(metricsFile(c.model)),
		c.plan,
		diffstat(c.model, touched(c.model))
	);
	if (!signals.length) {
		closeLearn(run);
		writeRun(c.dir, run);
		return showReport(c, run);
	}
	return sendAgent(c, run, {
		agent: 'curator',
		name: 'curator-learn',
		stage: 'learn',
		why: 'the run has signals: the curator proposes lessons',
		prompt: r =>
			fill('curator-learn', {
				name: outerName(r, 'curator-learn'),
				signals: signals.map(s => `- [${s.kind}] ${s.text}`).join('\n'),
				count: readLessons(c.model.root).length,
				cap: MAX_LESSONS,
				maxOps: MAX_OPS,
				units: Object.keys(c.model.units).join(', '),
			}),
	});
}

// The curator gave its ops: the valid ones go to the user as L1, L2, ... and only the approved ones are
// written. An op that is not valid is dropped, with one event in the run.
function afterLearn(c, run) {
	const ops = parseLessonOps(run.results['curator-learn'].ops);
	const { valid, invalid, refused } = validateLessons(ops, c.model, readLessons(c.model.root));
	if (invalid.length) addEvent(run, 'learn', `dropped: ${invalid.join('; ')}`);
	if (!valid.length && !refused.length) {
		closeLearn(run);
		writeRun(c.dir, run);
		return showReport(c, run);
	}
	run.proposals = valid.map((op, n) => ({ ...op, id: `L${n + 1}` }));
	const lines = run.proposals.map(p =>
		p.kind === 'lesson' ? `${p.id} [${p.unit}] ${p.text}` : `${p.id} ${p.path}: ${p.text}`
	);
	const notes = refused.map(r => `Refused (${r}). Run /workflow-core:learn to merge the lessons.`);
	return ask(
		c,
		run,
		'lessons',
		[
			'The curator proposes these lessons. Which do you keep? Answer with the IDs, or "none".',
			...lines,
			...notes,
		].join('\n'),
		'only the lessons that the user approves are written'
	);
}

function showReport(c, run) {
	const { result } = run;
	const requests = requestsOf(run);
	const todo = requests.length
		? `\n\nUser requests (do each one now, after you show the report):\n${requests.map(r => `- ${r}`).join('\n')}`
		: '';
	return show(
		'report',
		{ RESULT: result },
		'the run is finished',
		`${buildReport(c, run, result)}\n\nShow this report to the user.${todo}`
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
		`Are the dirty files part of the task, and is the branch right?\n${problems.join('\n')}`,
		'preflight found something that only the user can judge'
	);
}

// A bug plan with only manual criteria: `red` asks the user once, before the implementer. Then the
// first item that is not done starts, or the whole plan when it has no items. A run with all items done
// goes to the last check.
async function startFirst(c, run) {
	const automatic = criteria(c.plan).some(x => !x.manual);
	if (!automatic && !run.redAsked && needsTestsFirst(c.config, run.mode, run.kind)) {
		run.redAsked = true;
		writeRun(c.dir, run);
		const red = await runRed(c.model, c.dir, c.plan);
		if (red.next === 'ask') {
			return ask(
				c,
				readRun(c.dir),
				'red',
				redQuestion(red),
				'the red check needs a decision of the user'
			);
		}
	}
	if (!inItems(run)) return startImplementer(c, null);
	const open = run.items.find(i => i.state !== 'done');
	if (open) return startImplementer(c, open.id);
	startItem(c.dir, c.model, 'final');
	return runTester(c, readRun(c.dir));
}

// The planner reads the reason of the implementer and the item file, and writes a new item file in an
// `ITEM:` block. `item --set` ends the stage.
function startReplan(c, run) {
	const item = itemRecord(run);
	run.replan.started = true;
	return sendAgent(c, run, {
		agent: 'planner',
		name: 'planner',
		stage: 'replan',
		why: `the implementer of ${item.id} says that the plan must change: the planner writes a new item`,
		prompt: r =>
			fill('planner-item', {
				name: outerName(r, 'planner'),
				wc: WC,
				item: item.id,
				reason: r.replan.reason,
				words: r.replan.words,
				itemFile: itemFile(c.dir, item),
				index: renderIndex(r),
				summaries: summaries(r),
			}),
	});
}

const API_TRIES = 3;

// The agent of the stage starts again: the planner at the replan, else the awaited agent.
const restart = (c, run) => (run.stage === 'replan' ? startReplan(c, run) : startFresh(c, run));

// An awaited agent died on an API error: it starts again after a wait of 30 s, 60 s or 120 s, up to
// API_TRIES times. A usage limit, or the last try, asks the user.
function retryApi(c, run) {
	const { name, error } = run.apiError;
	const tries = run.apiTries?.name === name ? run.apiTries.n : 0;
	delete run.apiError;
	const limit = error === 'usage_limit_reached';
	if (limit || tries >= API_TRIES) {
		return ask(
			c,
			run,
			'api',
			`${outerName(run, name)} stopped on an API error${limit ? ': the usage limit is reached' : ` (${error}) ${API_TRIES} times`}`,
			'the agent cannot go on: the user decides'
		);
	}
	const wait = Number(process.env.WC_RETRY_WAIT_MS ?? 30000) * 2 ** tries;
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
	run.apiTries = { name, n: tries + 1 };
	addEvent(run, 'retry', `retry ${tries + 1} of ${API_TRIES}`);
	return restart(c, run);
}

const STAGES = { tests: afterTests, task: afterImplementer, fix: afterFix, review: afterReview };

function proceed(c, run, fresh) {
	if (run.awaiting?.length) {
		if (run.apiError && run.awaiting.includes(run.apiError.name)) return retryApi(c, run);
		if (fresh) return startFresh(c, run);
		return show(
			'wait',
			{ WAITING: run.awaiting.map(name => outerName(run, name)).join(', ') },
			'the agents have not given their results: the hooks record each report',
			`Do nothing. Run \`next\` again when each agent has given its result. The hooks record each report. If an agent finished and the hooks did not record its report, run \`node "${WC}" --root "${c.model.root}" result <name> -\` yourself, with the final report of that agent on stdin, word for word. On exit 1, send the output to that agent with SendMessage.`
		);
	}
	if (run.phase === 'report') return toReport(c, run, run.result);
	if (run.phase === 'preflight') {
		if (!run.cleared) {
			run.cleared = true;
			writeRun(c.dir, run);
			return show(
				'clear',
				{},
				'the plan is approved: a clean session saves context',
				`First save each request of the user that the plan does not cover (for example "write manual test cases after"): run \`node "${WC}" state request -\` once for each, with the request on stdin. /clear loses what is not saved. Then tell the user to run /clear, then type "continue". The run goes on from disk.`
			);
		}
		return runPreflight(c);
	}
	if (!run.stage) return startFirst(c, run);
	if (run.stage === 'replan') {
		if (run.apiError) return retryApi(c, run);
		if (!run.replan.started || fresh) return startReplan(c, run);
		return show(
			'wait',
			{ WAITING: 'planner' },
			'the planner has not set the new item file',
			`Do nothing. The planner ends with \`node "${WC}" --root "${c.model.root}" item ${run.item} --set -\`. If the planner finished and did not run it, run that command yourself, with the new item file on stdin. Then run \`next\` again. If the planner is lost, run \`node "${WC}" next --fresh\`.`
		);
	}
	const name = implementerName(run.item);
	const expected = { tests: [name], task: [name], fix: [name], review: run.reviewers }[run.stage];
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
	if (run.engine !== 4) {
		console.error(
			`This is an old run (engine ${run.engine ?? 1}). Run \`node "${WC}" state clear\`, then start the run again.`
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
	const { kind, resume, question } = run.ask;
	delete run.ask;
	if (USER_ASKS.includes(kind) && words.trim()) addSignal(run, 'user', words.trim());
	if (choice === 'stop') {
		const done = (run.items ?? []).filter(i => i.state === 'done').length;
		const stopped = `STOPPED (${done} of ${run.items?.length} items done)`;
		return toReport(c, run, kind === 'item' ? stopped : 'FAIL');
	}
	if (choice === 'accept') {
		if (kind !== 'red' || !run.red?.changed?.length) return toReport(c, run, 'ACCEPTED');
		writeRun(dir, run);
		await runRed(model, dir, c.plan, { accept: true });
		return proceed(c, readRun(c.dir));
	}
	if (choice === 'fix') {
		const item = itemRecord(run);
		item.state = 'current';
		run.extraRounds = (run.extraRounds ?? 0) + 1;
		run.phase = 'review';
		writeRun(dir, run);
		const text = `${findingLines(lastFindings(run))}\n\nUser decision: ${words}`;
		return round(c, run, text, 'the user chose to fix the findings of the item', 'fix');
	}
	if (kind === 'spec') {
		const { unit, repoPath, drops } = run.specPending;
		const ids = (words.match(/\bS\d+\b/g) ?? []).filter(id => drops.some(d => d.sid === id));
		const entries = parseSpec(readSpec(repoPath, unit));
		writeSpec(
			repoPath,
			unit,
			entries.filter(e => !ids.includes(e.sid))
		);
		return finishSpec(c, run, unit, repoPath);
	}
	if (kind === 'lessons') {
		const ids = words.match(/\bL\d+\b/g) ?? [];
		const approved = run.proposals.filter(p => ids.includes(p.id));
		writeLessons(c.model.root, approved, run.id);
		run.closed = {
			...run.closed,
			files: [
				...(run.closed?.files ?? []),
				...approved.map(p => (p.kind === 'lesson' ? LESSONS_FILE : p.path)),
			],
			lessons: approved.map(p =>
				p.kind === 'lesson' ? `[${p.unit}] ${p.text}` : `${p.path}: ${p.text}`
			),
		};
		closeLearn(run);
		return toReport(c, run, run.result);
	}
	if (resume) {
		run.extraRounds = (run.extraRounds ?? 0) + 1;
		writeRun(dir, run);
		return round(c, run, `${resume.text}\n\nUser decision: ${words}`, resume.why, resume.stage);
	}
	if (kind === 'plan' && choice === 'continue' && inItems(run)) {
		run.replan = { reason: question.split('\n').slice(1).join('\n'), words };
		return startReplan(c, run);
	}
	if (['plan', 'test', 'finding', 'cause'].includes(kind)) {
		const name = implementerName(run.item);
		return sendMessage(c, run, {
			name,
			stage: run.stage,
			why:
				choice === 'keep'
					? 'the user keeps the plan: the implementer goes on with the item as it is'
					: 'the user decided on the question of the implementer',
			text: `User decision: ${choice === 'keep' ? 'keep the plan as it is. ' : ''}${words}`,
		});
	}
	if (kind === 'api') {
		delete run.apiTries;
		return restart(c, run);
	}
	if (kind === 'check') delete run.checkStartedAt;
	writeRun(dir, run);
	return proceed(c, run);
}
