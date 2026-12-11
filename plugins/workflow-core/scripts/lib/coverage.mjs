import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { git } from './git.mjs';
import { criteria } from './plan.mjs';
import { touched } from './touched.mjs';

// A test file by its path: in a test dir, or a name like `a.test.ts`, `a_test.go` or `test_a.py`.
const TEST_FILE =
	/(^|\/)(tests?|__tests__|specs?)\/|[._-](test|spec)s?\.[^/]+$|(^|\/)test_[^/]+$|Tests?\.[^/]+$/;

export const isTestFile = path => TEST_FILE.test(path);

// The text of a touched test file that the change added: the added lines of its diff against HEAD.
// The old tests of a file can name the IDs of an old plan. A file without such a diff (a new file, or
// changes that are already committed) counts whole.
function addedText(repoPath, file) {
	const added = (git(repoPath, ['diff', 'HEAD', '-U0', '--', relative(repoPath, file)]) ?? '')
		.split('\n')
		.filter(line => line.startsWith('+') && !line.startsWith('+++'))
		.map(line => line.slice(1));
	return added.length ? added.join('\n') : readFileSync(file, 'utf8');
}

// Lists the acceptance criteria of the plan that no added test line names by ID (`A1`), for example in
// the test name. A criterion with "(manual)" in the plan needs no test. It only informs: the reviewer
// decides if a criterion without a named test is really without a test. `only` lists the IDs to check
// (a replanned item can add IDs that the plan does not have): without it, all criteria count.
export function coverage(model, planText, only) {
	const all = criteria(planText);
	const list = only
		? [
				...all.filter(c => only.includes(c.id)),
				...only.filter(id => !all.some(c => c.id === id)).map(id => ({ id, manual: false })),
			]
		: all;
	const tests = Object.entries(touched(model).repos).flatMap(([key, repo]) =>
		repo.projectFiles
			.filter(isTestFile)
			.filter(f => existsSync(join(model.root, f)))
			.map(f => ({ file: f, text: addedText(model.repos[key].path, join(model.root, f)) }))
	);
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
	return {
		ok: missing.length === 0,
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
	if (!result.ok) {
		lines.push('The reviewer checks if another test checks the criteria without a named test.');
	}
	return lines.join('\n');
}

// The COVERAGE text: in a tests-first run the red step proved the criteria, so the ID-text match is
// not used.
export function coverageReport(model, planText, red, only) {
	if (!red) return renderCoverage(coverage(model, planText, only));
	return [
		`COVERAGE: the red step proved the criteria (RED: ${red.status})`,
		...(red.criteria ?? []).map(c => `- ${c.id}: ${c.note}`),
	].join('\n');
}
