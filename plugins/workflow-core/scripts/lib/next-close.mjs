import { readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { isTestFile } from './coverage.mjs';
import { itemsOf } from './items.mjs';
import {
	collectSignals,
	LESSONS_FILE,
	MAX_LESSONS,
	MAX_OPS,
	parseLessonOps,
	readLessons,
	tagOf,
	validateLessons,
	WAITING_FILE,
	writeLessons,
	writeWaiting,
} from './lessons.mjs';
import { ask, sendAgent, show } from './next-actions.mjs';
import { criteria, testsFirst } from './plan.mjs';
import { fill } from './prompts.mjs';
import { pathOf, unitOf } from './red.mjs';
import { diffSince } from './replay.mjs';
import { buildReport } from './report.mjs';
import {
	addEvent,
	clearBuilds,
	metricsFile,
	outerName,
	readMetrics,
	requestsOf,
	writeRun,
} from './runstate.mjs';
import { diffstat } from './scope.mjs';
import {
	applySpec,
	fallbackSpec,
	parseSpec,
	parseSpecOps,
	readSpec,
	specDelta,
	testExists,
	testOf,
	validateSpecOps,
	writeSpec,
} from './spec.mjs';
import { dropChanged } from './step-files.mjs';
import { touched } from './touched.mjs';

// The run ends here with its result. `buildReport` records the metrics, and the phase becomes `done`.
export function toReport(c, run, result) {
	delete run.ask;
	dropChanged(c.model, run);
	Object.assign(run, { phase: 'report', result });
	writeRun(c.dir, run);
	return closeRun(c, run);
}

// The spec stage and the learn stage run once each before the report. The spec stage needs a PASS run with
// red. The learn stage needs signals: no signals, no curator.
function closeRun(c, run) {
	if (!run.closed?.spec) {
		return run.results?.['curator-spec'] ? afterSpec(c, run) : startSpec(c, run);
	}
	if (run.closed?.learn) return showReport(c, run);
	return run.results?.['curator-learn'] ? afterLearn(c, run) : startLearn(c, run);
}

const closeSpec = run => {
	run.closed = { ...run.closed, spec: true };
	delete run.specPending;
};

const closeLearn = run => {
	run.closed = { ...run.closed, learn: true };
	delete run.proposals;
};

// The criteria of the run that have a test: `{ id, text, file, title }`. The test of a criterion is
// searched in the test files that its command names (first the added lines, then the whole text), and
// then in the added lines of the touched test files. The command and unit are the ones of its item.
export function testsOf(model, planText, run) {
	const first = testsFirst(planText);
	const items = itemsOf(planText);
	const { repo } = unitOf(model, first.unit);
	const repoPath = model.repos[repo].path;
	const sourcesOf = (paths, read) =>
		paths.flatMap(path => {
			const file = relative(repoPath, path);
			if (file.startsWith('..') || !statSync(path, { throwIfNoEntry: false })?.isFile()) return [];
			return [{ file, text: read(path) }];
		});
	const reference = run.reference?.[repo] ?? 'HEAD';
	// The added lines of the diff since the run start. A new file counts whole.
	const added = path =>
		diffSince(repoPath, reference, [relative(repoPath, path)])
			.split('\n')
			.filter(line => line.startsWith('+') && !line.startsWith('+++'))
			.map(line => line.slice(1))
			.join('\n');
	const touchedTests = sourcesOf(
		run.red.files.map(entry => join(model.root, pathOf(entry))),
		added
	);
	return criteria(planText).flatMap(x => {
		if (x.manual) return [];
		const item = items.find(i => i.criteria.includes(x.id));
		const unit = unitOf(model, item?.unit ?? first.unit);
		const named = (item?.command ?? first.command)
			.split(/\s+/)
			.map(word => word.replace(/["'`]/g, ''))
			.filter(isTestFile)
			.map(word => resolve(unit.path, word));
		const sources = [
			...sourcesOf(named, added),
			...sourcesOf(named, path => readFileSync(path, 'utf8')),
			...touchedTests,
		];
		const test = testOf(sources, x.id);
		return test ? [{ id: x.id, text: x.text, ...test }] : [];
	});
}

// The files and the facts of the spec of this run: the repo and unit of the Tests first part, the entries
// of the file, and the delta of the criteria of this run against them.
function specState(c, run) {
	const unit = unitOf(c.model, testsFirst(c.plan).unit);
	const repoPath = c.model.repos[unit.repo].path;
	const found = testsOf(c.model, c.plan, run);
	const entries = parseSpec(readSpec(repoPath, unit.name));
	const delta = specDelta(entries, found, e => testExists(repoPath, e));
	const meta = { runId: run.id, date: new Date().toISOString().slice(0, 10) };
	return { unit: unit.name, repoPath, entries, delta, meta };
}

export function startSpec(c, run) {
	if (run.result !== 'PASS' || !run.red || !testsFirst(c.plan)) {
		closeSpec(run);
		return closeRun(c, run);
	}
	const { unit, repoPath, entries, delta, meta } = specState(c, run);
	if (!delta.changed.length && !delta.stale.length && !delta.overlap.length) {
		if (delta.new.length) writeSpec(repoPath, unit, applySpec(entries, delta, [], meta).entries);
		return finishSpec(c, run, delta.new.length ? unit : null, repoPath);
	}
	const line = (e, why) => `- ${e.sid} ${e.title} (${e.file} › "${e.test}"): ${why}`;
	return sendAgent(c, run, {
		agent: 'curator',
		name: 'curator-spec',
		stage: 'spec',
		why: 'the spec has entries that the run puts in doubt: the curator proposes ops',
		prompt: r =>
			fill('curator-spec', {
				name: outerName(r, 'curator-spec'),
				unit,
				file: `docs/specs/${unit}.md`,
				fresh:
					delta.new.map(f => `- ${f.id} ${f.text} (${f.file} › "${f.title}")`).join('\n') || 'none',
				candidates: [
					...delta.changed.map(e => line(e, `the criterion ${e.id} has other text`)),
					...delta.stale.map(e => line(e, 'the test is gone')),
					...delta.overlap.map(e => line(e, 'overlaps a new test')),
				].join('\n'),
			}),
	});
}

// The spec file is written (`written` is its unit, or null): the stage is done, and the files it wrote are
// kept in the run.
function finishSpec(c, run, written, repoPath) {
	if (written) {
		const file = relative(c.model.root, join(repoPath, 'docs', 'specs', `${written}.md`));
		run.closed = { ...run.closed, files: [...(run.closed?.files ?? []), file] };
	}
	closeSpec(run);
	writeRun(c.dir, run);
	return closeRun(c, run);
}

// The curator gave its ops. Valid ops: the new entries and the rewords are written, and the drops go to
// the user. Invalid ops: the fallback adds the new entries and marks the doubtful ones.
function afterSpec(c, run) {
	const { unit, repoPath, entries, delta, meta } = specState(c, run);
	const ops = parseSpecOps(run.results['curator-spec'].ops);
	const problems = validateSpecOps(ops, delta, entries);
	if (problems.length) {
		addEvent(run, 'spec', `ops not valid, fallback: ${problems.join('; ')}`);
		writeSpec(repoPath, unit, fallbackSpec(entries, delta, meta));
		return finishSpec(c, run, unit, repoPath);
	}
	const applied = applySpec(entries, delta, ops, meta);
	writeSpec(repoPath, unit, applied.entries);
	if (!applied.pending.length) return finishSpec(c, run, unit, repoPath);
	run.specPending = { unit, repoPath, drops: applied.pending };
	return ask(
		c,
		run,
		'spec',
		[
			'The spec file of the unit lists the behaviors that the tests of past runs prove, one entry for each criterion.',
			'The curator proposes to drop these spec entries. Which do you drop? Answer with the S-IDs, or "none".',
			...applied.pending.map(p => `${p.sid}: ${p.text}`),
		].join('\n'),
		'only the drops that the user approves are applied'
	);
}

export function startLearn(c, run) {
	const signals = collectSignals(
		run,
		readMetrics(metricsFile(c.model)),
		c.plan,
		diffstat(c.model, touched(c.model))
	);
	if (!signals.length) {
		closeLearn(run);
		writeRun(c.dir, run);
		return showReport(c, run);
	}
	const lessons = readLessons(c.model.root);
	return sendAgent(c, run, {
		agent: 'curator',
		name: 'curator-learn',
		stage: 'learn',
		why: 'the run has signals: the curator proposes lessons',
		prompt: r =>
			fill('curator-learn', {
				name: outerName(r, 'curator-learn'),
				signals: signals.map(s => `- [${s.kind}] ${s.text}`).join('\n'),
				count: lessons.length,
				lessons: lessons.join('\n') || 'none',
				waiting: readLessons(c.model.root, WAITING_FILE).join('\n') || 'none',
				cap: MAX_LESSONS,
				maxOps: MAX_OPS,
				units: Object.keys(c.model.units).join(', '),
			}),
	});
}

// The curator gave its ops: the valid ones go to the user as L1, L2, ... and only the approved ones are
// written. A lesson over the cap goes to the waiting file with no question. An op that is not valid is
// dropped, with one event in the run.
function afterLearn(c, run) {
	const ops = parseLessonOps(run.results['curator-learn'].ops);
	const { valid, invalid, refused } = validateLessons(ops, c.model, readLessons(c.model.root));
	if (invalid.length) addEvent(run, 'learn', `dropped: ${invalid.join('; ')}`);
	const waiting = writeWaiting(c.model.root, refused, run.id);
	if (waiting.length) {
		run.closed = {
			...run.closed,
			files: [...(run.closed?.files ?? []), WAITING_FILE],
			waiting: waiting.map(p => `[${tagOf(p)}] ${p.text}`),
		};
	}
	if (!valid.length) {
		closeLearn(run);
		writeRun(c.dir, run);
		return showReport(c, run);
	}
	run.proposals = valid.map((op, n) => ({ ...op, id: `L${n + 1}` }));
	const lines = run.proposals.map(p =>
		p.kind === 'lesson' ? `${p.id} [${tagOf(p)}] ${p.text}` : `${p.id} ${p.path}: ${p.text}`
	);
	return ask(
		c,
		run,
		'lessons',
		[
			'The curator proposes these lessons. Which do you keep? Answer with the IDs, or "none".',
			...lines,
		].join('\n'),
		'only the lessons that the user approves are written'
	);
}

function showReport(c, run) {
	clearBuilds(c.dir);
	const { result } = run;
	const requests = requestsOf(run);
	const replanned = (run.items ?? []).filter(i => i.replanned).map(i => i.id);
	const userWork = requests.length
		? `\n\nUser requests (do each one now, after you show the report):\n${requests.map(r => `- ${r}`).join('\n')}`
		: '';
	const planWork = replanned.length
		? `\n\nCorrect the plan file for these items: ${replanned.join(', ')}. Include their known limits and counts.`
		: '';
	return show(
		'report',
		{ RESULT: result },
		'the run is finished',
		`${buildReport(c, run, result)}\n\nShow this report to the user as it is, with the path of the details. Do not commit, push or open PRs. Tell the user about /workflow-core:commit, /workflow-core:pr and /workflow-core:docs.${userWork}${planWork}`
	);
}

// The user answers the spec ask: only the proposed drops whose S-IDs are in the words are applied.
export function answerSpec(c, run, words) {
	const { unit, repoPath, drops } = run.specPending;
	const ids = (words.match(/\bS\d+\b/g) ?? []).filter(id => drops.some(d => d.sid === id));
	const entries = parseSpec(readSpec(repoPath, unit));
	writeSpec(
		repoPath,
		unit,
		entries.filter(e => !ids.includes(e.sid))
	);
	return finishSpec(c, run, unit, repoPath);
}

// The user answers the lessons ask: only the proposals whose IDs are in the words are written.
export function answerLessons(c, run, words) {
	const ids = words.match(/\bL\d+\b/g) ?? [];
	const approved = run.proposals.filter(p => ids.includes(p.id));
	writeLessons(c.model.root, approved, run.id);
	run.closed = {
		...run.closed,
		files: [
			...(run.closed?.files ?? []),
			...approved.map(p => (p.kind === 'lesson' ? LESSONS_FILE : p.path)),
		],
		lessons: approved.map(p =>
			p.kind === 'lesson' ? `[${tagOf(p)}] ${p.text}` : `${p.path}: ${p.text}`
		),
	};
	closeLearn(run);
	return toReport(c, run, run.result);
}
