import { isTestFile } from './coverage.mjs';
import { reproduction, testsFirst } from './plan.mjs';
import { excerpt, runCommand } from './run.mjs';
import { addEvent, readRun, writeRun } from './runstate.mjs';
import { touched } from './touched.mjs';

// Output of a test run that fails because the test did not load or compile: Node, TypeScript, Python,
// Go, Rust, vitest and jest. Such a failure does not show the missing code, so it is never the right one.
const LOAD_ERRORS = [
	/SyntaxError|ERR_MODULE_NOT_FOUND|Cannot find module|does not provide an export named/,
	/error TS\d+/,
	/ImportError|ModuleNotFoundError|IndentationError/,
	/\[build failed\]|: undefined: \w/,
	/error\[E\d+\]/,
	/Failed to resolve import|Failed to load url/,
];

const pathOf = entry => entry.slice(entry.indexOf(' ') + 1);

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

// Runs a test command in a unit. `expectMet` compares without case: the Expect text of a plan names
// the assertion, not the exact case of the runner.
async function runTest(command, unit, expect) {
	const result = await runCommand(command, unit.path);
	return {
		passed: result.code === 0,
		loadError: LOAD_ERRORS.some(re => re.test(result.output)),
		expectMet: !expect || result.output.toLowerCase().includes(expect.toLowerCase()),
		output: excerpt(result.output, 'tail'),
	};
}

function unitOf(model, name, part) {
	const names = Object.keys(model.units);
	const unit = model.units[name ?? (names.length === 1 ? names[0] : '')];
	if (!unit) throw new Error(`the ${part} part needs a \`Unit:\` line with a unit`);
	return unit;
}

// A call that needs the user: the run keeps the reason in its ledger.
function asker(dir, run, type) {
	return (status, reason, extra = {}) => {
		run.asked = true;
		addEvent(run, type, `${status}: ${reason}`);
		writeRun(dir, run);
		return { status, next: 'ask', reason, ok: true, ...extra };
	};
}

function record(dir, run, type, status) {
	addEvent(run, type, status);
	writeRun(dir, run);
}

// The reason that a failing test run does not show the missing code or the bug, or null.
function wrongFailure(result, expect) {
	if (result.loadError)
		return 'the test fails with a load error: it does not reach the code under test';
	if (!result.expectMet) return `the output does not contain the Expect text: ${expect}`;
	return null;
}

// Warns when no touched test file exists: the later check that the test files did not change has nothing to guard.
function guardWarning(tests) {
	return tests.length ? undefined : 'no touched test file to guard; the test-change check is off';
}

// Keeps the hashes of the test files now, after the user agreed to the change of a test.
function acceptChanges(model, dir, run, state, type) {
	if (!state?.changed?.length)
		throw new Error(`${type} --accept needs a changed test file: none to accept`);
	state.files = snapshot(model).tests;
	addEvent(run, type, `accepted: ${state.changed.join(', ')}`);
	delete state.changed;
	writeRun(dir, run);
	return { status: 'accepted', next: 'continue', ok: true };
}

// Runs the reproduction command of a bug plan. The first run must fail with the Expect text, if the plan
// has one, and not with a load error: that shows the bug. The script then keeps the hash of each touched
// test file. A later run must pass, and those files must not change: a fix must not make the test weaker.
export async function runRepro(model, dir, planText, { accept = false } = {}) {
	const repro = reproduction(planText);
	if (!repro) throw new Error('repro: the plan of the run has no Reproduction part');
	const run = readRun(dir);
	const ask = asker(dir, run, 'repro');
	if (accept) return acceptChanges(model, dir, run, run.repro, 'repro');
	if (!repro.command) return ask('manual', `manual reproduction: ${repro.manual}`);

	const result = await runTest(
		repro.command,
		unitOf(model, repro.unit, 'Reproduction'),
		repro.expect
	);
	const { output } = result;
	const now = snapshot(model).tests;

	if (!run.repro) {
		if (result.passed) {
			return ask('not-reproduced', 'the command passes before the fix: the bug is not reproduced', {
				output,
			});
		}
		const wrong = wrongFailure(result, repro.expect);
		if (wrong) return { status: 'wrong-failure', next: 'fix', ok: false, reason: wrong, output };
		run.repro = { status: 'reproduced', at: new Date().toISOString(), files: now };
		record(dir, run, 'repro', 'reproduced');
		return { status: 'reproduced', next: 'fix', ok: true, output, warning: guardWarning(now) };
	}

	const changed = changedFiles(run.repro.files, now);
	if (changed.length) {
		run.repro.changed = changed;
		return ask(
			'test-changed',
			`the reproduction files changed after they failed: ${changed.join(', ')}`
		);
	}
	run.repro.status = result.passed ? 'fixed' : 'still-failing';
	record(dir, run, 'repro', run.repro.status);
	if (result.passed) return { status: 'fixed', next: 'continue', ok: true };
	return { status: 'still-failing', next: 'fix', ok: false, output };
}

export function renderRepro(result) {
	const lines = [`REPRO: ${result.status}`];
	if (result.output) lines.push(result.output);
	if (result.warning) lines.push(`warning: ${result.warning}`);
	lines.push(`NEXT: ${result.next}${result.reason ? ` (${result.reason})` : ''}`);
	return lines.join('\n');
}

// What is wrong with a criterion at the red call, or null. An `Expect:` test must fail with its text; a
// `(holds)` test must pass.
function redProblem(criterion, result) {
	if (criterion.holds) return result.passed ? null : 'a (holds) test fails before the code';
	if (result.passed) return 'the test passes before the code: it must fail';
	return wrongFailure(result, criterion.expect);
}

// Runs the Tests first command once for each criterion of the plan. The first call (red): each `Expect:`
// test fails with its text and no load error, each `(holds)` test passes. The script keeps the hash of
// each touched test file and lists the other touched files for the reviewer. A later call (green): each
// test passes and no test file changed. A bad red call keeps nothing, so `red` can run again.
export async function runRed(model, dir, planText, { accept = false } = {}) {
	const first = testsFirst(planText);
	if (!first) throw new Error('red: the plan of the run has no Tests first part');
	const run = readRun(dir);
	if (accept) return acceptChanges(model, dir, run, run.red, 'red');

	const ask = asker(dir, run, 'red');
	const now = snapshot(model);
	if (run.red) {
		const changed = changedFiles(run.red.files, now.tests);
		if (changed.length) {
			run.red.changed = changed;
			return ask('test-changed', `the test files changed after red: ${changed.join(', ')}`);
		}
	}

	const unit = unitOf(model, first.unit, 'Tests first');
	const criteria = [];
	for (const c of first.criteria.filter(c => c.expect || c.holds)) {
		const result = await runTest(first.command.replaceAll('{id}', c.id), unit, c.expect);
		if (run.red) {
			criteria.push({
				id: c.id,
				ok: result.passed,
				note: result.passed ? 'passes' : 'the test fails',
				output: result.passed ? '' : result.output,
			});
		} else {
			const problem = redProblem(c, result);
			const note = problem ?? (c.holds ? 'holds' : 'fails with the Expect text');
			criteria.push({ id: c.id, ok: !problem, note, output: problem ? result.output : '' });
		}
	}
	const ok = criteria.every(c => c.ok);

	if (!run.red) {
		if (!ok) return { status: 'not-red', next: 'fix', ok: false, criteria, other: now.other };
		run.red = {
			status: 'red',
			at: new Date().toISOString(),
			files: now.tests,
			other: now.other,
			criteria: criteria.map(({ id, note }) => ({ id, note })),
		};
		record(dir, run, 'red', 'red');
		return {
			status: 'red',
			next: 'continue',
			ok: true,
			criteria,
			other: now.other,
			warning: guardWarning(now.tests),
		};
	}

	run.red.status = ok ? 'green' : 'still-failing';
	record(dir, run, 'red', run.red.status);
	return { status: run.red.status, next: ok ? 'continue' : 'fix', ok, criteria };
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
	if (result.warning) lines.push(`warning: ${result.warning}`);
	lines.push(`NEXT: ${result.next}${result.reason ? ` (${result.reason})` : ''}`);
	return lines.join('\n');
}
