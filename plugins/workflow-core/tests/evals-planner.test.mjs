import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig, normalizeConfig } from '../scripts/lib/config.mjs';
import { buildModel } from '../scripts/lib/model.mjs';
import { checkPlan } from '../scripts/lib/plan.mjs';

const CASES = join(dirname(fileURLToPath(import.meta.url)), '..', 'evals', 'planner', 'cases');
const cases = readdirSync(CASES);
const copies = [];

after(() => copies.forEach(dir => rmSync(dir, { recursive: true, force: true })));

test('E1: each planner case repo has a workflow config', () => {
	const missing = cases.filter(
		name => !existsSync(join(CASES, name, 'repo', '.claude', 'workflow.config.json'))
	);
	assert.deepEqual(
		missing.map(name => `${name} has no .claude/workflow.config.json`),
		[]
	);
});

test('E2: plan check does not flag the config a reference plan names', () => {
	for (const name of cases) {
		// Like the grader: a copy outside the git repo, so a tracked file of another case does not count.
		const repo = mkdtempSync(join(tmpdir(), 'planner-case-'));
		copies.push(repo);
		cpSync(join(CASES, name, 'repo'), repo, { recursive: true });
		const reference = readFileSync(join(CASES, name, 'reference-output.md'), 'utf8').replace(
			'## Execution',
			'- `wc.mjs` read `.claude/workflow.config.json`.\n\n## Execution'
		);
		const config = loadConfig(repo) ?? normalizeConfig({ version: 1, app: { checks: [] } });
		const result = checkPlan(buildModel(repo, config), reference);
		const flagged = result.problems.filter(p => p.includes('.claude/workflow.config.json'));
		assert.deepEqual(flagged, [], name);
	}
});

test('A9: the step 0 pattern of each planner case matches agents/planner.md and its reference output', () => {
	const planner = readFileSync(join(CASES, '..', '..', '..', 'agents', 'planner.md'), 'utf8');
	for (const name of cases) {
		const { graders } = JSON.parse(readFileSync(join(CASES, name, 'case.json'), 'utf8'));
		const { pattern } = graders.find(g => g.pattern?.includes('step 0'));
		const re = new RegExp(pattern, 'i');
		assert.match(planner, re, `${name}: pattern does not match agents/planner.md`);
		const reference = readFileSync(join(CASES, name, 'reference-output.md'), 'utf8');
		assert.match(reference, re, `${name}: pattern does not match reference-output.md`);
	}
});
