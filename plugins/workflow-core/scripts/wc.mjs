#!/usr/bin/env node
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	ConfigError,
	findRoot,
	getValue,
	isProject,
	KINDS,
	loadConfig,
	MISSING_MESSAGE,
	NO_CONFIG_STEPS,
	readRawConfig,
	UnsupportedVersionError,
} from './lib/config.mjs';
import { renderChecks, runChecks } from './lib/check.mjs';
import { areaKeyProblems, checkDocs, renderDocs } from './lib/docs.mjs';
import { git, refExists } from './lib/git.mjs';
import { buildModel } from './lib/model.mjs';
import { decide, next } from './lib/next.mjs';
import { checkPlan, needsTestsFirst, planKind, renderPlanCheck } from './lib/plan.mjs';
import { lintProse, renderProse } from './lib/prose.mjs';
import { renderRed, runRed } from './lib/red.mjs';
import { saveDetails } from './lib/report.mjs';
import { recordResult } from './lib/result.mjs';
import { say } from './lib/say.mjs';
import {
	addRequest,
	clearRun,
	markStep,
	ownerRoot,
	progress,
	projectState,
	metricsFile,
	readMetrics,
	readPlan,
	readRun,
	renderMetrics,
	renderProgress,
	renderRun,
	runItem,
	setItem,
	startRun,
	summarizeMetrics,
} from './lib/runstate.mjs';
import { newestSession, renderCost, sessionCost } from './lib/cost.mjs';
import { prInfo, renderPr } from './lib/pr.mjs';
import { missingOnPath, missingTool } from './lib/shell.mjs';
import { renderTable } from './lib/table.mjs';
import { mergeBase, touched } from './lib/touched.mjs';

const USAGE = `usage: wc.mjs <command> [--json]
  doctor | units | table | get <dot.path>
  touched [--since-base]
  check [unit...] [--since-base] [--kind <kind>[,<kind>]] [--retry]
        [--also <unit>[,<unit>]] [--report]   (an unknown unit exits 2; --report prints the report of the checks with the RESULT line)
  plan check [<file>|--plan <file|->]   (without a file: the plan of the run)
  red [--accept]   (--accept: the user agreed to a changed test file)
  docs [--staged]
  state | state clear
  state start [quick|full] [--plan <file|->] | state step <Sn> done
  state progress | state request -   (a request of the user that the plan does not cover, on stdin)
  next [--fresh] | next decide <fix|keep|continue|accept|stop> -   (the words of the user on stdin)
  item <In> --set -   (the new item file after a replan, on stdin)
  result <agent name> -   (the report of the agent on stdin)
  pr [<ticket>]   (for each touched repo: the branch, the target, the ticket, the title template and the gh options)
  metrics
  cost [<session.jsonl>]   (the token use of a session and its subagents; without a file, the newest session of the project; works without a config)
  say <understand|ask|report> -   (JSON {points, question?, details?} on stdin; prints the message)
  writing | prose <file|-...> [--strict] | prose --rules   (work without a config)
exit codes: 0 ok, 1 a check failed (get: no value; docs: out of date in require mode; plan check and state start: the plan misses parts; red: a test fails for the wrong reason or does not pass after the code; prose --strict: writing issues; next: an old run, a run with a missing result, a second action in one call, or no open question for next decide; result: a report in the wrong format), 2 invalid config or usage (state step: an ID that is not in the plan; next decide: a wrong choice; red: the run is not tests-first, or the plan has no Tests first part; red --accept: no changed test file to accept), 3 no config or unsupported config version`;
const FLAGS = new Set([
	'--json',
	'--since-base',
	'--force',
	'--staged',
	'--strict',
	'--rules',
	'--retry',
	'--report',
	'--accept',
	'--fresh',
	'--set',
]);
const VALUE_FLAGS = new Set(['--also', '--kind', '--plan', '--root']);
const RULES_FILE = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'ste100.md');

// Takes `--name value` pairs out of argv.
function takeValues(argv) {
	const rest = [];
	const values = {};
	for (let i = 0; i < argv.length; i++) {
		if (VALUE_FLAGS.has(argv[i])) {
			if (i + 1 >= argv.length) throw new UsageError(`${argv[i]} needs a value`);
			values[argv[i].slice(2)] = argv[++i];
		} else rest.push(argv[i]);
	}
	return { rest, values };
}

class UsageError extends Error {}

function readInput(path) {
	return path === '-' ? readFileSync(0, 'utf8') : readFileSync(path, 'utf8');
}

// The writing rules for the prompts, in one call: the STE rules for `ste100`, and the project guide.
function writing(root) {
	let config = null;
	try {
		config = loadConfig(root);
	} catch {
		config = null;
	}
	const style = config?.writing?.style ?? 'plain';
	const guide = config?.writing?.guide;
	const parts = [];
	if (style === 'ste100') parts.push(readFileSync(RULES_FILE, 'utf8').trimEnd());
	if (guide) {
		const file = join(root, guide);
		parts.push(
			existsSync(file)
				? `## Project writing guide (${guide})\n\n${readFileSync(file, 'utf8').trimEnd()}`
				: `Project writing guide ${guide} not found.`
		);
	}
	console.log(parts.length ? parts.join('\n\n') : 'Writing style: plain. No extra rules.');
	return 0;
}

function readStdin(arg, what) {
	if (arg !== '-') throw new UsageError(`${what} reads JSON from stdin: use ${what} -`);
	return readFileSync(0, 'utf8');
}

function prose(files, { json, strict, rules }) {
	if (rules) {
		console.log(readFileSync(RULES_FILE, 'utf8').trimEnd());
		return 0;
	}
	if (files.length === 0) {
		console.error(`prose needs a file or -\n${USAGE}`);
		return 2;
	}
	const results = files.map(file => ({ file, issues: lintProse(readInput(file)) }));
	print(results, json, () => renderProse(results));
	return strict && results.some(r => r.issues.length) ? 1 : 0;
}

function print(value, json, text) {
	const out = json ? JSON.stringify(value, null, 2) : text();
	if (out !== '') console.log(out);
}

function doctor(model) {
	const problems = [];
	const add = (type, message) => problems.push({ type, message });

	for (const name of model.orphans) {
		const unit = model.units[name];
		const why = existsSync(unit.path) ? 'is not inside a git work tree' : 'does not exist';
		add('orphan', `unit ${name}: ${unit.dir} ${why}; it is skipped`);
	}
	for (const key of Object.keys(model.config.repos)) {
		if (!model.repos[key]) add('repo', `repos.${key}: no unit resolves to this repo`);
	}
	for (const repo of Object.values(model.repos)) {
		const found =
			refExists(repo.path, repo.baseBranch) || refExists(repo.path, `origin/${repo.baseBranch}`);
		if (!found) {
			const why =
				repo.baseSource === 'default' ? ' (no baseBranch configured and no origin/HEAD)' : '';
			add('base', `repo ${repo.key}: base branch ${repo.baseBranch} not found${why}`);
		}
		if (
			repo.sinceBase !== repo.baseBranch &&
			!refExists(repo.path, repo.sinceBase) &&
			!refExists(repo.path, `origin/${repo.sinceBase}`)
		)
			add(
				'base',
				`repo ${repo.key}: PR target ${repo.sinceBase} not found; --since-base gives no committed files`
			);
		if (!repo.state) add('state', `repo ${repo.key}: cannot resolve the git state directory`);
	}
	for (const unit of Object.values(model.units)) {
		if (unit.repo === null) continue;
		const seen = new Set();
		for (const check of unit.checks) {
			const cwd = unit.path;
			for (const command of [check.run, check.changed, check.related].filter(Boolean)) {
				const tool = missingTool(command, cwd) ?? missingOnPath(command);
				if (tool && !seen.has(tool)) {
					seen.add(tool);
					add('binary', `unit ${unit.name}, check ${check.name}: ${tool} not found`);
				}
			}
		}
	}
	if (model.config.reviewers.some(r => r.agent === 'workflow-core:simplifier')) {
		add(
			'reviewers',
			'reviewers: workflow-core:simplifier is removed; the reviewer and the script facts do its checks'
		);
	}
	if (readRawConfig(model.root)?.writing?.limits?.words !== undefined) {
		add('writing', 'writing.limits.words is no longer used; remove it');
	}
	const lastRun = readMetrics(metricsFile(model)).at(-1);
	if (
		model.config.checks?.sandbox === undefined &&
		(lastRun?.signals ?? []).some(signal => signal.kind === 'env')
	) {
		add(
			'sandbox',
			'no checks.sandbox key, and the last run had an environment failure: ask the user one time if the checks must run outside the sandbox, and write `"checks": { "sandbox": false }` only after a yes'
		);
	}
	const docs = model.config.docs;
	if (docs) {
		const keys = docs.pathsKey.map(k => `\`${k}\``).join('/');
		for (const path of areaKeyProblems(model.root, docs)) {
			add('docs', `${path}: no ${keys} key in the frontmatter; the docs check ignores it`);
		}
	}
	return problems;
}

function unitsView(model) {
	return {
		root: model.root,
		repos: model.repos,
		units: model.units,
		orphans: model.orphans,
	};
}

function unitsText(model) {
	const lines = [];
	for (const repo of Object.values(model.repos)) {
		lines.push(
			`repo ${repo.key}: base ${repo.baseBranch} (${repo.baseSource}), PR target ${repo.prTarget}, since-base ${repo.sinceBase}` +
				(repo.ghRepo ? `, GitHub ${repo.ghRepo}` : '')
		);
		for (const name of repo.units) {
			const unit = model.units[name];
			const checks = unit.checks.map(c => c.name).join(', ') || '-';
			const deps = unit.dependsOn ? ` [depends on ${unit.dependsOn.join(', ')}]` : '';
			lines.push(`  ${name} (${unit.dir})${deps}: ${checks}`);
		}
	}
	if (model.orphans.length) lines.push(`outside git: ${model.orphans.join(', ')}`);
	return lines.join('\n');
}

function touchedText(result) {
	const lines = [];
	for (const [key, repo] of Object.entries(result.repos)) {
		if (repo.projectFiles.length === 0) continue;
		lines.push(`repo ${key}:`, ...repo.projectFiles.map(f => `  ${f}`));
	}
	lines.push(`units: ${result.units.join(' ') || '-'}`);
	return lines.join('\n');
}

export async function main(rawArgv) {
	let argv;
	let values;
	try {
		({ rest: argv, values } = takeValues(rawArgv));
	} catch (err) {
		if (!(err instanceof UsageError)) throw err;
		console.error(`${err.message}\n${USAGE}`);
		return 2;
	}
	const json = argv.includes('--json');
	const sinceBase = argv.includes('--since-base');
	const staged = argv.includes('--staged');
	const accept = argv.includes('--accept');
	const [command, ...args] = argv.filter(a => !a.startsWith('--'));
	const unknown = argv.filter(a => a.startsWith('--') && !FLAGS.has(a));
	if (unknown.length) {
		console.error(`Unknown option: ${unknown.join(' ')}\n${USAGE}`);
		return 2;
	}
	const kinds = values.kind ? values.kind.split(',') : null;
	if (kinds?.some(k => !KINDS.includes(k))) {
		console.error(`--kind must be one or more of ${KINDS.join(', ')}, with commas`);
		return 2;
	}
	if (command === 'prose') {
		return prose(args, {
			json,
			strict: argv.includes('--strict'),
			rules: argv.includes('--rules'),
		});
	}

	let root = findRoot(values.root);
	if (command === 'writing') return writing(root);
	if (command === 'cost') {
		const file = args[0] ?? newestSession(root);
		if (!file || !existsSync(file)) {
			console.error(`cost: no session transcript${args[0] ? `: ${args[0]}` : ''}\n${USAGE}`);
			return 2;
		}
		const rows = sessionCost(file);
		print({ rows }, json, () => renderCost(rows));
		return 0;
	}
	let config;
	try {
		config = loadConfig(root);
		// A call from a nested repo with its own config belongs to the open run of the outer project.
		const owner = !values.root && config && ownerRoot(root);
		if (owner) {
			root = owner;
			config = loadConfig(root);
		}
	} catch (err) {
		if (!(err instanceof ConfigError)) throw err;
		console.error(err.message);
		if (command === 'doctor' && !(err instanceof UnsupportedVersionError))
			console.error('Show this to the user and stop.');
		return err instanceof UnsupportedVersionError ? 3 : 2;
	}
	if (!config && command === 'result') {
		// An agent outside the project would lose its report: it must run `result` in the project.
		if (!isProject(root)) {
			console.error(
				`result: ${root} is not a project, so nothing is recorded. Run it in the project directory, or add \`--root <project>\`.`
			);
			return 1;
		}
		console.log('no config: nothing recorded');
		return 0;
	}
	if (!config) {
		console.error(command === 'next' ? `next: no config. ${MISSING_MESSAGE}` : MISSING_MESSAGE);
		if (command === 'next' || command === 'doctor') console.error(NO_CONFIG_STEPS);
		return 3;
	}

	if (command === 'get') {
		const value = getValue(config, args[0] ?? '');
		if (value === undefined) {
			console.error(`No value at ${args[0]}`);
			return 1;
		}
		print(value, json, () => (typeof value === 'string' ? value : JSON.stringify(value, null, 2)));
		return 0;
	}

	const commands = {
		doctor: model => {
			const problems = doctor(model);
			print({ problems }, json, () =>
				problems.length
					? [
							`${problems.length} problem(s):`,
							...problems.map(p => `- ${p.message}`),
							'Tell the user about each problem.',
						].join('\n')
					: 'No problems found.'
			);
		},
		units: model => print(unitsView(model), json, () => unitsText(model)),
		pr: model => {
			const info = prInfo(model, config, { args });
			print(info, json, () => renderPr(info));
		},
		touched: model => {
			const result = touched(model, { sinceBase });
			print(result, json, () => touchedText(result));
		},
		table: model => {
			const table = renderTable(config);
			print({ table }, json, () => table);
		},
		check: async model => {
			const retry = argv.includes('--retry');
			const also = values.also ? values.also.split(',') : [];
			// The reference of the pre-existing tags: the run snapshot, else the merge base, else HEAD.
			const run = readRun(projectState(model));
			const open = run.phase && run.phase !== 'done';
			const reference =
				(open ? run.reference : null) ??
				Object.fromEntries(
					Object.entries(model.repos).map(([key, repo]) => [
						key,
						sinceBase
							? mergeBase(repo)
							: git(repo.path, ['rev-parse', '--verify', '-q', 'HEAD'])?.trim(),
					])
				);
			const report = await runChecks(model, {
				units: args,
				sinceBase,
				kinds,
				retry,
				also,
				reference,
				parserReference: open ? run.reference : null,
			});
			print(report, json, () =>
				argv.includes('--report') ? report.summary.report : renderChecks(report)
			);
			return report.ok ? 0 : 1;
		},
		docs: model => {
			if (!config.docs) {
				print({ enabled: false }, json, () => 'Docs: not configured (no docs section)');
				return 0;
			}
			const report = checkDocs(model, config.docs, { staged });
			print(report, json, () => renderDocs(report, config.docs));
			return report.ok || config.docs.mode !== 'require' ? 0 : 1;
		},
		plan: model => {
			if (args[0] !== 'check') {
				console.error(USAGE);
				return 2;
			}
			const source = args[1] ?? values.plan;
			const text = source ? readInput(source) : readPlan(projectState(model));
			if (text === null) {
				console.error(`plan check needs a file or --plan <file|->: the run has no plan\n${USAGE}`);
				return 2;
			}
			const result = checkPlan(model, text, {
				mode: readRun(projectState(model)).mode,
				config,
			});
			print(result, json, () => renderPlanCheck(result));
			return result.ok ? 0 : 1;
		},
		red: async model => {
			const dir = projectState(model);
			const text = readPlan(dir);
			if (text === null) {
				console.error(`red needs a run with a plan: run state start --plan first\n${USAGE}`);
				return 2;
			}
			const run = readRun(dir);
			if (!needsTestsFirst(config, run.mode, run.kind ?? 'feature')) {
				console.error(
					'red needs a tests-first run: a bug run, or a feature run in full mode with process.testsFirst not off'
				);
				return 2;
			}
			// The current item scopes the run, as in `next`: its criteria, unit and command.
			const item = run.items?.length ? runItem(dir, text, run) : null;
			const result = await runRed(model, dir, text, { accept, item });
			print(result, json, () => renderRed(result));
			return result.ok ? 0 : 1;
		},
		state: model => {
			const dir = projectState(model);
			const [action, ...rest] = args;
			if (!action) {
				const run = readRun(dir);
				print(run, json, () => renderRun(run));
				return 0;
			}
			if (action === 'clear') {
				clearRun(dir);
				print({}, json, () => 'Run state cleared.');
				return 0;
			}
			if (action === 'start') {
				const planText = values.plan ? readInput(values.plan) : undefined;
				const plan = values.plan && values.plan !== '-' ? values.plan : null;
				let items;
				if (planText !== undefined) {
					const result = checkPlan(model, planText, { mode: rest[0], config });
					if (!result.ok) {
						print(result, json, () => renderPlanCheck(result));
						return 1;
					}
					items = result.items;
				}
				const kind = planText === undefined ? 'feature' : planKind(planText);
				const run = startRun(dir, model, { mode: rest[0], plan, planText, kind, items });
				print(
					run,
					json,
					() => `Run started: mode=${run.mode}, kind=${run.kind}, phase=${run.phase}.`
				);
				return 0;
			}
			if (action === 'step') {
				if (!rest[0] || rest[1] !== 'done') throw new UsageError('usage: state step <Sn> done');
				const result = markStep(dir, rest[0]);
				print(result, json, () =>
					result.itemNext ? `NEXT: ${result.itemNext}` : 'NEXT: all steps of the item are done'
				);
				return 0;
			}
			if (action === 'request') {
				if (rest[0] !== '-')
					throw new UsageError('usage: state request -   (the request on stdin)');
				addRequest(dir, readInput('-'));
				print({}, json, () => 'Request saved: the report lists it.');
				return 0;
			}
			if (action === 'progress') {
				const run = readRun(dir);
				const planText = readPlan(dir);
				print(progress(run, planText), json, () => renderProgress(run, planText));
				return 0;
			}
			console.error(USAGE);
			return 2;
		},
		metrics: model => {
			if (args[0]) {
				console.error(USAGE);
				return 2;
			}
			const entries = readMetrics(metricsFile(model));
			print({ entries, summary: summarizeMetrics(entries) }, json, () =>
				renderMetrics(summarizeMetrics(entries))
			);
		},
		say: model => {
			const [kind, input] = args;
			const message = JSON.parse(readStdin(input, 'say'));
			const result = say(kind, message, config.writing?.limits);
			if (result.issues.length) {
				console.error(result.issues.map(i => `- ${i}`).join('\n'));
				return 1;
			}
			let text = result.text;
			if (kind === 'report' && message.details) {
				text += `\n\nDetails: ${saveDetails(projectState(model), message.details)}`;
			}
			console.log(text);
		},
		next: async model => {
			try {
				return await (args[0] === 'decide'
					? decide(model, config, args[1], readStdin(args[2], 'next decide'))
					: next(model, config, { fresh: argv.includes('--fresh') }));
			} catch (err) {
				if (!err.message.startsWith('a second action')) throw err;
				console.error(`next: internal error: ${err.message}`);
				return 1;
			}
		},
		item: model => {
			if (!args[0] || !argv.includes('--set')) throw new UsageError('usage: item <In> --set -');
			setItem(projectState(model), args[0], readStdin(args[1], 'item --set'));
			console.log(`Item ${args[0]} written.`);
		},
		result: model => {
			const { code, message } = recordResult(
				projectState(model),
				args[0],
				readStdin(args[1], 'result')
			);
			(code ? console.error : console.log)(message);
			return code;
		},
	};

	if (!commands[command]) {
		console.error(USAGE);
		return 2;
	}
	return (await commands[command](buildModel(root, config))) ?? 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
	try {
		process.exitCode = await main(process.argv.slice(2));
	} catch (err) {
		console.error(err.message);
		process.exitCode = 2;
	}
}
