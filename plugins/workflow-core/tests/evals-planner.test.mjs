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

test('A1: each planner case repo has a workflow config', () => {
	const missing = cases.filter(
		name => !existsSync(join(CASES, name, 'repo', '.claude', 'workflow.config.json'))
	);
	assert.deepEqual(
		missing.map(name => `${name} has no .claude/workflow.config.json`),
		[]
	);
});

test('A2: plan check does not flag the config a reference plan names', () => {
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
