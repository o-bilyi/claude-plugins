import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { parseOutput } from './parsers.mjs';
import { withCopy } from './replay.mjs';
import { runCommand, safeName } from './run.mjs';

// The version of the cache entries: an entry of another version is run again.
const FORMAT = 2;

// The cached entry, or null when the file is missing or not valid JSON (a broken file is run again).
function readCache(file) {
	if (!existsSync(file)) return null;
	try {
		return JSON.parse(readFileSync(file, 'utf8'));
	} catch {
		return null;
	}
}

// The error counts of a parser check at `commit`: the cached ones when the format, the commit and the
// command match, else the output of `command` in a copy at `commit`. `null` when the copy fails or the
// output does not parse. Nothing is cached then.
export async function referenceCounts(repo, unitName, check, command, cwd, commit) {
	const file = join(repo.state, 'reference', safeName(unitName), `${safeName(check.name)}.json`);
	const cached = readCache(file);
	if (cached?.format === FORMAT && cached.commit === commit && cached.command === command)
		return new Map(cached.counts);
	let counts;
	try {
		counts = await withCopy(repo.path, commit, [], async copy => {
			const dir = join(copy, relative(repo.path, cwd));
			const parsed = parseOutput(check.parser, await runCommand(command, dir), dir);
			return parsed.ok ? parsed.counts : null;
		});
	} catch {
		return null;
	}
	if (!counts) return null;
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, JSON.stringify({ format: FORMAT, commit, command, counts: [...counts] }));
	return counts;
}
