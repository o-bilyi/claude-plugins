#!/usr/bin/env node
import { loadConfig } from './lib/config.mjs';
import { formatFiles } from './lib/format.mjs';
import { readStdin } from './lib/stdin.mjs';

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
