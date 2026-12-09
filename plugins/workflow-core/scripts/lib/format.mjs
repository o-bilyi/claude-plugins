import { spawnSync } from 'node:child_process';
import { formatFor } from './model.mjs';
import { missingTool, shellQuote } from './shell.mjs';

// Runs the formatter of each file. The files with the same command and directory share one call.
export function formatFiles(root, config, files) {
	const groups = new Map();
	for (const file of files) {
		const target = formatFor(root, config, file);
		if (!target || missingTool(target.command, target.cwd)) continue;
		const key = JSON.stringify([target.command, target.cwd]);
		if (!groups.has(key)) groups.set(key, { ...target, files: [] });
		groups.get(key).files.push(target.file);
	}
	for (const { command, cwd, files: group } of groups.values()) {
		spawnSync('sh', ['-c', `${command} ${group.map(shellQuote).join(' ')}`], {
			cwd,
			stdio: 'ignore',
		});
	}
}
