import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { isDocFile } from '../scripts/lib/docs.mjs';
import { cleanup, patchRun, plan, results, writeFile } from './helpers.mjs';
import {
	answer,
	begin,
	CONFIG,
	cleanFor,
	decide,
	finishCode,
	impl,
	names,
	nx,
	RED,
	result,
	text,
} from './next-helpers.mjs';

after(cleanup);

// The Expect text goes into the message of each assertion of a test.
const ok = (r, cond, expect) => assert.ok(cond, `Expect: ${expect}\n${text(r)}`);

const ROOT = join(import.meta.dirname, '..');
const read = path => readFileSync(join(ROOT, path), 'utf8');

const PLAN = plan()
	.replace('- A3 three\n', '')
	.replace('- A3 (holds)\n', '')
	.replace('2 lines', '10 lines');
const TESTS = [
	'the tests',
	"test('A1 one fails', () => {});",
	"test('A2 bang fails', () => {});",
	'',
].join('\n');
const SIGNAL = {
	kind: 'stop',
	text: 'plan change: the plan is wrong',
	at: '2026-12-16T00:00:00.000Z',
};

// The details file of the report: the path is on the `Details:` line of the output.
const details = r => readFileSync(text(r).match(/^Details: (.+)$/m)[1], 'utf8');
const part = (file, title) =>
	file.match(new RegExp(`^## ${title}\\n\\n([\\s\\S]*?)(?=\\n## |$)`, 'm'))?.[1] ?? '';

// A PASS run with red up to the end of its review. Returns the output of
// the next action.
function toClose(p, { signals = false } = {}) {
	nx(p);
	writeFile(p.root, 'tests/a.test.mjs', TESTS);
	results(p, { A1: RED.A1, A2: RED.A2 });
	result(p, 'implementer', impl());
	nx(p);
	finishCode(p);
	if (signals) patchRun(p, { signals: [SIGNAL] });
	return answer(p, nx(p), cleanFor);
}

describe('close report and reading', () => {
	test('A9 the report shows the spec and the lessons, and the scope counts them as planned', () => {
		const p = begin({ plan: PLAN });
		const asked = toClose(p, { signals: true });
		ok(
			asked,
			/curator-learn/.test(text(asked)),
			'report shows spec and lessons: curator-learn starts'
		);
		result(p, 'curator-learn', '## Ops\nlesson [all]: Run the formatter first\n');
		nx(p);
		const r = decide(p, 'continue', 'L1');
		ok(r, /ACTION: report/.test(text(r)), 'report shows spec and lessons: ACTION: report');
		const file = details(r);
		ok(
			r,
			/docs\/specs\/app\.md/.test(part(file, 'Spec')),
			'report shows spec: the Spec part names the file'
		);
		ok(
			r,
			/Run the formatter first/.test(part(file, 'Lessons')),
			'report shows lessons: the Lessons part has the lesson'
		);
		const scope = part(file, 'Scope');
		ok(
			r,
			!/docs\/specs\/app\.md/.test(scope),
			'report shows spec and lessons in scope: no spec file outside'
		);
		ok(
			r,
			!/workflow-lessons\.md/.test(scope),
			'report shows spec and lessons in scope: no lessons file outside'
		);
	});

	test('A9 a run without red says that the spec is not written', () => {
		const p = begin({
			plan: plan({ tests: false }),
			config: { ...CONFIG, process: { testsFirst: 'off' } },
		});
		const [name] = names(nx(p));
		writeFile(p.root, 'a.ts', 'export const x = 1;\n');
		result(p, name, impl());
		const r = answer(p, nx(p), cleanFor);
		ok(r, /ACTION: report/.test(text(r)), 'report shows spec: ACTION: report');
		const file = details(r);
		ok(
			r,
			/not written \(no red\)/.test(part(file, 'Spec')),
			'report shows spec: not written (no red)'
		);
		ok(r, /no signals/.test(part(file, 'Lessons')), 'report shows lessons: no signals');
	});

	test('A9 a file under docs/specs is a doc file', () => {
		const docs = { areas: [], guide: undefined, changes: undefined, ignore: [] };
		assert.ok(
			isDocFile(docs, 'docs/specs/app.md'),
			'Expect: report shows spec and lessons in scope'
		);
	});

	test('A10 the implementer prompt has the lessons of its unit and of all', () => {
		const p = begin({
			plan: plan({ tests: false }),
			config: { ...CONFIG, process: { testsFirst: 'off' } },
		});
		nx(p);
		writeFile(
			p.root,
			'.claude/workflow-lessons.md',
			'- [all] Lesson for all (r1)\n- [app] Lesson for app (r1)\n- [web] Lesson for web (r1)\n'
		);
		// The prompt of the started agent is built again, so that it reads the file.
		const r = nx(p, '--fresh');
		ok(r, /Lesson for all/.test(text(r)), 'implementer gets its unit lessons: the all line');
		ok(r, /Lesson for app/.test(text(r)), 'implementer gets its unit lessons: the app line');
		ok(r, !/Lesson for web/.test(text(r)), 'implementer gets its unit lessons: no web line');
	});

	test('A11 the planner and the learn skill read the specs and the lessons', () => {
		const planner = read('agents/planner.md');
		assert.ok(
			planner.includes('.claude/workflow-lessons.md') && planner.includes('docs/specs/<unit>.md'),
			'Expect: planner reads specs and lessons'
		);
		const learn = read('skills/learn/SKILL.md');
		assert.ok(
			learn.includes('signals') && /\bcap\b/.test(learn),
			'Expect: planner reads specs and lessons (the learn skill names signals and the cap)'
		);
	});

	test('A12 the plugin version, the marketplace entry and the first changelog heading are 0.39.0', () => {
		const version = JSON.parse(read('.claude-plugin/plugin.json')).version;
		assert.equal(version, '0.39.0', 'Expect: version 0.39.0');
		const heading = read('CHANGELOG.md').match(/^## (\d+\.\d+\.\d+)/m)?.[1];
		assert.equal(heading, '0.39.0', 'Expect: version 0.39.0');
		const market = JSON.parse(read('../../.claude-plugin/marketplace.json'));
		const entry = market.plugins.find(p => p.name === 'workflow-core');
		assert.equal(entry.version, version, 'Expect: the marketplace version is the plugin version');
	});
});
