import { agentModel } from './config.mjs';
import { coverageReport } from './coverage.mjs';
import { duplicates, unusedExports } from './duplicates.mjs';
import { currentItem, itemRecord, promptLine, showAgents, WC } from './next-actions.mjs';
import { fill } from './prompts.mjs';
import {
	addEvent,
	itemFile,
	outerName,
	planPath,
	readRun,
	switchMode,
	writeRun,
} from './runstate.mjs';
import { matchedReviewers, renderScope, scope } from './scope.mjs';
import { newTestFolders } from './test-folders.mjs';
import { touched } from './touched.mjs';

// The `## Failures` lines tagged pre-existing in the last tester result of the run.
function preExistingLines(run) {
	const last = Object.values(run.results ?? {})
		.filter(r => r.kind === 'tester')
		.sort((a, b) => a.at.localeCompare(b.at))
		.at(-1);
	return (last?.failures ?? []).filter(f => f.tag === 'pre-existing').map(f => f.line);
}

function renderFacts({ duplicates: dups, unusedExports: unused, testFolders = [] }) {
	const lines = [
		...dups.map(
			d => `- duplicate: ${d.name} (${d.path}:${d.line}) has the same body as ${d.other}`
		),
		...unused.map(
			u => `- unused export: ${u.name} (${u.path}:${u.line}) is named in no other file`
		),
		...testFolders.map(
			t =>
				`- new test folder: ${t.file} is in the folder ${t.folder}, which has no tracked test file; the unit has tests in ${t.unitFolders.join(', ') || 'no folder'}`
		),
	];
	if (!lines.length) return 'The script found no duplicate function bodies and no unused exports.';
	return `The script found these facts about the change. It already reports each duplicate as a blocking finding: do not list the duplicates again. Judge each unused export and each new test folder.\n${lines.join('\n')}`;
}

// What the reviewer reads first: the plan, or in an item run the item file and the diff since the start
// of the item.
function reviewRead(c, run) {
	const item = itemRecord(run);
	if (!item) {
		return `The plan file is \`${planPath(c.dir)}\`. Read it first: it is the plan of the run.`;
	}
	const diffs = Object.entries(item.start ?? {})
		.filter(([, sha]) => sha)
		.map(([key, sha]) => `- \`git -C ${c.model.repos[key].path} diff ${sha}\``);
	return [
		`The item file is \`${itemFile(c.dir, item)}\`. Read it first: it is the item that you review.`,
		'Review the change of this item only: the diff since the start of the item. A new file is not in that diff: find it with `git status --short`.',
		...diffs,
	].join('\n');
}

// The reviewers of the pass: `reviewer`, and in full mode each matched reviewer of the config. A name
// that repeats gets a number, so that `result` can tell the agents apart.
function reviewerBlocks(c, run) {
	const changed = touched(c.model);
	const found = scope(c.model, changed, c.plan, { mode: run.mode });
	if (found.quickExceeded) switchMode(c.dir, 'full');
	const current = readRun(c.dir);
	const agents = [
		'workflow-core:reviewer',
		...(current.mode === 'full' ? matchedReviewers(c.model, c.config).map(r => r.agent) : []),
	];
	const names = [];
	for (const agent of agents) {
		const base = agent.slice(agent.lastIndexOf(':') + 1);
		let name = base;
		for (let n = 2; names.includes(name); n++) name = `${base}-${n}`;
		names.push(name);
	}
	const preExisting = preExistingLines(current);
	const facts = {
		duplicates: duplicates(c.model, changed),
		unusedExports: unusedExports(c.model, changed),
		testFolders: newTestFolders(c.model, changed, 'HEAD'),
	};
	const blocks = agents.map((agent, n) => ({
		name: names[n],
		text: [
			`AGENT: ${agent}`,
			`NAME: ${outerName(current, names[n], 1)}`,
			...(agentModel(c.config, agent) ? [`MODEL: ${agentModel(c.config, agent)}`] : []),
			'PROMPT:',
			promptLine(
				c,
				current,
				names[n],
				fill('reviewer', {
					name: outerName(current, names[n], 1),
					wc: WC,
					read: reviewRead(c, current),
					scopeReport: renderScope(found),
					coverageReport: coverageReport(
						c.model,
						c.plan,
						current.red,
						currentItem(c, current)?.criteria
					),
					facts: renderFacts(facts),
					preExisting: preExisting.length ? preExisting.join('\n') : 'none',
				}),
				outerName(current, names[n], 1)
			),
		].join('\n'),
	}));
	return { current, names, blocks, facts };
}

export function startReview(c, run) {
	const { current, names, blocks, facts } = reviewerBlocks(c, run);
	Object.assign(current, {
		facts,
		stage: 'review',
		awaiting: names,
		reviewers: names,
		reviewerBlocks: blocks,
		message: undefined,
	});
	for (const name of names) addEvent(current, 'agent', name);
	writeRun(c.dir, current);
	return showAgents(blocks, 'the checks are done: the reviewers read the change');
}

// The reviewers that gave no result start again.
export function startLostReviewers(c, run) {
	const lost = run.reviewerBlocks.filter(b => run.awaiting.includes(b.name));
	// A restart keeps the name of the lost agent: it is not a new start.
	for (const { name } of lost) addEvent(run, 'restart', name);
	writeRun(c.dir, run);
	return showAgents(lost, 'an agent is lost: a new agent gets its start prompt');
}

export const lastFindings = run => (run.findings ?? []).filter(f => f.pass === run.pass);

export const findingLines = found =>
	found.map(f => `- ${f.id} [${f.category}] ${f.path} — ${f.summary}`).join('\n');
