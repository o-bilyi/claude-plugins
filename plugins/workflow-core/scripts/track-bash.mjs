#!/usr/bin/env node
// PreToolUse and PostToolUse hook for Bash: `track-bash.mjs pre` keeps a snapshot of the working
// tree, `track-bash.mjs post` records the files that the command changed as edits of the session.
// Thus the Stop hook also checks the changes of `sed -i`, `git mv` and codemods.
import { join } from 'node:path';
import { findRoot, loadConfig } from './lib/config.mjs';
import { formatFiles } from './lib/format.mjs';
import { buildModel } from './lib/model.mjs';
import { isReadOnlyCommand, recordBashChanges, saveBashSnapshot } from './lib/session.mjs';

function readStdin() {
	return new Promise(done => {
		if (process.stdin.isTTY) return done('');
		const chunks = [];
		process.stdin.on('data', chunk => chunks.push(chunk));
		process.stdin.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
	});
}

try {
	const phase = process.argv[2];
	const payload = JSON.parse((await readStdin()) || '{}') ?? {};
	const { session_id: id, tool_use_id: toolId } = payload;
	if (id && toolId && !(phase === 'pre' && isReadOnlyCommand(payload.tool_input?.command))) {
		const root = findRoot();
		const config = loadConfig(root);
		if (config) {
			const model = buildModel(root, config);
			if (phase === 'pre') saveBashSnapshot(model, id, toolId);
			else if (phase === 'post') {
				const changed = recordBashChanges(model, id, toolId);
				const files = Object.entries(changed).flatMap(([key, paths]) =>
					paths.map(path => join(model.repos[key].path, path))
				);
				formatFiles(root, config, files);
			}
		}
	}
} catch {
	// Tracking must never block a command.
}
