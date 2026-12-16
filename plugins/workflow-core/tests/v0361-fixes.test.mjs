import assert from 'node:assert/strict';
import { after, describe, test } from 'node:test';
import { dependencyError, tagFailures } from '../scripts/lib/failures.mjs';
import { renderReport, summarize, testerResult } from '../scripts/lib/summary.mjs';
import { branchSkip } from '../scripts/lib/docs.mjs';
import { mergeBase } from '../scripts/lib/touched.mjs';
import { cleanup, createProject, git, json, modelOf, wc, writeFile } from './helpers.mjs';

after(cleanup);

const CONFIG = { version: 1, baseBranch: 'main', app: { checks: [{ kind: 'test', run: 'true' }] } };

// main, and qa with 2 commits that are not in main (the second has the docs skip trailer), then feat
// forks from qa and commits f.ts.
function qaProject(config = { ...CONFIG, prTarget: 'qa' }) {
	const p = createProject({ config });
	git(p.root, ['checkout', '-q', '-b', 'qa']);
	writeFile(p.root, 'q1.ts', 'export const q1 = 1;\n');
	git(p.root, ['add', '-A']);
	git(p.root, ['commit', '-q', '-m', 'q1']);
	writeFile(p.root, 'q2.ts', 'export const q2 = 1;\n');
	git(p.root, ['add', '-A']);
	git(p.root, ['commit', '-q', '-m', 'q2\n\nDocs-Skip: qa only']);
	git(p.root, ['checkout', '-q', '-b', 'feat']);
	writeFile(p.root, 'f.ts', 'export const f = 1;\n');
	git(p.root, ['add', '-A']);
	git(p.root, ['commit', '-q', '-m', 'f']);
	return p;
}

const JEST_AWS = `FAIL automatedTests/unitTests/services/orders/orders.service.unit.spec.ts
  ● Test suite failed to run

    Cannot find module './credentials' from 'node_modules/s3/node_modules/aws-sdk/lib/core.js'

    Require stack:
      node_modules/s3/node_modules/aws-sdk/lib/core.js
      node_modules/s3/node_modules/aws-sdk/lib/aws.js
      node_modules/s3/lib/index.js
      src/utils/s3.ts
`;

const JEST_OKTA = `FAIL automatedTests/unitTests/api/poSync/sxPoSync.handler.unit.spec.ts
  ● Test suite failed to run

    Cannot find module '../models/APIServiceIntegrationInstanceSecret' from 'node_modules/@okta/okta-sdk-nodejs/src/generated/models/all.js'

    Require stack:
      node_modules/@okta/okta-sdk-nodejs/src/generated/models/all.js
      node_modules/@okta/okta-sdk-nodejs/src/generated/index.js
      node_modules/@okta/okta-sdk-nodejs/src/client.js
      src/interfaces/Enums.ts
`;

const VITEST = `Error: Cannot find module './lib/ReactPropTypesSecret'
Require stack:
- /abs/ui/node_modules/prop-types/factoryWithTypeCheckers.js
- /abs/ui/node_modules/prop-types/index.js
`;

const failure = (spec, tag, reason = 'r') => ({
	spec,
	tag,
	reason,
	lines: [`✖ ${spec} fails`],
});

const reportOf = failures => {
	const report = {
		units: [{ name: 'ui', checks: [{ name: 'test', status: 'fail', failures }] }],
		missing: [],
	};
	const summary = summarize(report);
	return { summary, text: renderReport(summary, report) };
};
const failureLinesOf = text => text.split('\n').filter(l => l.startsWith('- '));

describe('v0.36.1 fixes', () => {
	test('A1 since-base gives only the files of the branch since prTarget', () => {
		const p = qaProject();
		const r = json(wc(p, ['touched', '--since-base', '--json'], ''));
		assert.deepEqual(
			r.files,
			['f.ts'],
			'Expect: since-base gives only the files of the branch since prTarget'
		);
		const repo = modelOf(p).repos['.'];
		assert.equal(
			mergeBase(repo),
			git(p.root, ['rev-parse', 'qa']).trim(),
			'Expect: the merge base is the fork point from qa'
		);
	});

	test('A2 a repo with no prTarget diffs against the base branch', () => {
		const p = qaProject(CONFIG);
		const r = json(wc(p, ['touched', '--since-base', '--json'], ''));
		assert.deepEqual(r.files, ['f.ts', 'q1.ts', 'q2.ts']);
	});

	test('A3 the repo has a sinceBase field equal to prTarget', () => {
		const p = qaProject();
		assert.equal(
			modelOf(p).repos['.'].sinceBase,
			'qa',
			'Expect: the repo has a sinceBase field equal to prTarget'
		);
		const out = wc(p, ['units'], '').stdout;
		assert.ok(out.includes('since-base qa'), `Expect: units prints since-base qa\n${out}`);
		const plain = qaProject(CONFIG);
		assert.equal(
			modelOf(plain).repos['.'].sinceBase,
			'main',
			'Expect: sinceBase is the base branch'
		);
	});

	test('A4 branchSkip ignores a trailer of prTarget before the fork', () => {
		const p = qaProject();
		assert.equal(
			branchSkip(modelOf(p), 'Docs-Skip'),
			null,
			'Expect: branchSkip ignores a trailer of prTarget before the fork'
		);
	});

	test('A5 doctor reports the missing PR target', () => {
		const p = createProject({ config: { ...CONFIG, prTarget: 'nope' } });
		const out = wc(p, ['doctor'], '').stdout;
		assert.ok(
			out.includes('PR target nope not found'),
			`Expect: doctor reports the missing PR target\n${out}`
		);
		const ok = createProject({ config: CONFIG });
		assert.ok(!wc(ok, ['doctor'], '').stdout.includes('PR target'));
	});

	test('A6 the Jest aws-sdk block is an environment failure', () => {
		const reason = dependencyError(JEST_AWS);
		assert.ok(
			reason?.startsWith('environment: aws-sdk cannot load ./credentials'),
			`Expect: the Jest aws-sdk block is an environment failure\n${reason}`
		);
	});

	test('A7 the Jest okta block is an environment failure of @okta/okta-sdk-nodejs', () => {
		const reason = dependencyError(JEST_OKTA);
		assert.ok(
			reason?.startsWith(
				'environment: @okta/okta-sdk-nodejs cannot load ../models/APIServiceIntegrationInstanceSecret'
			),
			`Expect: the Jest okta block is an environment failure of @okta/okta-sdk-nodejs\n${reason}`
		);
		const spec = 'automatedTests/unitTests/api/poSync/sxPoSync.handler.unit.spec.ts';
		const [tagged] = tagFailures(JEST_OKTA, '/nonexistent', [], false, [`/nonexistent/${spec}`]);
		assert.equal(
			tagged.tag,
			'environment',
			'Expect: a touched spec with a dependency error is environment'
		);
	});

	test('A8 the Vitest and ESLint Require stack format still gives prop-types', () => {
		assert.match(
			dependencyError(VITEST),
			/^environment: prop-types cannot load \.\/lib\/ReactPropTypesSecret/
		);
	});

	test('A9 each Vitest header spec takes the shared error block', () => {
		const output = [
			' FAIL  a.test.tsx [ a.test.tsx ]',
			' FAIL  b.test.tsx [ b.test.tsx ]',
			' FAIL  c.test.tsx [ c.test.tsx ]',
			VITEST,
		].join('\n');
		const tags = tagFailures(output, '/nonexistent', [], false);
		assert.deepEqual(
			tags.map(t => [t.spec, t.tag]),
			[
				['a.test.tsx', 'environment'],
				['b.test.tsx', 'environment'],
				['c.test.tsx', 'environment'],
			],
			'Expect: each Vitest header spec takes the shared error block'
		);
		assert.ok(tags.every(t => t.reason.includes('prop-types')));
	});

	test('A10 35 failures with the same reason give one line', () => {
		const failures = Array.from({ length: 35 }, (_, i) =>
			failure(`s${i}.test.ts`, 'environment', 'environment: prop-types cannot load x')
		);
		const { summary, text } = reportOf(failures);
		const lines = failureLinesOf(text);
		assert.equal(
			lines.length,
			1,
			`Expect: 35 failures with the same reason give one line\n${text}`
		);
		assert.ok(lines[0].includes('35 specs'), lines[0]);
		assert.ok(lines[0].includes('prop-types cannot load x'), lines[0]);
		assert.ok(lines[0].includes('s0.test.ts, s1.test.ts, s2.test.ts'), lines[0]);
		assert.ok(lines[0].includes('and 32 more'), lines[0]);
		assert.equal(testerResult({ ...summary, report: text }).failures.length, 35);
	});

	test('A11 caused failures keep one line each', () => {
		const caused = reportOf([
			failure('a.test.ts', 'caused'),
			failure('b.test.ts', 'caused'),
			failure('c.test.ts', 'environment'),
			failure('d.test.ts', 'environment'),
		]);
		assert.equal(
			failureLinesOf(caused.text).length,
			3,
			`Expect: caused failures keep one line each\n${caused.text}`
		);
		const one = reportOf([failure('a.test.ts', 'unsure')]);
		const lines = failureLinesOf(one.text);
		assert.equal(lines.length, 1);
		assert.ok(lines[0].startsWith('- [unsure] ui — test — a.test.ts: ✖ a.test.ts fails'), lines[0]);
	});
});
