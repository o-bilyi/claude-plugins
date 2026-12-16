import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import * as specLib from '../scripts/lib/spec.mjs';
import { cleanup, createProject, plan, results, runOf, writeFile } from './helpers.mjs';
import {
	answer,
	begin,
	CONFIG,
	cleanFor,
	decide,
	FEW_ROUNDS,
	finishCode,
	impl,
	names,
	nx,
	RED,
	result,
	text,
	toFailure,
} from './next-helpers.mjs';

after(cleanup);

// The Expect text goes into the message of each assertion of a test.
const ok = (r, cond, expect) => assert.ok(cond, `Expect: ${expect}\n${text(r)}`);

// A plan with the criteria A1 and A2, both with a test. The estimate leaves room for the spec file.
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
const OLD_TESTS = "test('A8 older', () => {});\ntest('A9 oldest', () => {});\n";

const specFile = p => join(p.root, 'docs', 'specs', 'app.md');
const readSpec = p => readFileSync(specFile(p), 'utf8');
const entry = (n, title, file, test) =>
	`### S${n} ${title}\nTest: ${file} › "${test}"\nRun: r0, 2026-01-01\n`;
const spec = (...entries) => `# Spec: app\n\n${entries.join('\n')}`;
const blockOf = (file, sid) =>
	file.split(/^### /m).find(block => block.startsWith(`${sid} `)) ?? '';
const ops = (...lines) => `## Ops\n${lines.join('\n')}\n`;

// A PASS run with red, up to the end of its review. `files` are written after the start, so that the
// preflight does not see them. Returns the output of the next action.
function toClose(p, files = {}) {
	nx(p);
	for (const [path, body] of Object.entries(files)) writeFile(p.root, path, body);
	writeFile(p.root, 'tests/a.test.mjs', TESTS);
	results(p, { A1: RED.A1, A2: RED.A2 });
	result(p, 'implementer', impl());
	nx(p);
	finishCode(p);
	return answer(p, nx(p), cleanFor);
}

// The control of the A8 tests: a PASS run with red does write the spec, so that a missing file means
// the run is the cause and not a stage that never runs.
function controlWrites() {
	const p = begin({ plan: PLAN });
	toClose(p);
	assert.ok(
		existsSync(specFile(p)),
		'Expect: no spec without red (a run with red writes the spec)'
	);
}

const startsSpecCurator = r => names(r).some(n => n.startsWith('curator-spec'));

describe('living spec', () => {
	test('A5 a run with new criteria writes the spec file with no curator', () => {
		const p = begin({ plan: PLAN });
		const r = toClose(p);
		ok(r, !startsSpecCurator(r), 'spec file with S1: no curator-spec');
		ok(r, /ACTION: report/.test(text(r)), 'spec file with S1: ACTION: report');
		assert.ok(existsSync(specFile(p)), `Expect: spec file with S1\n${text(r)}`);
		const file = readSpec(p);
		assert.match(file, /^# Spec: app$/m, 'Expect: spec file with S1');
		assert.match(file, /^### S1 /m, 'Expect: spec file with S1');
		assert.match(file, /^### S2 /m, 'Expect: spec file with S1');
		assert.ok(
			file.includes('Test: tests/a.test.mjs › "A2 bang fails"'),
			`Expect: spec file with S1\n${file}`
		);
		const day = new Date().toISOString().slice(0, 10);
		assert.ok(file.includes(`Run: ${runOf(p).id}, ${day}`), `Expect: spec file with S1\n${file}`);
	});

	test('A6 a stale entry starts curator-spec, and an invalid keep gives a Doubt line', () => {
		const p = begin({ plan: PLAN });
		const old = spec(entry(1, 'Old behaviour', 'tests/gone.test.mjs', 'A9 old'));
		const started = toClose(p, { 'docs/specs/app.md': old });
		ok(started, startsSpecCurator(started), 'Doubt line after invalid ops: curator-spec starts');
		ok(started, /\bS1\b/.test(text(started)), 'Doubt line after invalid ops: S1 in the prompt');
		result(p, 'curator-spec', ops('keep S1'));
		const r = nx(p);
		ok(r, !/ACTION: ask/.test(text(r)), 'Doubt line after invalid ops: no ask');
		ok(r, /ACTION: report/.test(text(r)), 'Doubt line after invalid ops: ACTION: report');
		const file = readSpec(p);
		assert.match(blockOf(file, 'S1'), /^Doubt: /m, `Expect: Doubt line after invalid ops\n${file}`);
		assert.match(file, /^### S2 /m, 'Expect: Doubt line after invalid ops: new entries added');
		assert.match(file, /^### S3 /m, 'Expect: Doubt line after invalid ops: new entries added');
	});

	test('A6 a drop with no reason is invalid and gives a Doubt line', () => {
		const p = begin({ plan: PLAN });
		const old = spec(entry(1, 'Old behaviour', 'tests/gone.test.mjs', 'A9 old'));
		const started = toClose(p, { 'docs/specs/app.md': old });
		ok(started, startsSpecCurator(started), 'Doubt line after invalid ops: curator-spec starts');
		result(p, 'curator-spec', ops('drop S1:'));
		const r = nx(p);
		ok(r, !/ACTION: ask/.test(text(r)), 'Doubt line after invalid ops: no ask');
		const file = readSpec(p);
		assert.match(blockOf(file, 'S1'), /^Doubt: /m, `Expect: Doubt line after invalid ops\n${file}`);
		assert.match(file, /^### S2 /m, 'Expect: Doubt line after invalid ops: new entries added');
	});

	test('A6 a reword of an entry that is not in doubt is invalid and gives a Doubt line', () => {
		const p = begin({ plan: PLAN });
		const old = spec(
			entry(1, 'Removed feature', 'tests/gone.test.mjs', 'A9 removed'),
			entry(2, 'Older feature', 'tests/old.test.mjs', 'A8 older')
		);
		const started = toClose(p, { 'docs/specs/app.md': old, 'tests/old.test.mjs': OLD_TESTS });
		ok(started, startsSpecCurator(started), 'Doubt line after invalid ops: curator-spec starts');
		result(p, 'curator-spec', ops('reword S2: "new text"', 'drop S1: removed feature'));
		const r = nx(p);
		ok(r, !/ACTION: ask/.test(text(r)), 'Doubt line after invalid ops: no ask');
		const file = readSpec(p);
		assert.match(blockOf(file, 'S1'), /^Doubt: /m, `Expect: Doubt line after invalid ops\n${file}`);
		assert.match(
			file,
			/^### S2 Older feature$/m,
			'Expect: Doubt line after invalid ops: no reword'
		);
	});

	test('A7 a reword applies at once and a drop goes through the spec ask', () => {
		const p = begin({ plan: PLAN });
		const old = spec(
			entry(1, 'Removed feature', 'tests/gone.test.mjs', 'A9 removed'),
			entry(2, 'One older feature', 'tests/old.test.mjs', 'A8 older')
		);
		const started = toClose(p, { 'docs/specs/app.md': old, 'tests/old.test.mjs': OLD_TESTS });
		ok(started, startsSpecCurator(started), 'drop goes through the spec ask: curator-spec starts');
		result(p, 'curator-spec', ops('reword S2: "new text"', 'drop S1: removed feature'));
		const asked = nx(p);
		ok(asked, /ACTION: ask/.test(text(asked)), 'drop goes through the spec ask: ACTION: ask');
		ok(asked, /\bS1\b/.test(text(asked)), 'drop goes through the spec ask: the ask lists S1');
		assert.match(readSpec(p), /^### S2 new text$/m, 'Expect: drop goes through the spec ask');
		const done = decide(p, 'continue', 'S1');
		ok(done, /ACTION: report/.test(text(done)), 'drop goes through the spec ask: ACTION: report');
		const file = readSpec(p);
		assert.ok(!/^### S1 /m.test(file), `Expect: drop goes through the spec ask\n${file}`);
		assert.match(file, /^### S2 new text$/m, 'Expect: drop goes through the spec ask');
	});

	test('A7 a reworded entry is not flagged as changed again', () => {
		const { root } = createProject();
		const found = [{ id: 'A1', text: 'one', file: 'tests/a.test.mjs', title: 'A1 one fails' }];
		const entries = specLib.parseSpec(
			spec(entry(1, 'Old text', 'tests/a.test.mjs', 'A1 one fails'))
		);
		const delta = specLib.specDelta(entries, found, () => true);
		assert.equal(delta.changed.length, 1, 'Expect: drop goes through the spec ask: S1 changed');
		const reword = specLib.parseSpecOps(['reword S1: "New text"']);
		const meta = { runId: 'r1', date: '2026-01-02' };
		specLib.writeSpec(root, 'app', specLib.applySpec(entries, delta, reword, meta).entries);
		const again = specLib.parseSpec(specLib.readSpec(root, 'app'));
		assert.equal(again[0].title, 'New text', 'Expect: drop goes through the spec ask: reworded');
		const next = specLib.specDelta(again, found, () => true);
		assert.deepEqual(next.changed, [], 'Expect: drop goes through the spec ask: not changed again');
	});

	test('a stale entry that the user does not drop keeps a Doubt line', () => {
		const { root } = createProject();
		const entries = specLib.parseSpec(spec(entry(1, 'Old text', 'tests/gone.test.mjs', 'A1 gone')));
		const delta = specLib.specDelta(entries, [], () => false);
		assert.equal(delta.stale.length, 1);
		const drop = specLib.parseSpecOps(['drop S1: the feature is gone']);
		const meta = { runId: 'r1', date: '2026-01-02' };
		const applied = specLib.applySpec(entries, delta, drop, meta);
		assert.deepEqual(
			applied.pending.map(d => d.sid),
			['S1']
		);
		specLib.writeSpec(root, 'app', applied.entries);
		const again = specLib.parseSpec(specLib.readSpec(root, 'app'));
		assert.equal(again[0].doubt, 'the test is gone');
	});

	test('A7 the words "none" at the spec ask keep the entry', () => {
		const p = begin({ plan: PLAN });
		const old = spec(entry(1, 'Removed feature', 'tests/gone.test.mjs', 'A9 removed'));
		toClose(p, { 'docs/specs/app.md': old });
		result(p, 'curator-spec', ops('drop S1: removed feature'));
		const asked = nx(p);
		ok(asked, /ACTION: ask/.test(text(asked)), 'drop goes through the spec ask: ACTION: ask');
		decide(p, 'continue', 'none');
		assert.match(readSpec(p), /^### S1 /m, 'Expect: drop goes through the spec ask');
	});

	test('A7 the next new entry has the ID after the highest one', () => {
		const p = begin({ plan: PLAN });
		const old = spec(
			entry(1, 'Alpha feature', 'tests/old.test.mjs', 'A8 older'),
			entry(3, 'Gamma feature', 'tests/old.test.mjs', 'A9 oldest')
		);
		const r = toClose(p, { 'docs/specs/app.md': old, 'tests/old.test.mjs': OLD_TESTS });
		ok(r, !startsSpecCurator(r), 'the next new entry is S4: no curator-spec');
		const file = readSpec(p);
		assert.match(file, /^### S4 /m, `Expect: the next new entry is S4\n${file}`);
		assert.ok(!/^### S2 /m.test(file), `Expect: the next new entry is S4\n${file}`);
	});

	test('A8 a PASS run without red writes no spec', () => {
		controlWrites();
		const p = begin({
			plan: plan({ tests: false }),
			config: { ...CONFIG, process: { testsFirst: 'off' } },
		});
		const [name] = names(nx(p));
		writeFile(p.root, 'a.ts', 'export const x = 1;\n');
		result(p, name, impl());
		const r = answer(p, nx(p), cleanFor);
		ok(r, /ACTION: report/.test(text(r)), 'no spec without red: ACTION: report');
		assert.ok(!existsSync(specFile(p)), 'Expect: no spec without red');
	});

	test('A8 a FAIL run with red writes no spec', () => {
		controlWrites();
		const p = begin({ plan: PLAN, config: FEW_ROUNDS });
		toFailure(p);
		result(p, 'implementer', impl());
		nx(p);
		const stopped = decide(p, 'stop', 'stop it');
		ok(stopped, !startsSpecCurator(stopped), 'no spec without red: no curator-spec');
		result(p, 'curator-learn', ops('none'));
		const r = nx(p);
		ok(r, /RESULT: FAIL/.test(text(r)), 'no spec without red: RESULT: FAIL');
		assert.ok(!existsSync(specFile(p)), 'Expect: no spec without red');
	});
});
