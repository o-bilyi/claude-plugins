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

// True when the text before `index` leaves a quote open.
function inQuotes(text, index) {
	let quote = null;
	for (const char of text.slice(0, index)) {
		if (quote) quote = char === quote ? null : quote;
		else if (char === '"' || char === "'") quote = char;
	}
	return quote !== null;
}

// The command with every `{id}` replaced by `(A1|A2|…)`, the JSON reporter flags and the spec files.
export function batchCommand(command, runner, ids, files, outFile) {
	const group = `(${ids.join('|')})`;
	let built = '';
	let last = 0;
	for (const m of command.matchAll(/\{id\}/g)) {
		built += command.slice(last, m.index) + (inQuotes(command, m.index) ? group : `"${group}"`);
		last = m.index + m[0].length;
	}
	built += command.slice(last);
	const flags = runner === 'jest' ? '--json' : '--reporter=json';
	return [built, flags, shellQuote(`--outputFile=${outFile}`), ...files.map(shellQuote)].join(' ');
}

const ran = a => a.status === 'passed' || a.status === 'failed';

// The matcher of the test names of an id: the `{id}` token of the command with the id in it, and the id
// as a word. A token that is not a pattern gives the id as a word.
function matcher(command, id) {
	const word = new RegExp(`\\b${id}\\b`);
	const token =
		command.match(/(['"])([^'"]*\{id\}[^'"]*)\1/)?.[2] ?? command.match(/(\S*\{id\}\S*)/)?.[1];
	if (!token) return name => word.test(name);
	try {
		const re = new RegExp(token.replaceAll('{id}', id));
		return name => re.test(name) && word.test(name);
	} catch {
		return name => word.test(name);
	}
}

const loadMessage = suite => suite.testExecError?.message ?? suite.message ?? '';

// The jest or vitest JSON as one result for each id: `{ passed, loadError, count, output, failure }`
// (`failure` is the text of the failed assertions, for the Expect hint), or `{ environment }` when the
// run cannot be judged: no readable JSON, or a load error in a file that is not in `ownFiles`.
export function readBatch(text, ids, command, ownFiles) {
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
		const match = matcher(command, id);
		const tests = assertions.filter(a => match(a.fullName ?? a.title ?? ''));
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
