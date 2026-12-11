import { readFileSync } from 'node:fs';

const isPrompt = entry =>
	entry.type === 'user' &&
	(typeof entry.message?.content === 'string' ||
		!entry.message?.content?.some?.(b => b.type === 'tool_result'));

// The tokens (without the cache reads), the cache reads and the active seconds of a subagent
// transcript, or null when it has no usage. The usage counts once for each `message.id`. A turn
// starts at a prompt and ends at the last entry before the next prompt, so the time that an agent
// waits for a message does not count.
export function agentUsage(file) {
	const byId = new Map();
	let seconds = 0;
	let start = null;
	let last = null;
	const endTurn = () => {
		if (start !== null && last !== null) seconds += (last - start) / 1000;
	};
	for (const line of readFileSync(file, 'utf8').split('\n')) {
		if (!line.trim()) continue;
		const entry = JSON.parse(line);
		const at = Date.parse(entry.timestamp);
		if (!Number.isNaN(at)) {
			if (isPrompt(entry)) {
				endTurn();
				start = at;
			}
			last = at;
		}
		const usage = entry.message?.usage;
		if (entry.type === 'assistant' && usage) byId.set(entry.message.id ?? line, usage);
	}
	endTurn();
	if (!byId.size) return null;
	let tokens = 0;
	let output = 0;
	let cacheRead = 0;
	for (const u of byId.values()) {
		output += u.output_tokens ?? 0;
		cacheRead += u.cache_read_input_tokens ?? 0;
		tokens += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
	}
	return { seconds: Math.round(seconds), tokens, output, cacheRead };
}
