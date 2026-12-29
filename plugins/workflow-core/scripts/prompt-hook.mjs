#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findRoot, loadConfig, UnsupportedVersionError } from './lib/config.mjs';
import { buildModel } from './lib/model.mjs';
import { PLAN_TEMPLATE } from './lib/plan.mjs';
import { projectState } from './lib/runstate.mjs';
import { readStdin } from './lib/stdin.mjs';

// UserPromptSubmit in plan mode: one time for each session, names the workflow skill and the plan
// template, so that the planner has them before it writes the plan.
async function main() {
	const payload = JSON.parse((await readStdin()) || '{}') ?? {};
	if (payload.permission_mode !== 'plan') return;

	let config;
	const root = findRoot();
	try {
		config = loadConfig(root);
	} catch (err) {
		if (err instanceof UnsupportedVersionError) return;
		throw err;
	}
	if (!config) return;

	const dir = projectState(buildModel(root, config));
	const file = join(dir, 'plan-hint');
	if (existsSync(file) && readFileSync(file, 'utf8') === payload.session_id) return;
	mkdirSync(dir, { recursive: true });
	writeFileSync(file, payload.session_id);
	console.log(
		JSON.stringify({
			hookSpecificOutput: {
				hookEventName: 'UserPromptSubmit',
				additionalContext: `If this prompt asks for a change, load the skill workflow-core:feature-workflow before you write the plan, and use the template ${PLAN_TEMPLATE}.`,
			},
		})
	);
}

// A hook error never blocks the prompt.
main().catch(err => process.stderr.write(`${err.message}\n`));
