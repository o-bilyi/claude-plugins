import { relative, join } from 'node:path';
import { fileExists } from './plan.mjs';
import { changedSince } from './replay.mjs';
import { asPath, inPlan } from './scope.mjs';

const pathsOf = text => [...text.matchAll(/`([^`\s]+)`/g)].map(m => asPath(m[1])).filter(Boolean);

// The paths of the `Files:` lines of `item` and of its steps that no file changed since `start` (the
// start commit of each repo; a repo that the model does not have is skipped) matches. A directory
// matches a file under it.
export function missingStepFiles(model, item, start) {
	const changed = Object.entries(start ?? {}).flatMap(([key, sha]) =>
		sha && model.repos[key]
			? changedSince(model.repos[key].path, sha).map(f =>
					relative(model.root, join(model.repos[key].path, f))
				)
			: []
	);
	const stepPaths = item.steps.flatMap(s => {
		const at = s.text.indexOf('Files:');
		return at < 0 ? [] : pathsOf(s.text.slice(at));
	});
	return [...new Set([...item.paths, ...stepPaths])].filter(
		path => !changed.some(file => inPlan(file, [path]))
	);
}

// Of the files with no change of the run, those stay that exist and that the run did not change.
export function dropChanged(model, run) {
	if (!run.noChange) return;
	const paths = run.noChange.map(e => e.path);
	const unchanged = missingStepFiles(model, { paths, steps: [] }, run.reference);
	run.noChange = run.noChange.filter(e => unchanged.includes(e.path) && fileExists(model, e.path));
}
