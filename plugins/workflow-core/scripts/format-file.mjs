#!/usr/bin/env node
import { loadConfig } from './lib/config.mjs';
import { formatFiles } from './lib/format.mjs';

function readStdin() {
	return new Promise(done => {
		if (process.stdin.isTTY) return done('');
		const chunks = [];
		process.stdin.on('data', chunk => chunks.push(chunk));
		process.stdin.on('end', () => done(Buffer.concat(chunks).toString('utf8')));
	});
}

try {
	const root = process.env.CLAUDE_PROJECT_DIR;
	if (root) {
		const payload = JSON.parse((await readStdin()) || '{}');
		const config = loadConfig(root);
		if (config) formatFiles(root, config, [payload?.tool_input?.file_path]);
	}
} catch {
	// A failed format must never block an edit.
}
