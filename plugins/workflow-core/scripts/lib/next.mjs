import { existsSync } from 'node:fs';
import { runChecks } from './check.mjs';
import { renderIndex } from './items.mjs';
import { sandboxError } from './failures.mjs';
import { addSignal } from './lessons.mjs';
import {
	addLine,
	ask,
	brief,
	CHOICES,
	currentItem,
	FIX,
	implementerName,
	inItems,
	itemRecord,
	lessonLines,
	promptBase,
	repoLines,
	resetShown,
	roundLimit,
	sendAgent,
	sendMessage,
	show,
	showAsk,
	summaries,
	VALID,
	WC,
} from './next-actions.mjs';
import { answerLessons, answerSpec, startLearn, startSpec, toReport } from './next-close.mjs';
import {
	findingLines,
	openFindings,
	sentToFix,
	startLostReviewers,
	startReview,
} from './next-review.mjs';
import {
	alsoCheck,
	criteria,
	fileExists,
	needsTestsFirst,
	pathExists,
	rootCause,
	stepIds,
	testsFirst,
} from './plan.mjs';
import { branchTicket, preflight } from './preflight.mjs';
import { fill } from './prompts.mjs';
import { agree, holdsNow, redHolds, refuse, renderRed, runRed } from './red.mjs';
import { reportFile } from './report.mjs';
import {
	addEvent,
	addNoChange,
	addNote,
	advancePhase,
	itemFile,
	nextRound,
	outerName,
	planPath,
	progress,
	projectState,
	readPlan,
	readRun,
	recordReview,
	snapshotRepos,
	startItem,
	writeRun,
} from './runstate.mjs';
import { dropChanged, missingStepFiles } from './step-files.mjs';
import { failureLines, testerResult } from './summary.mjs';
import { touchedKey } from './touched.mjs';

const SENT_TAGS = ['caused', 'unsure'];

// The tags of failures that make the checks run again after the next change.
const OPEN_TAGS = [...SENT_TAGS, 'environment'];

// The questions whose answers the later review passes get.
const DECIDED_ASKS = ['item', 'finding', 'review', 'round'];

// The questions whose answers are signals: the user corrects the work of the agents.
const USER_ASKS = ['plan', 'test', 'finding', 'cause', 'review', 'round'];

const context = (model, config, dir) => ({
	model,
	config,
	dir,
	plan: readPlan(dir),
});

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

// Each tested criterion of the item (of the plan, for a run without items) is `(holds)`: it is true
// before the change, so the tests do not fail.
function criteriaHold(c, run) {
	const item = currentItem(c, run);
	const listed = (item?.checks?.length ? item.checks : testsFirst(c.plan)?.criteria) ?? [];
	const tested = listed.filter(
		x => (x.expect || x.holds) && (!item || item.criteria.includes(x.id))
	);
	return tested.length > 0 && tested.every(x => holdsNow(x, run));
}

// What `continue` does at an `environment` question.
const SANDBOX_RULE =
	'"continue" runs the checks again. It turns the sandbox off only when the reason names the sandbox, or when the same failure comes back.';

// The checks run outside the sandbox: the config says so, or the user chose it at an environment ask.
const sandboxOff = (config, run) => config.checks?.sandbox === false || run.sandboxOff === true;

const SANDBOX_LINE =
	'SANDBOX: run every `next` and `next decide` outside the sandbox, and tell the user one time.';
const SANDBOX_OFFER =
	'Then offer to add `"checks": { "sandbox": false }` to `.claude/workflow.config.json`, so that no run asks again. Add it only after the user agrees.';

// With the sandbox off for the run, the first output has the SANDBOX line (and the offer to save it, for a
// run with no `checks.sandbox` key).
function sandboxNote(config, run, dir) {
	if (!sandboxOff(config, run) || run.sandboxNoted) return;
	run.sandboxNoted = true;
	writeRun(dir, run);
	addLine(config.checks?.sandbox === undefined ? `${SANDBOX_LINE} ${SANDBOX_OFFER}` : SANDBOX_LINE);
}

// One line for each unit whose tests cannot load in the sandbox. The implementer runs in the sandbox:
// `next` runs `red` outside it when `red` cannot load there.
const sandboxNotes = (config, run) =>
	Object.entries(run.environment ?? {})
		.map(([unit, reason]) =>
			sandboxOff(config, run)
				? `\n\nThe tests of \`${unit}\` cannot load in the sandbox (${reason}). Run \`red\` in the sandbox. If \`red\` cannot load, say so in your report: \`next\` runs \`red\` outside the sandbox.`
				: `\n\nThe tests of \`${unit}\` cannot load in the sandbox (${reason}). Run \`red\` and the tests of \`${unit}\` with the sandbox off.`
		)
		.join('');

function implementerPrompt(c, run) {
	const item = currentItem(c, run);
	const what = item ? `item ${item.id} of the plan` : 'the plan';
	const job =
		run.stage === 'tests'
			? `Write the tests and the stubs of ${what}: tests and stubs only, no other code. A stub has its signature and no logic. Run \`node "${WC}" red\`, and fix the tests until it prints \`RED: red\`. Then report: \`next\` sends you a message to write the code.`
			: `${redKept(run) ? `The tests of ${what} are written, and \`red\` showed that ${criteriaHold(c, run) ? 'the criteria hold before the change' : 'they fail as they must'}. Do not change the tests. ` : ''}Implement ${what}.${item ? ' Your report has the section **Item summary**.' : ''}`;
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
		lessons: lessonLines(c, item, 'implementer'),
	})}${sandboxNotes(c.config, run)}`;
}

const fixPrompt = (c, run, findings) =>
	`${fill('implementer-fix', { ...promptBase(c, run), name: outerName(run, FIX), findings })}${sandboxNotes(c.config, run)}`;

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

const redProblemLine = red => {
	if (red.unchecked) return `The script could not check the changed tests: ${red.reason}.`;
	const reason = red.status === 'test-changed' ? `: ${red.reason}` : '';
	return `The new tests do not fail as the plan expects${reason}.`;
};

const redQuestion = red => {
	if (red.status === 'environment') {
		return `The test run failed in the environment, so the new tests did not run. Fix the environment and continue, or stop? ${SANDBOX_RULE}\n${renderRed(red)}`;
	}
	const line = red.judged
		? `The implementer changed an expectation or an older test: ${red.reason}. Accept the change, send it back, or stop?`
		: `${redProblemLine(red)} Fix them, accept them, or stop?`;
	return `${line}\n${renderRed(red)}`;
};

// Runs `red` in a tests-first run. Returns the action of an ask or a fix round, or null when the tests
// are as they must be. In the stage `tests`, a red with only `free` problems goes back to the same
// implementer with no round, two times for each item. A red with only failing (holds) tests goes back one
// time, then asks the user.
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
		const kind = red.status === 'environment' ? 'environment' : 'red';
		return ask(
			c,
			current,
			kind,
			redQuestion(red),
			'the red check needs a decision of the user',
			red.judged && { text: renderRed(red), why, stage },
			red.status === 'environment' ? `${red.unit}: ${red.reason}` : undefined
		);
	}
	if (red.next !== 'fix') return null;
	const failed = red.criteria.filter(x => !x.ok && !x.free);
	if (stage === 'tests' && !failed.length && (current.freeTries ?? 0) < 2) {
		current.freeTries = (current.freeTries ?? 0) + 1;
		return sendMessage(c, current, {
			name: implementerName(current.item),
			stage,
			why: 'no test ran or a test does not load: the implementer fixes the tests, with no round',
			text: renderRed(red),
		});
	}
	if (stage === 'tests' && failed.length && failed.every(x => x.holds)) {
		if (!current.holdsTried) {
			current.holdsTried = true;
			return sendMessage(c, current, {
				name: implementerName(current.item),
				stage,
				why: 'a (holds) test fails: the implementer checks its setup, with no round',
				text: `${renderRed(red)}\n\nA (holds) test fails. If its setup is wrong, fix the test. If the setup is right, do not change the test: report it.`,
			});
		}
		const ids = failed.map(x => x.id);
		return ask(
			c,
			current,
			'holds',
			`These (holds) tests fail before the code: ${ids.join(', ')}. Is the (holds) mark wrong or right, or stop?\n${renderRed(red)}`,
			'the plan says that the behavior exists, and its test fails: the user decides',
			{ ids }
		);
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
	const current = readRun(c.dir);
	const holds = criteriaHold(c, current);
	return sendMessage(c, current, {
		name,
		stage: 'task',
		why: holds
			? 'the criteria hold before the change: the implementer writes the code'
			: 'the tests fail as they must: the implementer writes the code',
		text: holds
			? 'The tests are written, and the criteria hold before the change. Now write the code that the plan needs, then report again.'
			: 'The tests fail as they must. Now write the code that makes them pass, then report again.',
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
			`Some checks did not run: the environment stopped them. Fix the environment and continue, accept, or stop?\n${failureLines({ failures: environment.map(f => f.item) }).join('\n')}\nTo fix: allow the file in the sandbox (/sandbox), run \`next\` outside the sandbox, or install the dependencies again. ${SANDBOX_RULE}`,
			'no code round can fix the environment: the user decides',
			undefined,
			environment
				.map(({ item }) => [item.unit, item.check, item.spec, item.reason].join(' — '))
				.sort()
				.join('\n')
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
	dropChanged(c.model, run);
	writeRun(c.dir, run);
	if (run.item === 'final' && inItems(run)) return toReport(c, run, 'PASS');
	const item = run.item === 'final' ? null : currentItem(c, run);
	const record = itemRecord(run);
	let missing = item ? missingStepFiles(c.model, item, record.start) : [];
	let unmade = [];
	if (record?.noChange) {
		// An entry stays while its file is not in the diff. An entry of the implementer needs the file, also
		// for a bare name.
		unmade = record.noChange.filter(e => !e.kept && !fileExists(c.model, e.path)).map(e => e.path);
		record.noChange = record.noChange.filter(
			e => missing.includes(e.path) && !unmade.includes(e.path)
		);
		missing = missing.filter(path => !record.noChange.some(e => e.path === path));
		writeRun(c.dir, run);
	}
	const gone = missing.filter(path => unmade.includes(path) || !pathExists(c.model, path));
	if (gone.length) {
		run.goneFiles = gone;
		return ask(
			c,
			run,
			'plan',
			`A file of the steps does not exist, and it is not in the diff: ${gone.join(', ')}\nThe plan names a file that is not in the project. Change the plan, keep it as it is, or stop?`,
			'a step file does not exist: the plan or the code is wrong, and the user decides'
		);
	}
	if (missing.length) {
		return round(
			c,
			run,
			`Steps not done: these files of the item are not in its diff: ${missing.join(', ')}\nFor a file that needs no change, add the line \`No change: <path> — <reason>\` to your report.`,
			'the diff of the item misses a file of its steps',
			stage
		);
	}
	if (!inItems(run) && run.item !== 'final') startItem(c.dir, c.model, 'final');
	return finalCheck(c, readRun(c.dir));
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
	const found = openFindings(run);
	// The fix of the findings is offered one time for each item.
	if (!found.length || item.offered) {
		const state = found.length ? `has ${found.length} open finding(s) for the report` : 'clean';
		addEvent(run, 'item', `${item.id} ${state}: go on`);
		writeRun(c.dir, run);
		return proceed(c, readRun(c.dir));
	}
	item.offered = true;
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

function afterReview(c, run) {
	const found = run.reviewers.flatMap(name =>
		run.results[name].findings.map(f => ({ ...f, reviewer: name, id: `${name} ${f.id}` }))
	);
	// A duplicate that the user skipped does not block again. Its key has no line number: a line can move.
	const skipped = (run.findings ?? []).filter(f => f.skipped).map(f => f.key);
	found.push(
		...(run.facts?.duplicates ?? [])
			.map((d, n) => ({
				reviewer: 'script',
				id: `script D${n + 1}`,
				severity: 'blocking',
				category: 'reuse',
				path: d.path,
				summary: `${d.name} (line ${d.line}) has the same body as ${d.other}; use that code`,
				key: `${d.path} ${d.name} ${d.other.replace(/:\d+$/, '')}`,
			}))
			.filter(d => !skipped.includes(d.key))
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
	current.reference = snapshotRepos(c.model, current, 'preflight');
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
	// `red` compares with the work tree before the replan: the done steps of the item are in it.
	if (!run.replan.started) item.replanStart = snapshotRepos(c.model, run, 'replan');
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
	// A run with no items is at the last check with the stage `task`: its question came from that check.
	if (run.stage === 'task' && run.item === 'final') return finalCheck(c, run);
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
	resetShown();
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
	sandboxNote(config, run, dir);
	if (run.ask) return showAsk(run);
	return proceed(context(model, config, dir), run, fresh);
}

// What the user decided on: the lines of the findings, and for a `finding` question also the reason.
// "continue" at a `finding` question skips the named findings: they are no longer at the fix.
function decideFindings(run, kind, choice, question, resume) {
	if (kind === 'item') return findingLines(openFindings(run));
	if (kind !== 'finding') return resume.text;
	const reason = question.split('\n').slice(1).join('\n');
	// The IDs start again in each pass, so a pass number after the ID must match.
	const named = sentToFix(run).filter(f =>
		new RegExp(`(?<![\\w-])${f.id}\\b(?! \\(pass (?!${f.pass}\\)))`).test(reason)
	);
	if (choice === 'continue') {
		for (const finding of named) {
			finding.skipped = true;
			delete finding.sent;
		}
	}
	return `${reason}\n${findingLines(named)}`;
}

// The user answers the open question. Every choice leaves a note with the words of the user.
export async function decide(model, config, choice, words) {
	resetShown();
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
	const gone = run.goneFiles;
	delete run.goneFiles;
	if (DECIDED_ASKS.includes(kind)) {
		const text = decideFindings(run, kind, choice, question, resume);
		const entry = { item: run.item ?? null, kind, choice, text, words };
		run.decisions = [...(run.decisions ?? []), entry];
	}
	if (kind === 'preflight') run.dirtyWords = words;
	if (kind === 'environment' && choice === 'continue' && config.checks?.sandbox === undefined) {
		// A broken install gives the same reason as a sandbox rule: the first time, only the checks run again.
		const keys = run.events.filter(e => e.type === 'ask').map(e => e.key);
		if (sandboxError(question) || keys.slice(0, -1).includes(keys.at(-1))) run.sandboxOff = true;
	}
	sandboxNote(config, run, dir);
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
		const found = openFindings(run);
		for (const finding of found) finding.sent = true;
		writeRun(dir, run);
		const text = `${findingLines(found)}\n\nUser decision: ${words}`;
		return round(c, run, text, 'the user chose to fix the findings of the item', 'fix');
	}
	if (gone && choice === 'keep') {
		const reason = words.trim() || 'none';
		addNoChange(
			itemRecord(run),
			gone.map(path => ({ path, reason, kept: true }))
		);
		writeRun(dir, run);
		return proceed(c, run);
	}
	if (kind === 'spec') return answerSpec(c, run, words);
	if (kind === 'lessons') return answerLessons(c, run, words);
	if (kind === 'holds') {
		if (choice === 'continue') {
			run.notHolds = [...(run.notHolds ?? []), ...resume.ids];
			writeRun(dir, run);
			return proceed(c, run);
		}
		return sendMessage(c, run, {
			name: implementerName(run.item),
			stage: run.stage,
			why: 'the user keeps the (holds) mark: the implementer fixes the test or the code of its setup',
			text: `User decision: the (holds) mark is right. ${words}`,
		});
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
	if (kind === 'test' && run.red) {
		const reason = question.split('\n').slice(1).join('\n');
		if (choice === 'continue') agree(model, run.red, { reason, words });
		else refuse(model, run.red);
	}
	if (['plan', 'test', 'finding', 'cause'].includes(kind)) {
		const name = implementerName(run.item);
		return sendMessage(c, run, {
			name,
			stage: run.stage,
			why:
				choice === 'keep'
					? `the user keeps the ${kind}: the implementer goes on with the item as it is`
					: 'the user decided on the question of the implementer',
			text: `User decision: ${choice === 'keep' ? `keep the ${kind} as it is. ` : ''}${words}`,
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
