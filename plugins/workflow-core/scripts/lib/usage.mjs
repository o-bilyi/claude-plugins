import { readFileSync } from 'node:fs';

const isPrompt = entry =>
	entry.type === 'user' &&
	(typeof entry.message?.content === 'string' ||
		!entry.message?.content?.some?.(b => b.type === 'tool_result'));

// The parsed entries of a transcript, one for each line that is not empty.
const readEntries = file =>
	readFileSync(file, 'utf8')
		.split('\n')
		.filter(line => line.trim())
		.map(line => ({ line, entry: JSON.parse(line) }));

// The usage of each assistant message, once for each `message.id`.
const usageOf = rows => {
	const byId = new Map();
	for (const { line, entry } of rows) {
		const usage = entry.message?.usage;
		if (entry.type === 'assistant' && usage) byId.set(entry.message.id ?? line, usage);
	}
	return [...byId.values()];
};

// The usage of each assistant message of a transcript, once for each `message.id`.
export const usageEntries = file => usageOf(readEntries(file));

// The tokens (without the cache reads), the cache reads and the active seconds of a subagent
// transcript, or null when it has no usage. The usage counts once for each `message.id`. A turn
// starts at a prompt and ends at the last entry before the next prompt, so the time that an agent
// waits for a message does not count.
export function agentUsage(file) {
	let seconds = 0;
	let start = null;
	let last = null;
	const endTurn = () => {
		if (start !== null && last !== null) seconds += (last - start) / 1000;
	};
	const rows = readEntries(file);
	for (const { entry } of rows) {
		// Claude Code writes a queued command again, with its old time.
		if (entry.attachment?.type === 'queued_command') continue;
		const at = Date.parse(entry.timestamp);
		if (!Number.isNaN(at)) {
			if (isPrompt(entry)) {
				endTurn();
				start = at;
			}
			last = at;
		}
	}
	endTurn();
	const entries = usageOf(rows);
	if (!entries.length) return null;
	let tokens = 0;
	let output = 0;
	let cacheRead = 0;
	for (const u of entries) {
		output += u.output_tokens ?? 0;
		cacheRead += u.cache_read_input_tokens ?? 0;
		tokens += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.output_tokens ?? 0);
	}
	return { seconds: Math.round(seconds), tokens, output, cacheRead };
}
