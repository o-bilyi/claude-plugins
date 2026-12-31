import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { batchCommand, batchRunner, readBatch } from './batch.mjs';
import { isTestFile } from './coverage.mjs';
import { sandboxError } from './failures.mjs';
import { git } from './git.mjs';
import { addSignal } from './lessons.mjs';
import { LOAD_ERRORS } from './load-errors.mjs';
import { criteria as planCriteria, testsFirst } from './plan.mjs';
import { diffSince, saveBuilds, snapshotTree, withCopy } from './replay.mjs';
import { excerpt, runCommand } from './run.mjs';
import { addEvent, buildsDir, ITEMS_DIR, readRun, snapshotRef, writeRun } from './runstate.mjs';
import { shellQuote } from './shell.mjs';
import { judgeTests } from './test-change.mjs';
import { touched, touchedKey } from './touched.mjs';

// The number of tests that ran, from the summary of vitest, jest or `node --test`; null for other output.
// Skipped and todo tests did not run: a name filter that matches nothing skips every test and exits 0.
// `node --test` counts a test file as a test when no test of the file ran or the file failed to load.
export function testCount(output) {
	const line =
		output.match(/^\s*Tests\s+.*\((\d+)\)\s*$/m) ??
		output.match(/^Tests:\s.*?(\d+) total/m) ??
		output.match(/^(?:#|ℹ) tests (\d+)/m);
	if (!line) return null;
	const notRun = [
		...line[0].matchAll(/(\d+) (?:skipped|todo)\b/g),
		...output.matchAll(/^(?:#|ℹ) (?:skipped|todo) (\d+)/gm),
	];
	const files = output.match(/^[✔✖﹣]\s+\S+\.[cm]?[jt]sx?\s+\(/gm)?.length ?? 0;
	return notRun.reduce((count, m) => count - Number(m[1]), Number(line[1]) - files);
}

// The result title lines of node --test, vitest and jest: they hold the test name.
const TITLE = /^\s*(?:[✔✖✓×✕●]|(?:not )?ok \d+ -|# Subtest:|FAIL\b.*>)/;

// The output of a failing run without the test name lines, the stack frames and the code frames: the
// Expect text must be in the failure itself. The name lines are those of the criterion `id`, else all
// the result title lines.
function failureText(output, id) {
	const name = id ? new RegExp(`\\b${id}\\b`) : TITLE;
	return output
		.split('\n')
		.filter(
			line => !name.test(line) && !/^\s*at\s/.test(line) && !/^\s*(>\s*)?(\d+\s*)?\|/.test(line)
		)
		.join('\n');
}

export const pathOf = entry => entry.slice(entry.indexOf(' ') + 1);

// The repo-relative paths of the test entries that are in the repo.
const repoFiles = (model, repo, entries) =>
	[...new Set(entries.map(e => relative(repo.path, join(model.root, pathOf(e)))))].filter(
		f => !f.startsWith('..')
	);

// Whether a criterion is true before the code: its (holds) mark, unless the user said that the mark is
// wrong, or an earlier step of the run (`earlier`: the IDs that the red call recorded).
export const holdsNow = (criterion, run, earlier = run.red?.holds) =>
	(criterion.holds && !run.notHolds?.includes(criterion.id)) ||
	Boolean(earlier?.includes(criterion.id));

// The touched test files as `<sha> <path>` entries, and the paths of the other touched files.
function snapshot(model) {
	const tests = [];
	const other = [];
	for (const repo of Object.values(touched(model).repos)) {
		for (const entry of repo.projectEntries) {
			if (isTestFile(pathOf(entry))) tests.push(entry);
			else other.push(pathOf(entry));
		}
	}
	return { tests, other };
}

// The recorded test files that are not in `now` with the same hash.
function changedFiles(recorded, now) {
	return recorded.filter(entry => !now.includes(entry)).map(pathOf);
}

// The entries that are only in one of the lists: the test files that changed, came or went between them.
const editedEntries = (recorded, now) => [
	...recorded.filter(entry => !now.includes(entry)),
	...now.filter(entry => !recorded.includes(entry)),
];

// The entry of a test file in `now`. A file with no entry gets one that says so.
const entryOf = (path, now) => now.find(entry => pathOf(entry) === path) ?? `none ${path}`;

// Ends the wait for the change that the user agreed to: the test files that changed since the answer go to
// `pending` with their hashes now. With no such file, the `waiting` answers were not used, and they go away.
function settleAgreement(state, now) {
	const { files, answers, waiting, pending } = state.agreement ?? {};
	if (!files) return;
	const edited = [...new Set(editedEntries(files, now).map(pathOf))];
	const kept = pending.filter(entry => !edited.includes(pathOf(entry)));
	state.agreement = {
		answers: edited.length ? [...answers, ...waiting] : answers,
		pending: [...kept, ...edited.map(path => entryOf(path, now))],
	};
	if (!state.agreement.answers.length) delete state.agreement;
}

// Records that the user agreed to a wrong test. The earlier agreements stay, also when no test file
// changed since them: they wait with the new one.
export function agree(model, state, answer) {
	const { tests } = snapshot(model);
	const { files, waiting } = state.agreement ?? {};
	const unused = files && !editedEntries(files, tests).length ? waiting : [];
	settleAgreement(state, tests);
	const { answers = [], pending = [] } = state.agreement ?? {};
	state.agreement = { answers, waiting: [...unused, answer], pending, files: tests };
	// The next check must run, also when no file changes: it settles the agreement.
	delete state.greenKey;
}

// Records that the user did not agree to a wrong test. The changes of an earlier agreement stay agreed,
// and a later change is judged. An earlier agreement with no change yet waits on.
export function refuse(model, state) {
	const { tests } = snapshot(model);
	const { files } = state.agreement ?? {};
	if (files && editedEntries(files, tests).length) settleAgreement(state, tests);
}

// Runs a test command in a unit. `expectMet` compares without case: the Expect text of a plan names
// the assertion, not the exact case of the runner. For a known runner it looks only in the failure text.
async function runTest(command, unit, expect, id) {
	const result = await runCommand(command, unit.path);
	const count = testCount(result.output);
	const searched = count === null ? result.output : failureText(result.output, id);
	return {
		passed: result.code === 0,
		loadError: LOAD_ERRORS.some(re => re.test(result.output)),
		expectMet: !expect || searched.toLowerCase().includes(expect.toLowerCase()),
		count,
		output: excerpt(result.output, 'tail'),
		failure: result.output,
	};
}

export function unitOf(model, name) {
	const names = Object.keys(model.units);
	const unit = model.units[name ?? (names.length === 1 ? names[0] : '')];
	if (!unit) throw new Error('the Tests first part needs a `Unit:` line with a unit');
	return unit;
}

// A call that needs the user: the run keeps the reason in its ledger.
function asker(dir, run) {
	return (status, reason, extra = {}) => {
		run.asked = true;
		addEvent(run, 'red', `${status}: ${reason}`);
		writeRun(dir, run);
		return { status, next: 'ask', reason, ok: true, ...extra };
	};
}

const EARLIER = 'holds: an earlier step of this run made it true';
const NO_TEST = 'no test ran: the filter of the command matches no test';
const noTest = result => (result.count === 0 ? NO_TEST : null);

const warnings = (...texts) => texts.filter(Boolean).join('; ') || undefined;

const countWarning = results =>
	results.some(r => r.count === null)
		? 'the test runner is not known: the script cannot count the tests'
		: undefined;

async function runAll(items, unit) {
	const results = [];
	for (const item of items) results.push(await runTest(item.command, unit, item.expect, item.id));
	return results;
}

// Whether the Expect text is in the failure text; a test with no Expect text always meets it.
const meets = (expect, text) => !expect || text.toLowerCase().includes(expect.toLowerCase());

// The results, or `{ environment, output }` when the sandbox stopped a failed test: such a test did not
// run. `shared` is the output of a batched run.
function sandboxStop(results, shared = '') {
	for (const result of results.filter(r => !r.passed)) {
		const environment = sandboxError(`${result.failure}\n${shared}`);
		if (environment) return { environment, output: result.output };
	}
	return results;
}

// Runs the items in a unit. `batch` (`{ runner, template, files, outFile }`) is one jest or vitest run
// for all items, read from its JSON file; without it each item has its own command. Returns the results,
// or `{ environment, output }` when the batched run cannot be judged.
async function runItems(items, unit, batch) {
	if (!batch) return sandboxStop(await runAll(items, unit));
	const { runner, template, files, outFile } = batch;
	mkdirSync(dirname(outFile), { recursive: true });
	rmSync(outFile, { force: true });
	const ids = items.map(item => item.id);
	const run = await runCommand(batchCommand(template, runner, files, outFile), unit.path);
	const read = readBatch(existsSync(outFile) ? readFileSync(outFile, 'utf8') : '', ids, files);
	if (read.environment) {
		return {
			environment: `the test run failed in the environment: ${read.environment}`,
			output: excerpt(run.output, 'tail'),
		};
	}
	const results = read.map((result, n) => ({
		...result,
		expectMet: meets(items[n].expect, result.failure),
	}));
	return sandboxStop(results, run.output);
}

// The touched test files that exist in the unit dir, relative to it.
function specFiles(model, unit, tests) {
	return tests
		.map(entry => join(model.root, pathOf(entry)))
		.filter(file => existsSync(file))
		.map(file => relative(unit.path, file))
		.filter(file => !file.startsWith('..'));
}

// A `node --test` or pytest command with no test file gets the spec files.
function withSpecs(command, files) {
	const runs = /\bnode\b.*\s--test\b|\bpytest\b/.test(command);
	if (!runs || !files.length || command.split(/\s+/).some(isTestFile)) return command;
	return `${command} ${files.map(shellQuote).join(' ')}`;
}

const noTestProblem = (item, result) => noTest(result) && `${item.id}: ${NO_TEST}`;

// What is wrong with a test run in the copy of the red state, or null.
function copyProblem(item, result) {
	const none = noTestProblem(item, result);
	if (none) return none;
	if (item.holds)
		return result.passed ? null : `${item.id} is a (holds) test and fails on the red code`;
	if (result.passed) return `${item.id} passes without the code`;
	return result.expectMet || result.count !== null
		? null
		: `${item.id} fails on the red code without the Expect text`;
}

// Runs the items in a copy of `commit` with its saved builds and the current test files. `{ results }`
// or `{ error }`.
async function runCopy(model, unit, commit, builds, files, items, batch) {
	const repo = model.repos[unit.repo];
	try {
		const results = await withCopy(
			repo.path,
			commit,
			files,
			dir => runItems(items, { ...unit, path: join(dir, relative(repo.path, unit.path)) }, batch),
			builds
		);
		return { results };
	} catch (error) {
		return { error: error.message };
	}
}

// The IDs of the tests that pass before the code because an earlier step of this run made them true. Each
// passes on the start of the item (on the snapshot before the replan, for a replanned item) and fails on
// the start of the run. Both copies have the current test files.
async function earlierWork(model, dir, unit, run, tests, items, batch) {
	const record = run.items?.find(i => i.id === run.item);
	const commits = [(record?.replanStart ?? record?.start)?.[unit.repo], run.reference?.[unit.repo]];
	if (!items.length || !commits.every(Boolean)) return [];
	const files = repoFiles(model, model.repos[unit.repo], tests);
	const copies = [];
	const names = [record.replanStart ? 'replan' : `${ITEMS_DIR}/${record.id}`, 'preflight'];
	for (const [n, commit] of commits.entries()) {
		const builds = buildsDir(dir, names[n], unit.repo);
		copies.push(await runCopy(model, unit, commit, builds, files, items, batch));
	}
	if (copies.some(copy => !copy.results || copy.results.environment)) return [];
	return items
		.filter((_, n) => {
			const [before, start] = copies.map(copy => copy.results[n]);
			return before.passed && !noTest(before) && !start.passed;
		})
		.map(item => item.id);
}

// The texts of the files (repo-relative) at `commit`, or in the work tree without one. A file that is
// not there is not in the list.
function textsOf(repo, files, commit) {
	return files.flatMap(file => {
		const path = join(repo, file);
		const text = commit
			? git(repo, ['show', `${commit}:${file}`])
			: existsSync(path)
				? readFileSync(path, 'utf8')
				: null;
		return text === null ? [] : [{ file, text }];
	});
}

// The green check of a red state (`state`: the kept hashes and snapshot commit of the red call). The
// tests of `items` run in a copy of the red state first: each must still fail there, with its Expect
// text, and each (holds) test must pass. The copy runs only when a test file differs from the red
// state. Then they run in the real tree. When the copy cannot run, the hashes decide: a changed test
// file asks, else the real tree decides. After `--accept` only the hashes decide. Each test must run
// one or more tests. A unit in `testsPassed` has passed its test check: its real-tree run is skipped and
// each item counts as passed. When the copy accepts the tests, a changed expectation or older test asks
// (`judged`), and other changed test files go to `state.testChanges` for the reviewer. `start` is the
// commit of the start of the run. After the user agreed to a change, the snapshot `state.agreed` is what
// the judgement compares with. A file in `state.agreement.pending` is not judged while it has the hash of
// its entry. A check with no question saves that snapshot at `agreedRef` and empties the list. Returns
// `{ asked }` for a call that needs the user, else `{ results, warning }`.
async function replayCheck(
	model,
	unit,
	{ state, start = 'HEAD', builds, agreedRef },
	items,
	nowTests,
	ask,
	batch,
	testsPassed
) {
	const repo = model.repos[unit.repo];
	const changed = changedFiles(state.files, nowTests);
	// `changed` has the test files that changed or are gone; `added` has the new ones.
	const added = nowTests.some(entry => !state.files.includes(entry));
	const differs = changed.length > 0 || added;
	delete state.testChanges;
	delete state.judged;
	if (!differs) delete state.agreement;
	settleAgreement(state, nowTests);
	const pending = state.agreement?.pending ?? [];
	const agreed = repoFiles(
		model,
		repo,
		pending.filter(entry => entry === entryOf(pathOf(entry), nowTests))
	);
	const files = repoFiles(model, repo, [...state.files, ...nowTests]);
	const stop = (reason, extra) => {
		state.changed = changed.length ? changed : state.files.map(pathOf);
		const diff =
			state.commit && files.length
				? excerpt(diffSince(repo.path, state.commit, files), 'head')
				: '';
		const why = changed.length ? `${reason}; changed test files: ${changed.join(', ')}` : reason;
		return { asked: ask('test-changed', why, { diff, ...extra }) };
	};

	let cannot = null;
	let inCopy = null;
	if (!state.accepted && differs) {
		const copy = state.commit
			? await runCopy(model, unit, state.commit, builds, files, items, batch)
			: { error: 'there is no snapshot of the red state' };
		if (copy.error) cannot = copy.error;
		else if (copy.results.environment) cannot = copy.results.environment;
		else if (copy.results.some(r => !r.passed && r.loadError)) {
			cannot = 'a test fails with a load error in the copy';
		} else inCopy = copy.results;
	}
	if (inCopy) {
		for (const [n, result] of inCopy.entries()) {
			const problem = copyProblem(items[n], result);
			if (problem) return stop(problem);
		}
		const edited = repoFiles(model, repo, editedEntries(state.files, nowTests));
		const judged = edited.filter(file => !agreed.includes(file));
		const verdict = judgeTests({
			start: textsOf(repo.path, judged, start),
			before: textsOf(repo.path, judged, state.agreed ?? state.commit),
			now: textsOf(repo.path, judged),
		});
		if (verdict) {
			state.judged = unit.repo;
			return stop(verdict.reason, { judged: true });
		}
		if (pending.length) {
			state.agreed = snapshotTree(repo.path, agreedRef);
			state.agreement.pending = [];
		}
		if (edited.length) {
			state.testChanges = {
				repo: unit.repo,
				files: edited.map(file => relative(model.root, join(repo.path, file))),
			};
		}
	} else if (changed.length) {
		return cannot
			? stop(`cannot run the copy (${cannot})`, { unchecked: true })
			: stop('the test files changed after you accepted');
	}

	if (testsPassed.includes(unit.name)) {
		return {
			results: items.map(item => ({ item, result: { passed: true } })),
			warning: cannot && `cannot run the copy (${cannot}); the real tree decides`,
		};
	}
	const results = await runItems(items, unit, batch);
	if (results.environment) {
		return {
			asked: ask('environment', results.environment, { output: results.output, unit: unit.name }),
		};
	}
	for (const [n, result] of results.entries()) {
		const none = noTestProblem(items[n], result);
		if (none) return stop(none);
	}
	return {
		results: results.map((result, n) => ({ item: items[n], result })),
		warning: cannot && `cannot run the copy (${cannot}); the real tree decides`,
	};
}

// Warns when no touched test file exists: the later check that the test files did not change has
// nothing to guard.
function guardWarning(tests) {
	return tests.length ? undefined : 'no touched test file to guard; the test-change check is off';
}

// Records that the user agreed to the change of a test. A judged change gets a snapshot, which the next
// judgement compares with. Else the run keeps the hashes of the test files now, and the replay stops: the
// new hashes guard the files from now on.
function acceptChanges(model, dir, run, state) {
	if (!state?.changed?.length)
		throw new Error('red --accept needs a changed test file: none to accept');
	if (state.judged) {
		state.agreed = snapshotTree(model.repos[state.judged].path, snapshotRef(run, 'agreed'));
		if (state.agreement) state.agreement.pending = [];
		delete state.judged;
	} else {
		state.files = snapshot(model).tests;
		state.accepted = true;
	}
	addEvent(run, 'red', `accepted: ${state.changed.join(', ')}`);
	delete state.changed;
	writeRun(dir, run);
	return { status: 'accepted', next: 'continue', ok: true };
}

// What is wrong with a criterion at the red call, or null. An `Expect:` test must fail with its text and
// no load error; a `(holds)` test must pass.
function redProblem(criterion, result) {
	const none = noTest(result);
	if (none) return none;
	if (criterion.holds) return result.passed ? null : 'a (holds) test fails before the code';
	if (result.passed) return 'the test passes before the code: it must fail';
	if (result.loadError)
		return 'the test fails with a load error: it does not reach the code under test: add a stub with the real exports, or import an existing entry point';
	if (!result.expectMet && result.count === null) {
		return `the output does not contain the Expect text: ${criterion.expect}`;
	}
	return null;
}

// The note of a criterion that is red: a runner with a count only warns about a missing Expect text.
const redNote = (item, result) =>
	item.holds
		? 'holds'
		: !item.expect
			? 'fails'
			: result.expectMet
				? 'fails with the Expect text'
				: `fails (warning: the failure does not contain the Expect text: ${item.expect})`;

// Runs the Tests first command once for each criterion of the plan, or of `item` (`{ criteria, unit,
// command }` of an item; its unit and command replace those of the Tests first part). The first call
// (red): each `Expect:` test fails with its text and no load error, each `(holds)` test passes. The
// script keeps the hash of each touched test file, makes a snapshot commit of the work tree and lists
// the other touched files for the reviewer. A later call (green): the replay check, then each test
// passes. In the stage `tests` each call is a red call, and a good one replaces the earlier red state. A
// bad red call keeps nothing, so `red` can run again. A criterion with no test or a load error is
// `free`. A bug plan with no automatic criterion has no test: `red` asks the user.
export async function runRed(
	model,
	dir,
	planText,
	{ accept = false, item = null, testsPassed = [] } = {}
) {
	const run = readRun(dir);
	if (accept) return acceptChanges(model, dir, run, run.red);

	const ask = asker(dir, run);
	if (run.kind === 'bug' && planCriteria(planText).every(c => c.manual)) {
		return ask('manual', 'every criterion is manual: the user checks the bug');
	}
	const first = testsFirst(planText);
	if (!first) throw new Error('red: the plan of the run has no Tests first part');
	const now = snapshot(model);
	const unit = unitOf(model, item?.unit ?? first.unit);
	const command = item?.command ?? first.command;
	const listed = item?.checks.length ? item.checks : first.criteria;
	const runner = batchRunner(command);
	const files = specFiles(model, unit, now.tests);
	const batch =
		runner && files.length
			? { runner, template: command, files, outFile: join(dir, 'red-batch.json') }
			: null;
	const replay = Boolean(run.red) && run.stage !== 'tests';
	const items = listed
		.filter(c => (c.expect || c.holds) && (!item || item.criteria.includes(c.id)))
		.map(c => ({
			id: c.id,
			command: withSpecs(command.replaceAll('{id}', c.id), files),
			expect: c.expect,
			holds: holdsNow(c, run, replay ? run.red.holds : []),
		}));

	if (replay) {
		const check = await replayCheck(
			model,
			unit,
			{
				state: run.red,
				start: run.reference?.[unit.repo] ?? undefined,
				builds: buildsDir(dir, 'red', unit.repo),
				agreedRef: snapshotRef(run, 'agreed'),
			},
			items,
			now.tests,
			ask,
			batch,
			testsPassed
		);
		if (check.asked) return check.asked;
		const criteria = check.results.map(({ item, result }) => ({
			id: item.id,
			ok: result.passed,
			note: result.passed ? 'passes' : 'the test fails',
			output: result.passed ? '' : result.output,
		}));
		const ok = criteria.every(c => c.ok);
		run.red.status = ok ? 'green' : 'still-failing';
		if (ok) run.red.greenKey = touchedKey(model);
		addEvent(run, 'red', run.red.status);
		writeRun(dir, run);
		return {
			status: run.red.status,
			next: ok ? 'continue' : 'fix',
			ok,
			criteria,
			warning: check.warning,
		};
	}

	const results = await runItems(items, unit, batch);
	if (results.environment) {
		return ask('environment', results.environment, { output: results.output, unit: unit.name });
	}
	const early =
		run.stage === 'tests'
			? items.filter((item, n) => !item.holds && results[n].passed && !noTest(results[n]))
			: [];
	const holds = await earlierWork(model, dir, unit, run, now.tests, early, batch);
	const criteria = items.map((item, n) => {
		const earlier = holds.includes(item.id);
		const problem = earlier ? null : redProblem(item, results[n]);
		const note = earlier ? EARLIER : (problem ?? redNote(item, results[n]));
		const free = Boolean(problem) && (problem === NO_TEST || results[n].loadError);
		const output = problem ? results[n].output : '';
		return { id: item.id, ok: !problem, note, output, free, holds: item.holds };
	});
	if (!criteria.every(c => c.ok)) {
		// A free problem is not a mistake that a lesson can prevent.
		const failed = criteria.filter(c => !c.ok && !c.free).map(c => `${c.id}: ${c.note}`);
		if (failed.length) addSignal(run, 'test', `red: ${failed.join('; ')}`);
		writeRun(dir, run);
		return { status: 'not-red', next: 'fix', ok: false, criteria, other: now.other };
	}
	saveBuilds(model.repos[unit.repo].path, buildsDir(dir, 'red', unit.repo));
	run.red = {
		status: 'red',
		at: new Date().toISOString(),
		files: now.tests,
		// The snapshot commit of the unit repo, or null when git cannot make it.
		commit: snapshotTree(model.repos[unit.repo].path, snapshotRef(run, 'red')),
		other: now.other,
		criteria: criteria.map(({ id, note }) => ({ id, note })),
		...(holds.length && { holds }),
	};
	addEvent(run, 'red', 'red');
	writeRun(dir, run);
	return {
		status: 'red',
		next: 'continue',
		ok: true,
		criteria,
		other: now.other,
		warning: warnings(guardWarning(now.tests), countWarning(results)),
	};
}

// Whether the recorded red state holds: `run.red.status` is `red` and the touched test files have the
// hashes of `run.red.files`.
export function redHolds(model, run) {
	if (run.red?.status !== 'red') return false;
	const { tests } = snapshot(model);
	return tests.length === run.red.files.length && !changedFiles(run.red.files, tests).length;
}

export function renderRed(result) {
	const lines = [`RED: ${result.status}`];
	for (const c of result.criteria ?? []) {
		lines.push(`- ${c.id}: ${c.note}`);
		if (c.output) lines.push(...c.output.split('\n').map(l => `    ${l}`));
	}
	if (result.other?.length) {
		lines.push(
			`Touched files that are not tests (the reviewer checks that they are stubs): ${result.other.join(', ')}`
		);
	}
	if (result.output) lines.push(...result.output.split('\n').map(l => `    ${l}`));
	if (result.warning) lines.push(`warning: ${result.warning}`);
	lines.push(`NEXT: ${result.next}${result.reason ? ` (${result.reason})` : ''}`);
	// After an ask, the diff of the test files since the red call.
	if (result.diff) lines.push('Diff of the test files since the red call:', result.diff);
	return lines.join('\n');
}
