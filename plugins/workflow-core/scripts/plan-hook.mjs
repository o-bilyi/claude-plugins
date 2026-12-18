#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRoot, loadConfig, UnsupportedVersionError } from './lib/config.mjs';
import { buildModel } from './lib/model.mjs';
import { checkPlan, PLAN_TEMPLATE } from './lib/plan.mjs';
import { projectState } from './lib/runstate.mjs';
import { readStdin } from './lib/stdin.mjs';

// ExitPlanMode: a plan that fails the plan check is denied one time for each plan text, so that the
// planner can add the missing parts. The same plan on the second call passes.
async function main() {
	const payload = JSON.parse((await readStdin()) || '{}') ?? {};
	const plan = payload.tool_input?.plan;
	if (payload.hook_event_name !== 'PreToolUse' || typeof plan !== 'string') return;

	let config;
	const root = findRoot();
	try {
		config = loadConfig(root);
	} catch (err) {
		if (err instanceof UnsupportedVersionError) return;
		throw err;
	}
	if (!config) return;
	const model = buildModel(root, config);
	const result = checkPlan(model, plan, { config });
	if (result.ok) return;

	const dir = projectState(model);
	const file = join(dir, 'plan-denied');
	const sha = createHash('sha1').update(plan).digest('hex');
	if (existsSync(file) && readFileSync(file, 'utf8') === sha) return;
	mkdirSync(dir, { recursive: true });
	writeFileSync(file, sha);
	console.log(
		JSON.stringify({
			hookSpecificOutput: {
				hookEventName: 'PreToolUse',
				permissionDecision: 'deny',
				permissionDecisionReason: [
					'The plan misses parts that the workflow needs:',
					...result.problems.map(p => `- ${p}`),
					`Load the skill workflow-core:feature-workflow, and use the template ${PLAN_TEMPLATE}.`,
					'Fix the plan and call ExitPlanMode again. A second call with the same plan passes.',
				].join('\n'),
			},
		})
	);
}

// A hook error never blocks plan mode.
main().catch(err => process.stderr.write(`${err.message}\n`));
