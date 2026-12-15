#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { findRoot, loadConfig } from './lib/config.mjs';
import { git } from './lib/git.mjs';
import { buildModel } from './lib/model.mjs';
import {
	progress,
	progressFile,
	projectState,
	readPlan,
	readRun,
	repoBranches,
} from './lib/runstate.mjs';
import { touched } from './lib/touched.mjs';

const WC = fileURLToPath(new URL('./wc.mjs', import.meta.url));

function main() {
	const root = findRoot();
	let config;
	try {
		config = loadConfig(root);
	} catch (err) {
		console.log(`workflow-core: ${err.message.split('\n')[0]} Run wc.mjs doctor for details.`);
		return;
	}
	if (!config) return;

	const model = buildModel(root, config);
	const result = touched(model);
	for (const [key, repo] of Object.entries(model.repos)) {
		const branch = git(repo.path, ['branch', '--show-current'])?.trim() || '(detached)';
		const changed = result.repos[key].entries.length;
		console.log(`${key}: branch=${branch} changed=${changed}`);
	}
	const run = readRun(projectState(model));
	if (run.phase && run.phase !== 'done') {
		const round = run.round === undefined ? '' : ` round=${run.round}`;
		const plan = run.plan ? ` plan=${run.plan}` : '';
		const dir = projectState(model);
		const steps = progress(run, readPlan(dir));
		const done = steps.all.length
			? ` steps=${steps.done.length}/${steps.all.length}${steps.next ? ` next=${steps.next}` : ''}`
			: '';
		const item = run.item ? ` item=${run.item}` : '';
		const now = repoBranches(model);
		const other = Object.entries(run.branches ?? {}).filter(
			([key, b]) => now[key] && now[key] !== b
		);
		const where = other.length
			? ` on another branch (${other.map(([key, b]) => `${key}: ${b}`).join(', ')})`
			: '';
		console.log(
			`workflow run in progress${where}: mode=${run.mode ?? '?'}${run.kind === 'bug' ? ' kind=bug' : ''} phase=${run.phase}${round}${plan}${done}${item} (to continue, use \`workflow-core:feature-workflow\` step 3: run \`node "${WC}" next\`; or run wc.mjs state clear; ledger ${progressFile(dir)})`
		);
	}
}

try {
	main();
} catch {
	// Session start must never fail.
}
