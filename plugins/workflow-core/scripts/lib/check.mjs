import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
	MAX_LINES,
	NO_LINK,
	retagByReference,
	tagFailures,
	tagLine,
	withoutReference,
	workspacePackages,
} from './failures.mjs';
import { git } from './git.mjs';
import { compareCounts, errorPath, parseOutput } from './parsers.mjs';
import { referenceCounts } from './reference.mjs';
import { withCopy } from './replay.mjs';
import {
	buildInfoFile,
	excerpt,
	PLACEHOLDER,
	runCommand,
	safeName,
	withIncremental,
} from './run.mjs';
import { expand, hasExt, matchesAny, missingTool } from './shell.mjs';
import { renderReport, summarize } from './summary.mjs';
import { checkApplies, DIRTY_FILE, entryPath, touched, unitFiles, unitPaths } from './touched.mjs';

const compact = obj => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));

const head = repo => git(repo.path, ['rev-parse', 'HEAD'])?.trim() ?? null;

const fpFile = (repo, unit) => join(repo.state, 'checked', `${safeName(unit)}.fp`);
const UNTOUCHED_LIMIT = 200;

// The units that `name` depends on, directly or through other units.
export function dependencies(model, name, seen = new Set()) {
	for (const dep of model.units[name].dependsOn ?? []) {
		if (!seen.has(dep)) {
			seen.add(dep);
			dependencies(model, dep, seen);
		}
	}
	return seen;
}

// The units that depend on one of `names`, directly or through other units. Each maps to the
// unit in `names` that it depends on.
export function dependents(model, names) {
	const found = new Map();
	for (const unit of Object.values(model.units)) {
		if (names.includes(unit.name)) continue;
		const via = names.find(name => dependencies(model, unit.name).has(name));
		if (via) found.set(unit.name, via);
	}
	return found;
}

export function fingerprint(model, unit, touchedResult, parserReference) {
	const hash = createHash('sha1');
	hash.update(`${head(model.repos[unit.repo]) ?? ''}\n`);
	const triggers = [
		...unit.triggers,
		...[...dependencies(model, unit.name)].flatMap(dep => model.units[dep].triggers),
	];
	for (const repo of Object.values(touchedResult.repos)) {
		for (const entry of repo.projectEntries) {
			if (matchesAny(entryPath(entry), triggers)) hash.update(`${entry}\n`);
		}
	}
	hash.update(JSON.stringify({ unit, extensions: model.config.extensions }));
	const dirty = join(model.repos[unit.repo].state, DIRTY_FILE);
	hash.update(existsSync(dirty) ? readFileSync(dirty, 'utf8') : '-');
	hash.update(`\0${parserReference?.[unit.repo] ?? ''}`);
	return hash.digest('hex');
}

export function checkLabel(check, mode) {
	if (check.kind !== 'test') return check.name;
	const name = check.name === 'test' ? 'tests' : check.name;
	return mode === 'related' ? `${name} (related)` : name;
}

function chooseCommand(check, { hasReference, files, dependent }) {
	// A dependent unit has no touched files of its own, so it runs the full command.
	if (dependent) return { mode: 'run', template: check.run };
	if (check.kind === 'test') {
		if (check.run && check.fullWhen && files.some(f => matchesAny(f, check.fullWhen))) {
			return { mode: 'run', template: check.run };
		}
		if (check.related) return { mode: 'related', template: check.related };
		return { mode: 'run', template: check.run };
	}
	if (!hasReference && check.changed) return { mode: 'changed', template: check.changed };
	return { mode: 'run', template: check.run };
}

function untouchedCounts(counts, paths) {
	const touchedPaths = new Set(paths);
	return new Map([...counts].filter(([line]) => !touchedPaths.has(errorPath(line))));
}

// The tag of each line of `counts`, with the number of times that it occurs.
const tagLines = (counts, { cwd, scope }) =>
	[...counts.keys()].sort().map(line => ({
		...tagLine(line, cwd, scope.touched, scope.packages),
		count: counts.get(line),
	}));

function judge(check, result, ctx) {
	const { cwd, before, paths, label, dependent } = ctx;
	if (check.parser) {
		const parsed = parseOutput(check.parser, result, cwd);
		// Without a reference, a dependent unit cannot tell its old errors from new ones: none of
		// its files are touched. So every error counts, with a warning.
		if (parsed.ok && dependent && !before) {
			const verdict = compareCounts(parsed.counts, new Map());
			if (!verdict.caused.length) return { status: 'pass', caused: [], preExisting: 0 };
			return {
				status: 'fail',
				...verdict,
				tags: tagLines(parsed.counts, ctx),
				warning: `${label}: no reference, so these errors can be from before the change`,
			};
		}
		if (parsed.ok) {
			const counts = before ?? untouchedCounts(parsed.counts, paths);
			const { caused, preExisting } = compareCounts(parsed.counts, counts);
			const verdict = { status: caused.length ? 'fail' : 'pass', caused, preExisting };
			if (before) return verdict;
			const untouched = [...counts.keys()].sort();
			return {
				...verdict,
				tags: tagLines(counts, ctx),
				untouched: untouched.slice(0, UNTOUCHED_LIMIT),
				untouchedTruncated: Math.max(0, untouched.length - UNTOUCHED_LIMIT),
			};
		}
		const warning = `${label}: unparseable output, judged by exit code (${parsed.reason})`;
		return { ...judgeExitCode(check, result, ctx), warning };
	}
	return judgeExitCode(check, result, ctx);
}

function judgeExitCode(check, result, { cwd, paths, dependent, scope }) {
	if (result.code === 0) return { status: 'pass' };
	const raw = excerpt(result.output, check.kind === 'test' ? 'tail' : 'head');
	const failures =
		check.kind === 'test'
			? tagFailures(result.output, cwd, paths, dependent, scope.touched)
			: [
					{
						spec: null,
						tag: 'unsure',
						reason: 'no parser',
						lines: raw.split('\n').slice(0, MAX_LINES),
					},
				];
	return { status: 'fail', raw, failures };
}

async function runCheck(model, unit, check, ctx) {
	const base = { name: check.name, kind: check.kind, label: `${unit.name} ${check.name}` };
	if (!checkApplies(check, ctx.touched.files)) {
		return { ...base, status: 'skipped', reason: 'its paths are not touched', silent: true };
	}
	const repo = model.repos[unit.repo];
	// Only a parser check that runs the full command can be judged by the counts at the reference.
	const commit =
		check.parser && check.run && !PLACEHOLDER.test(check.run)
			? ctx.parserReference?.[unit.repo]
			: null;
	const { mode, template } = chooseCommand(check, {
		hasReference: Boolean(commit),
		files: ctx.touched.files,
		dependent: ctx.dependent,
	});
	const label = `${unit.name} ${checkLabel(check, mode)}`;
	if (!template) return { ...base, label, status: 'skipped', reason: 'no command', silent: true };

	const lists = ctx.lists;
	const empty =
		(template.includes('{code}') && lists.code.length === 0) ||
		(template.includes('{files}') && lists.files.length === 0);
	if (empty) {
		return { ...base, label, status: 'skipped', reason: 'no matching touched files', silent: true };
	}

	const cwd = unit.path;
	const expanded = expand(template, lists);
	const tool = missingTool(expanded, cwd);
	if (tool) {
		return { ...base, label, status: 'skipped', reason: `${tool} not found`, missing: tool };
	}
	const command = withIncremental(expanded, buildInfoFile(repo, unit.name, check.name));
	const result = await runCommand(command, cwd);
	let before = null;
	let unavailable = false;
	if (commit) {
		const parsed = parseOutput(check.parser, result, cwd);
		if (parsed.ok) {
			before = parsed.errors.length
				? await referenceCounts(repo, unit.name, check, expanded, cwd, commit)
				: new Map();
			unavailable = !before;
		}
	}
	const judgeCtx = {
		cwd,
		before,
		paths: ctx.paths,
		label,
		dependent: ctx.dependent,
		scope: ctx.scope,
	};
	const verdict = judge(check, result, judgeCtx);
	if (unavailable)
		verdict.warning ??= `${label}: reference unavailable, judged by the touched files`;
	if (ctx.reference && verdict.failures?.some(f => f.reason === NO_LINK)) {
		// The same command at the reference: a spec that passes there is not pre-existing. Without a
		// reference commit, or when the copy fails, such a failure is `unsure`.
		const commit = ctx.reference[unit.repo];
		try {
			verdict.failures = commit
				? await withCopy(repo.path, commit, [], async copy => {
						const dir = join(copy, relative(repo.path, cwd));
						const there = await runCommand(command, dir);
						return retagByReference(verdict.failures, there.output, dir);
					})
				: withoutReference(verdict.failures);
		} catch {
			verdict.failures = withoutReference(verdict.failures);
		}
	}
	// A failed test check runs one more time. The status stays `fail`: the tester decides with
	// `retry` which failures are flaky.
	if (ctx.retry && check.kind === 'test' && verdict.status === 'fail') {
		const again = judge(check, await runCommand(command, cwd), judgeCtx);
		verdict.retry = again.status;
	}
	return { ...base, label, mode, command, reference: Boolean(before), ...verdict };
}

async function checkUnit(
	model,
	unit,
	{ stop, touchedResult, kinds, retry, dependentOf, scope, reference, parserReference }
) {
	const repo = model.repos[unit.repo];
	const fp = fingerprint(model, unit, touchedResult, parserReference);
	const file = fpFile(repo, unit.name);
	if (stop && !kinds && existsSync(file) && readFileSync(file, 'utf8') === fp) {
		return compact({ name: unit.name, repo: unit.repo, dependentOf, cached: true, checks: [] });
	}

	const ctx = {
		touched: touchedResult,
		lists: unitFiles(model, touchedResult, unit.name),
		paths: unitPaths(model, touchedResult, unit.name),
		retry,
		dependent: Boolean(dependentOf),
		scope,
		reference,
		parserReference,
	};
	const checks = [];
	const selected = unit.checks.filter(
		c => (!stop || c.stopHook) && (!kinds || kinds.includes(c.kind))
	);
	for (const check of selected) {
		checks.push(await runCheck(model, unit, check, ctx));
	}

	// A run of only some kinds says nothing about the others, so it never records a pass.
	if (checks.some(c => c.status === 'fail')) rmSync(file, { force: true });
	else if (!kinds) {
		mkdirSync(join(repo.state, 'checked'), { recursive: true });
		writeFileSync(file, fp);
	}
	return compact({ name: unit.name, repo: unit.repo, dependentOf, cached: false, checks });
}

function stopUnits(model, touchedResult) {
	const files = touchedResult.files.filter(f => hasExt(f, model.config.extensions.changed));
	return Object.values(model.units).filter(
		unit => unit.repo !== null && unit.stopHook && files.some(f => matchesAny(f, unit.triggers))
	);
}

export async function runChecks(
	model,
	{
		units: names = [],
		stop = false,
		sinceBase = false,
		only = null,
		kinds = null,
		retry = false,
		also = [],
		reference = null,
		parserReference = null,
	} = {}
) {
	const touchedResult = touched(model, { sinceBase, only });
	const unknown = [...names, ...also].filter(name => !model.units[name]);
	if (unknown.length) throw new Error(`Unknown unit: ${unknown.join(', ')}`);

	let units;
	let dependentOf = new Map();
	if (names.length) units = names.map(name => model.units[name]);
	else if (stop) units = stopUnits(model, touchedResult);
	else {
		// The Stop hook skips dependent units: they run full commands, too slow for each stop.
		dependentOf = dependents(model, touchedResult.units);
		units = [...touchedResult.units, ...dependentOf.keys()].map(name => model.units[name]);
	}
	if (!stop) units = [...new Set([...units, ...also.map(name => model.units[name])])];
	const orphans = units.filter(unit => unit.repo === null).map(unit => unit.name);
	units = units.filter(unit => unit.repo !== null && (!stop || unit.stopHook));

	const absolute = new Set(touchedResult.files.map(f => join(model.root, f)));
	const scope = {
		touched: absolute,
		packages: workspacePackages(Object.values(model.units), absolute),
	};
	const results = await Promise.all(
		units.map(unit =>
			checkUnit(model, unit, {
				stop,
				touchedResult,
				kinds,
				retry,
				scope,
				reference,
				parserReference,
				dependentOf: dependentOf.get(unit.name),
			})
		)
	);
	const checks = results.flatMap(r => r.checks);
	const report = {
		ok: !checks.some(c => c.status === 'fail'),
		units: results,
		orphans,
		warnings: checks.filter(c => c.warning).map(c => c.warning),
		missing: checks.filter(c => c.missing).map(c => `${c.label}: ${c.reason}`),
	};
	const summary = summarize(report);
	return { ...report, summary: { ...summary, report: renderReport(summary, report) } };
}

export const ICON = { pass: '✅', fail: '❌', skipped: '⏭' };

export function renderChecks(report) {
	const lines = [];
	for (const unit of report.units) {
		const via = unit.dependentOf ? ` (depends on ${unit.dependentOf})` : '';
		lines.push(`## ${unit.name}${via}`);
		if (unit.cached) {
			lines.push('unchanged since the last passing check', '');
			continue;
		}
		if (unit.checks.length === 0) lines.push('no checks');
		for (const c of unit.checks) {
			const reason = c.status === 'skipped' ? ` (${c.reason})` : '';
			const where = c.untouched ? 'in untouched files' : 'pre-existing';
			const pre = c.preExisting ? ` (${c.preExisting} ${where})` : '';
			const retry = c.retry ? ` (retry: ${c.retry})` : '';
			lines.push(
				`- ${ICON[c.status]} ${c.label.slice(unit.name.length + 1)}${reason}${pre}${retry}`
			);
		}
		for (const c of unit.checks.filter(c => c.status === 'fail')) {
			lines.push('', `### ${c.label}`, `\`${c.command}\``, '```');
			lines.push(c.caused?.length ? c.caused.join('\n') : (c.raw ?? ''), '```');
			if (c.untouched?.length) {
				lines.push(`untouched-file errors: ${c.preExisting} (see --json)`);
			} else if (c.preExisting) lines.push(`pre-existing: ${c.preExisting}`);
		}
		lines.push('');
	}
	if (report.orphans.length) lines.push(`Outside git, not checked: ${report.orphans.join(', ')}`);
	if (report.warnings.length) lines.push('Warnings:', ...report.warnings.map(w => `- ${w}`));
	if (report.units.length === 0) lines.push('No units to check.');
	return lines.join('\n').trimEnd();
}
