import { basename } from 'node:path';
import { LOAD_ERRORS } from './load-errors.mjs';
import { excerpt } from './run.mjs';
import { shellQuote } from './shell.mjs';

// The runner of a command that is one plain jest or vitest call, else null.
export function batchRunner(command) {
	if (/&&|\|\||;|\|/.test(command)) return null;
	const names = command.split(/\s+/).map(token => basename(token.replace(/^['"]|['"]$/g, '')));
	return ['jest', 'vitest'].find(runner => names.includes(runner)) ?? null;
}

// The name filter argument that holds `{id}`: `-t`, `--testNamePattern` or `--test-name-pattern`, with `=` or
// a space, quoted or not.
const NAME_FILTER =
	/\s+(?:-t|--testNamePattern|--test-name-pattern)(?:=|\s+)(?:"[^"]*\{id\}[^"]*"|'[^']*\{id\}[^']*'|\S*\{id\}\S*)/g;

// The command with no name filter, the JSON reporter flags and the spec files.
export function batchCommand(command, runner, files, outFile) {
	const flags = runner === 'jest' ? '--json' : '--reporter=json';
	return [
		command.replace(NAME_FILTER, ''),
		flags,
		shellQuote(`--outputFile=${outFile}`),
		...files.map(shellQuote),
	].join(' ');
}

const ran = a => a.status === 'passed' || a.status === 'failed';

const loadMessage = suite => suite.testExecError?.message ?? suite.message ?? '';

// The jest or vitest JSON as one result for each id: `{ passed, loadError, count, output, failure }`
// (`failure` is the text of the failed assertions, for the Expect hint), or `{ environment }` when the
// run cannot be judged: no readable JSON, or a load error in a file that is not in `ownFiles`.
export function readBatch(text, ids, ownFiles) {
	let suites;
	try {
		suites = JSON.parse(text).testResults;
		if (!Array.isArray(suites)) throw new Error('no testResults');
	} catch {
		return {
			environment: `the test run wrote no JSON that the script can read: ${excerpt(text ?? '', 'head')}`,
		};
	}
	const own = file => ownFiles.some(f => file === f || file.endsWith(`/${f}`));
	const broken = suites.filter(
		s =>
			s.testExecError ||
			(s.status === 'failed' && s.message && !(s.assertionResults ?? []).some(ran))
	);
	const foreign = broken.find(s => !own(s.name));
	if (foreign) {
		return {
			environment: `the suite ${foreign.name} fails to load: ${excerpt(loadMessage(foreign), 'head')}`,
		};
	}
	const loadFailure = broken.map(loadMessage).join('\n');
	const assertions = suites.flatMap(s => s.assertionResults ?? []).filter(ran);
	return ids.map(id => {
		const word = new RegExp(`\\b${id}\\b`);
		const tests = assertions.filter(a => word.test(a.fullName ?? a.title ?? ''));
		const failed = tests.filter(a => a.status === 'failed');
		if (!tests.length && broken.length) {
			return {
				passed: false,
				loadError: true,
				count: null,
				output: excerpt(loadFailure, 'head'),
				failure: loadFailure,
			};
		}
		const failure = failed.flatMap(a => a.failureMessages ?? []).join('\n');
		return {
			passed: tests.length > 0 && !failed.length,
			loadError: LOAD_ERRORS.some(re => re.test(failure)),
			count: tests.length,
			output: excerpt(failure, 'tail'),
			failure,
		};
	});
}
