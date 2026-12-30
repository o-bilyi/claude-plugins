#!/usr/bin/env node
import { agentName, apiError, handbackReport, metaName } from './lib/agent-hook.mjs';
import { findRoot, loadConfig, UnsupportedVersionError } from './lib/config.mjs';
import { buildModel } from './lib/model.mjs';
import { recordResult } from './lib/result.mjs';
import {
	addPlannerUsage,
	innerName,
	outerName,
	projectState,
	readRun,
	savePlannerUsage,
	withRunLock,
	writeRun,
} from './lib/runstate.mjs';
import { agentUsage } from './lib/usage.mjs';
import { readStdin } from './lib/stdin.mjs';

function isPlanner(run, payload) {
	const meta = metaName(payload);
	return meta ? innerName(run, meta) === 'planner' : payload.agent_type === 'workflow-core:planner';
}

// Writes the tokens and the seconds of each subagent that stops while the run is open. The key is the
// meta name, else the outer name of the awaited agent, else the agent type and ID. A planner has the one
// entry `planner`, which gets only its new work.
function recordUsage(dir, run, payload) {
	const meta = metaName(payload);
	const started = (run.events ?? []).filter(e => e.type === 'agent').map(e => e.text);
	const name = agentName(run, payload, meta ? started : run.awaiting);
	const usage = payload.agent_transcript_path && agentUsage(payload.agent_transcript_path);
	if (!usage) return;
	withRunLock(dir, () => {
		const fresh = readRun(dir);
		if (isPlanner(fresh, payload)) {
			addPlannerUsage(dir, fresh, payload.agent_transcript_path, usage);
		} else {
			const key =
				meta ?? (name ? outerName(fresh, name) : `${payload.agent_type}-${payload.agent_id}`);
			fresh.agents = { ...fresh.agents, [key]: usage };
		}
		writeRun(dir, fresh);
	});
}

// The planner ends before `state start`: its usage waits in a file until the run starts.
function keepPlannerUsage(dir, run, payload) {
	const file = payload.agent_transcript_path;
	const usage = isPlanner(run, payload) && file && agentUsage(file);
	if (usage) savePlannerUsage(dir, file, usage);
}

// Records the report of an awaited agent in the run. PreToolUse on SubagentHandback checks the report
// before delivery; SubagentStop checks the last message of an agent that did not call SubagentHandback.
async function main() {
	const payload = JSON.parse((await readStdin()) || '{}') ?? {};
	const handback = payload.hook_event_name === 'PreToolUse';
	if (!handback && payload.hook_event_name !== 'SubagentStop') return;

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
	const run = readRun(dir);
	if (!run.phase || run.phase === 'done') {
		if (!handback) keepPlannerUsage(dir, run, payload);
		return;
	}
	if (!handback) recordUsage(dir, run, payload);
	const name = agentName(run, payload, run.stage === 'replan' ? ['planner'] : undefined);
	if (!name) return;

	if (!handback && handbackReport(payload.agent_transcript_path) !== null) return;
	const failed = !handback && apiError(payload.agent_transcript_path);
	if (failed) {
		withRunLock(dir, () => {
			const fresh = readRun(dir);
			fresh.apiError = { name, ...failed };
			writeRun(dir, fresh);
		});
		return;
	}
	if (!run.awaiting?.includes(name)) return;
	const text = handback ? payload.tool_input?.message : payload.last_assistant_message;
	const result = recordResult(dir, name, text ?? '');
	if (result.code === 0) {
		if (handback) {
			console.log(
				JSON.stringify({
					hookSpecificOutput: {
						hookEventName: 'PreToolUse',
						permissionDecision: 'allow',
						updatedInput: { ...payload.tool_input, message: result.summary },
					},
				})
			);
		}
		return;
	}
	if (handback) {
		console.log(
			JSON.stringify({
				hookSpecificOutput: {
					hookEventName: 'PreToolUse',
					permissionDecision: 'deny',
					permissionDecisionReason: result.message,
				},
			})
		);
	} else if (payload.stop_hook_active !== true) {
		console.log(JSON.stringify({ decision: 'block', reason: result.message }));
	}
}

// A hook error never blocks an agent: `ACTION: wait` and the manual `result` are the fallback.
main().catch(err => process.stderr.write(`${err.message}\n`));
