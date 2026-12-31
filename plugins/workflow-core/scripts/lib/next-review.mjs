import { join, relative } from 'node:path';
import { agentModel } from './config.mjs';
import { coverageReport } from './coverage.mjs';
import { duplicates, unusedExports } from './duplicates.mjs';
import {
	currentItem,
	itemRecord,
	lessonLines,
	promptLine,
	showAgents,
	WC,
} from './next-actions.mjs';
import { fill } from './prompts.mjs';
import { changedSince } from './replay.mjs';
import {
	addEvent,
	itemFile,
	outerName,
	planPath,
	readRun,
	snapshotRepos,
	switchMode,
	writeRun,
} from './runstate.mjs';
import { matchedReviewers, renderScope, scope } from './scope.mjs';
import { shellQuote } from './shell.mjs';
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

// The test files that changed after the red call, with the command for their diff since then. A later
// pass has only the ones that the fix changed.
function changedTests(c, run, { to, later, fix }) {
	const { repo, files = [] } = run.red?.testChanges ?? {};
	const listed = later && fix ? files.filter(f => fix.includes(f)) : files;
	if (!listed.length) return null;
	const { path } = c.model.repos[repo];
	const range = [run.red.commit, to[repo]].filter(Boolean).join(' ');
	const paths = listed.map(f => shellQuote(relative(path, join(c.model.root, f)))).join(' ');
	const command = `git -C ${shellQuote(path)} diff ${range} -- ${paths}`;
	return { files: listed, command, answers: run.red.agreement?.answers };
}

function renderFacts({
	duplicates: dups,
	unusedExports: unused,
	testFolders = [],
	noChange = [],
	testChanges,
}) {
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
		...noChange.map(
			e =>
				`- no change: ${e.path} is a file with no change. ${e.kept ? 'The user keeps it' : 'The reason of the implementer'}: ${e.reason}`
		),
		...(testChanges
			? [
					`- changed test: ${testChanges.files.join(', ')} changed after the red step. The diff since then: \`${testChanges.command}\``,
				]
			: []),
		...(testChanges?.answers ?? []).map(
			({ reason, words }) =>
				`- agreed test change: the user agreed to a change of a test. The reason: ${reason}. The words of the user: ${words || 'none'}`
		),
	];
	if (!lines.length) return 'The script found no duplicate function bodies and no unused exports.';
	return `The script found these facts about the change. It already reports each duplicate as a blocking finding: do not list the duplicates again. Judge each unused export, each new test folder, each file with no change and each changed test.\n${lines.join('\n')}`;
}

// The diff from the preflight snapshot does not show what was dirty before the run. The snapshot has
// these changes, and its parent is the `HEAD` of that time.
function dirtyLines(c, run) {
	if (!run.dirty?.length) return [];
	return [
		`These files were dirty before the run: ${run.dirty.join(', ')}. The diff above does not have their earlier changes.`,
		`The words of the user on these files: ${run.dirtyWords || 'none'}`,
		'Review these changes too, unless the words of the user exclude them:',
		...Object.entries(c.model.repos)
			.filter(([key]) => run.reference?.[key])
			.map(([key, repo]) => `- \`git -C ${repo.path} show ${run.reference[key]}\``),
	];
}

// What the reviewer reads first: the plan or the item file, and the diff from the commits `from` to the
// commits `to`. A later pass has only the diff of the fix. Without the commits, the plan is all, or in an
// item run the diff since the start of the item. The first pass of a run with no items also gets the files
// that were dirty before the run.
function reviewRead(c, run, { from, to, later, complete }) {
	const item = itemRecord(run);
	const head = item
		? `The item file is \`${itemFile(c.dir, item)}\`. Read it first: it is the item that you review.`
		: `The plan file is \`${planPath(c.dir)}\`. Read it first: it is the plan of the run.`;
	const diff = (key, range) => `- \`git -C ${c.model.repos[key].path} diff ${range}\``;
	if (complete) {
		const scopeLine = item ? 'Review the change of this item only. Its diff:' : 'The diff:';
		return [
			head,
			later
				? 'This is a later pass: review only the fix and what it affects. The diff of the fix:'
				: scopeLine,
			...Object.keys(c.model.repos).map(key => diff(key, `${from[key]} ${to[key]}`)),
			...(item || later ? [] : dirtyLines(c, run)),
		].join('\n');
	}
	if (!item) return [head, ...(later ? [] : dirtyLines(c, run))].join('\n');
	return [
		head,
		'Review the change of this item only: the diff since the start of the item. A new file is not in that diff: find it with `git status --short`.',
		...Object.entries(item.start ?? {})
			.filter(([, sha]) => sha)
			.map(([key, sha]) => diff(key, sha)),
	].join('\n');
}

// The commits of this pass, and the ones that it starts from: the last pass of the item, else the start
// of the item (of the run, in a run with no items). `fix` lists the files of a later pass, and `first`
// has the commits of a first pass.
function reviewCommits(c, run) {
	const to = snapshotRepos(c.model, run, 'review');
	const later = Boolean(run.reviewed) && run.reviewed.item === run.item;
	const start = itemRecord(run)?.start ?? run.reference;
	const from = later ? run.reviewed.commits : start;
	const completeFrom = commits =>
		Object.keys(c.model.repos).every(key => commits?.[key] && to[key]);
	const complete = completeFrom(from);
	const fix =
		later && complete
			? Object.entries(c.model.repos).flatMap(([key, repo]) =>
					changedSince(repo.path, from[key]).map(f => relative(c.model.root, join(repo.path, f)))
				)
			: null;
	const first = { from: start, to, later: false, complete: completeFrom(start) };
	return { from, to, later, complete, fix, first };
}

// The findings of the last pass of the item that went to the fix, without the ones that the user skipped.
export const sentToFix = run =>
	(run.findings ?? []).filter(
		f =>
			f.item === (run.item ?? null) &&
			!f.replaced &&
			!f.skipped &&
			(f.severity === 'blocking' || f.sent)
	);

// The should-fix findings of the item that are still open.
export const openFindings = run =>
	(run.findings ?? []).filter(
		f => f.item === (run.item ?? null) && f.severity === 'should-fix' && !f.replaced
	);

export const findingLines = found =>
	found.map(f => `- ${f.id} [${f.category}] ${f.path} — ${f.summary} (pass ${f.pass})`).join('\n');

const decisionLines = run =>
	(run.decisions ?? [])
		.filter(d => d.item === (run.item ?? null))
		.map(d => {
			const skipped = d.choice === 'continue' && ['finding', 'item'].includes(d.kind);
			const fate = skipped
				? 'The user skipped these findings.'
				: 'The user sent these findings to the fix. Report each one again when the fix did not solve it.';
			return `${fate}\nThe words of the user: ${d.words || 'none'}\n${d.text}`;
		})
		.join('\n');

// The reviewers of the pass: `reviewer`, and in full mode each matched reviewer of the config. A name
// that repeats gets a number, so that `result` can tell the agents apart.
function reviewerBlocks(c, run) {
	const changed = touched(c.model);
	const found = scope(c.model, changed, c.plan, { mode: run.mode });
	if (found.quickExceeded) switchMode(c.dir, 'full');
	const current = readRun(c.dir);
	const matched = files =>
		current.mode === 'full' ? matchedReviewers(c.model, c.config, files).map(r => r.agent) : [];
	const agents = ['workflow-core:reviewer', ...matched(changed.files)];
	const names = [];
	for (const agent of agents) {
		const base = agent.slice(agent.lastIndexOf(':') + 1);
		let name = base;
		for (let n = 2; names.includes(name); n++) name = `${base}-${n}`;
		names.push(name);
	}
	const commits = reviewCommits(c, current);
	const sent = sentToFix(current);
	// In the pass that changes the mode, each project reviewer reads the change for the first time.
	const switched = found.quickExceeded && commits.later;
	// A later pass keeps the general reviewer, and the reviewers that the fix concerns.
	const fixed = !switched && commits.fix && matched(commits.fix);
	const kept = agents
		.map((agent, n) => ({ agent, name: names[n] }))
		.filter(
			({ agent, name }, n) =>
				!fixed || n === 0 || fixed.includes(agent) || sent.some(f => f.reviewer === name)
		);
	const preExisting = preExistingLines(current);
	const facts = {
		duplicates: duplicates(c.model, changed),
		unusedExports: unusedExports(c.model, changed),
		testFolders: newTestFolders(c.model, changed, 'HEAD'),
		noChange: itemRecord(current)?.noChange ?? current.noChange,
		testChanges: changedTests(c, current, commits),
	};
	const read = reviewRead(c, current, commits);
	const projectRead = switched ? reviewRead(c, current, commits.first) : read;
	const blocks = kept.map(({ agent, name }) => ({
		name,
		text: [
			`AGENT: ${agent}`,
			`NAME: ${outerName(current, name, 1)}`,
			...(agentModel(c.config, agent) ? [`MODEL: ${agentModel(c.config, agent)}`] : []),
			'PROMPT:',
			promptLine(
				c,
				current,
				name,
				fill('reviewer', {
					name: outerName(current, name, 1),
					wc: WC,
					read: agent === agents[0] ? read : projectRead,
					sent: findingLines(sent) || 'none',
					open: findingLines(openFindings(current).filter(f => !f.sent)) || 'none',
					decisions: decisionLines(current) || 'none',
					lessons: lessonLines(c, currentItem(c, current), 'reviewer'),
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
				outerName(current, name, 1)
			),
		].join('\n'),
	}));
	return {
		current,
		names: kept.map(k => k.name),
		blocks,
		facts,
		reviewed: { item: current.item, commits: commits.to },
	};
}

export function startReview(c, run) {
	const { current, names, blocks, facts, reviewed } = reviewerBlocks(c, run);
	Object.assign(current, {
		facts,
		reviewed,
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
