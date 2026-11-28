import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { criteria } from './plan.mjs';
import { touched } from './touched.mjs';

// A test file by its path: in a test dir, or a name like `a.test.ts`, `a_test.go` or `test_a.py`.
const TEST_FILE =
	/(^|\/)(tests?|__tests__|specs?)\/|[._-](test|spec)s?\.[^/]+$|(^|\/)test_[^/]+$|Tests?\.[^/]+$/;

export const isTestFile = path => TEST_FILE.test(path);

// Each acceptance criterion of the plan must have a touched test that names its ID (`A1`), for
// example in the test name. A criterion with "(manual)" in the plan needs no test.
export function coverage(model, planText) {
	const list = criteria(planText);
	const tests = touched(model)
		.files.filter(isTestFile)
		.filter(f => existsSync(join(model.root, f)))
		.map(f => ({ file: f, text: readFileSync(join(model.root, f), 'utf8') }));
	const covered = [];
	const missing = [];
	const manual = [];
	for (const { id, manual: isManual } of list) {
		if (isManual) {
			manual.push(id);
			continue;
		}
		const re = new RegExp(`\\b${id}\\b`);
		const files = tests.filter(t => re.test(t.text)).map(t => t.file);
		if (files.length) covered.push({ id, files });
		else missing.push(id);
	}
	const ok = missing.length === 0;
	return {
		ok,
		next: ok ? 'continue' : 'fix',
		total: list.length,
		covered,
		missing,
		manual,
		tests: tests.map(t => t.file),
	};
}

export function renderCoverage(result) {
	const auto = result.total - result.manual.length;
	const lines = [`COVERAGE: ${result.covered.length}/${auto} acceptance criteria have a test`];
	for (const c of result.covered) lines.push(`- ${c.id}: ${c.files.join(', ')}`);
	for (const id of result.missing) lines.push(`- ${id}: no touched test names ${id}`);
	if (result.manual.length) lines.push(`Manual (no test needed): ${result.manual.join(', ')}`);
	if (result.ok) {
		lines.push('NEXT: continue');
	} else {
		lines.push(
			`NEXT: fix (add a test for each missing criterion, and put its ID in the test name: "${result.missing[0]}: …")`
		);
	}
	return lines.join('\n');
}
