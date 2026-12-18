import { dirname, join, relative } from 'node:path';
import { isTestFile } from './coverage.mjs';
import { gitList } from './git.mjs';

// Each changed test file in a folder that has no tracked test file at `reference`:
// `{ file, folder, unitFolders }`. `unitFolders` are the test folders of the unit of the file. All paths
// are relative to the project root.
export function newTestFolders(model, changed, reference) {
	return Object.entries(changed.repos).flatMap(([key, result]) => {
		const repo = model.repos[key];
		const tracked = gitList(repo.path, ['ls-tree', '-r', '--name-only', reference])
			.filter(isTestFile)
			.map(f => relative(model.root, join(repo.path, f)));
		const folders = new Set(tracked.map(dirname));
		return result.projectFiles
			.filter(file => isTestFile(file) && !folders.has(dirname(file)))
			.map(file => {
				const prefix = repo.units
					.map(name => relative(model.root, model.units[name].path))
					.filter(dir => !dir || file.startsWith(`${dir}/`))
					.sort((x, y) => y.length - x.length)[0];
				const unitFolders = [...folders].filter(f => !prefix || f.startsWith(`${prefix}/`));
				return { file, folder: dirname(file), unitFolders };
			});
	});
}
