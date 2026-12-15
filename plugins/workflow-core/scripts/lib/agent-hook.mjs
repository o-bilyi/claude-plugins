import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { resolveName } from './result.mjs';
import { innerName } from './runstate.mjs';

// The `name` of the subagent from the meta file next to its transcript, or null.
export function metaName(payload) {
	const { agent_id: id, agent_transcript_path: file, transcript_path: session } = payload;
	if (!id) return null;
	const dir = file
		? dirname(file)
		: session && payload.session_id
			? join(dirname(session), payload.session_id, 'subagents')
			: null;
	const meta = dir && join(dir, `agent-${id}.meta.json`);
	if (!meta || !existsSync(meta)) return null;
	return JSON.parse(readFileSync(meta, 'utf8')).name ?? null;
}

// The name of the agent in `names` that the payload is, or null when it is not in `names` or the agent
// type is not enough to tell.
export function agentName(run, payload, names = run.awaiting ?? []) {
	const meta = metaName(payload);
	let name = null;
	if (meta) name = innerName(run, meta);
	else if (payload.agent_type) {
		try {
			name = resolveName(payload.agent_type, names);
		} catch {
			return null;
		}
	}
	return names.includes(name) ? name : null;
}

// The last `SubagentHandback` message of a transcript, or null when the transcript has none.
export function handbackReport(file) {
	if (!file || !existsSync(file)) return null;
	let report = null;
	for (const line of readFileSync(file, 'utf8').split('\n')) {
		if (!line.includes('SubagentHandback')) continue;
		const content = JSON.parse(line).message?.content;
		for (const block of Array.isArray(content) ? content : []) {
			if (block.type === 'tool_use' && block.name === 'SubagentHandback')
				report = block.input?.message ?? '';
		}
	}
	return report;
}

// The `error` and `apiError` of the last assistant entry of a transcript that ends in an API error, or null.
// A line that is not JSON (a cut line) is skipped.
export function apiError(file) {
	if (!file || !existsSync(file)) return null;
	const last = readFileSync(file, 'utf8')
		.split('\n')
		.filter(Boolean)
		.flatMap(line => {
			try {
				return [JSON.parse(line)];
			} catch {
				return [];
			}
		})
		.findLast(entry => entry.type === 'assistant');
	return last?.isApiErrorMessage ? { error: last.error, apiError: last.apiError } : null;
}
