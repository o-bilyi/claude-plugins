import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { dependencyError, tagFailures } from '../scripts/lib/failures.mjs';
import { parseCounted } from '../scripts/lib/parsers.mjs';
import { summarize, testerResult } from '../scripts/lib/summary.mjs';
import { cleanup, createProject, runOf, stubOutput, wc, writeFile } from './helpers.mjs';
import {
	answer,
	begin,
	cleanFor,
	decide,
	expect,
	isReviewer,
	names,
	nx,
	text,
	toReview,
} from './next-helpers.mjs';

after(cleanup);

// The output of a vitest run in a sandbox that hides a file of prop-types.
const HIDDEN = [
	' FAIL  tests/a.test.mjs [ tests/a.test.mjs ]',
	"Error: Cannot find module './lib/ReactPropTypesSecret'",
	'Require stack:',
	'- /p/ui/node_modules/prop-types/factoryWithTypeCheckers.js',
	'- /p/ui/node_modules/prop-types/index.js',
	'',
].join('\n');

const ESLINT_CRASH = [
	'Oops! Something went wrong! :(',
	'',
	'ESLint: 9.39.5',
	'',
	"Error: Cannot find module './lib/ReactPropTypesSecret'",
	'Require stack:',
	'- /p/ui/node_modules/prop-types/factoryWithTypeCheckers.js',
	'',
].join('\n');

describe('v0.34.1 fixes', () => {
	test('A1: a touched spec that fails because a dependency cannot load is environment', () => {
		const [failure] = tagFailures(HIDDEN, '/p/ui', ['tests/a.test.mjs'], false);
		assert.equal(failure.tag, 'environment');
		assert.match(failure.reason, /prop-types cannot load \.\/lib\/ReactPropTypesSecret/);
	});

	test('A2: a scoped package and a vitest load error give their package; a missing project file does not count', () => {
		assert.match(
			dependencyError(
				"Cannot find module './x'\nRequire stack:\n- /p/node_modules/@scope/pkg/lib/a.js\n"
			),
			/@scope\/pkg cannot load/
		);
		assert.match(
			dependencyError(
				'Error: Failed to load url ./y.js (resolved id: ./y.js) in /p/node_modules/z/index.js'
			),
			/z cannot load \.\/y\.js/
		);
		assert.equal(
			dependencyError("Cannot find module './gone'\nRequire stack:\n- /p/src/a.ts\n"),
			null,
			'an import from project code is not an environment problem'
		);
	});

	test('A3: an environment failure makes the result FAIL and is counted', () => {
		const report = {
			units: [
				{
					name: 'app',
					checks: [
						{
							name: 'test',
							status: 'fail',
							failures: [
								{
									spec: 'tests/a.test.mjs',
									tag: 'environment',
									reason: 'environment: x',
									lines: [],
								},
							],
						},
					],
				},
			],
			missing: [],
		};
		const summary = summarize(report);
		assert.equal(summary.environment, 1);
		assert.match(
			summary.result,
			/^RESULT: FAIL \(0 caused, 0 unsure, 0 pre-existing, 1 environment\)$/
		);
		const tester = testerResult({ ...summary, report: '' });
		assert.equal(tester.result, 'FAIL');
		assert.equal(tester.environment, 1);
		assert.equal(tester.failures[0].tag, 'environment');
	});

	test('A4: a lint command that crashes on a hidden dependency file is environment, not unsure', () => {
		const p = createProject({
			config: {
				version: 1,
				app: { checks: [{ kind: 'lint', run: 'sh lint.sh' }] },
			},
			files: {
				'a.ts': '',
				'lint.sh': 'cat "$STUB_DIR/l.out"; exit 2\n',
			},
		});
		stubOutput(p, 'l', ESLINT_CRASH, 2);
		writeFile(p.root, 'a.ts', 'export const x = 1;\n');
		const r = wc(p, ['check', '--report']);
		assert.match(r.stdout, /\[environment\] app — lint/);
		assert.match(r.stdout, /RESULT: FAIL \(0 caused, 0 unsure, 0 pre-existing, 1 environment\)/);
	});

	test('A5: an environment failure asks the user and starts no round; continue runs the checks again', () => {
		const p = begin();
		stubOutput(p, 't', HIDDEN, 1);
		const r = toReview(p);
		expect(r, 'ACTION: ask');
		expect(r, 'Some checks did not run: the environment stopped them.');
		expect(r, 'next decide accept -');
		assert.equal(runOf(p).round ?? 0, 0, 'no round');
		assert.ok(!runOf(p).events.some(e => e.type === 'round'), 'no round event');
		stubOutput(p, 't', '', 0);
		const again = decide(p, 'continue', 'I allowed the file in the sandbox');
		assert.ok(names(again).some(isReviewer), text(again));
	});

	test('A6: a cut tsc union gives one key in any member order', () => {
		const line = first =>
			`src/R.tsx(3,7): error TS2322: Type 'x' is not assignable to type 'Pick<P, ${first} | ... 3 more ... | "submitButtonType"> & Pick<...>'.\n`;
		const r = parseCounted('tsc', line('"cancelLabel"') + line('"justifyContent"'));
		assert.equal(r.errors.length, 1);
		assert.ok(r.errors[0].includes('<union of 5 literals>'), r.errors[0]);
		assert.equal(r.counts.get(r.errors[0]), 2);
	});

	test('A7: a cut union of type names and an object with "... N more ..." stay as they are', () => {
		const r = parseCounted(
			'tsc',
			"src/a.ts(1,1): error TS2322: Type 'A | ... 2 more ... | B' is not assignable to type '{ a: 1; ... 3 more ...; }'.\n"
		);
		assert.deepEqual(r.errors, [
			"tsc: src/a.ts: TS2322: Type 'A | ... 2 more ... | B' is not assignable to type '{ a: 1; ... 3 more ...; }'.",
		]);
	});

	test('A8: a saved user request survives the run and the report asks to do it', () => {
		const p = begin({ clear: false });
		const clear = nx(p);
		expect(clear, 'ACTION: clear');
		expect(clear, 'state request -');
		const saved = wc(p, ['state', 'request', '-'], 'write manual test cases after\n');
		assert.equal(saved.status, 0, saved.stderr);
		const report = answer(p, toReview(p), cleanFor);
		expect(report, 'ACTION: report');
		expect(report, 'User requests (do each one now, after you show the report):');
		expect(report, '- write manual test cases after');
	});

	test('A9: state request needs text and a run', () => {
		const p = begin();
		assert.notEqual(wc(p, ['state', 'request', '-'], '  \n').status, 0, 'empty text');
		assert.equal(wc(p, ['state', 'request'], 'x').status, 2, 'no - is a usage error');
	});
});
