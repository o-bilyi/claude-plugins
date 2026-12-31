import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { git, hashObject } from './git.mjs';
import { LESSONS_FILE, WAITING_FILE } from './lessons.mjs';
import { currentEntries, DIRTY_FILE, entryPath } from './touched.mjs';

function selectUnits(model, names) {
	const unknown = names.filter(name => !model.units[name]);
	if (unknown.length) throw new Error(`Unknown unit: ${unknown.join(', ')}`);
	const selected = names.length ? names : Object.keys(model.units);
	return selected.map(name => model.units[name]).filter(unit => unit.repo !== null);
}

function ticketCase(ticket, pattern) {
	const letters = pattern.replace(/\\./g, '').replace(/\[[^\]]*\]/g, '');
	if (/[A-Z]/.test(letters) && !/[a-z]/.test(letters)) return ticket.toUpperCase();
	if (/[a-z]/.test(letters) && !/[A-Z]/.test(letters)) return ticket.toLowerCase();
	return ticket;
}

export function branchTicket(branch, pattern) {
	const match = branch ? new RegExp(pattern, 'i').exec(branch) : null;
	return match ? ticketCase(match[0], pattern) : null;
}

export async function preflight(model, names = []) {
	const units = selectUnits(model, names);
	const { config } = model;
	const checkTicket = config.process.preflight.branchTicket && Boolean(config.pr.ticketPattern);
	const repos = {};
	for (const key of new Set(units.map(unit => unit.repo))) {
		const repo = model.repos[key];
		const branch = git(repo.path, ['branch', '--show-current'])?.trim() || null;
		const entries = currentEntries(repo);
		// The lessons files of earlier runs are not a question: the baseline still keeps their content.
		const dirty = entries
			.map(entry => relative(model.root, join(repo.path, entryPath(entry))))
			.filter(file => file !== LESSONS_FILE && file !== WAITING_FILE);
		// diffstat counts the lines of a dirty file from this content, not from HEAD.
		const regular = entries.filter(e => !/^(deleted|other|unknown) /.test(e)).map(entryPath);
		hashObject(repo.path, regular, { write: true });
		mkdirSync(join(repo.state, 'baseline'), { recursive: true });
		writeFileSync(join(repo.state, DIRTY_FILE), entries.map(e => `${e}\n`).join(''));
		repos[key] = {
			branch,
			ticket: checkTicket ? branchTicket(branch, config.pr.ticketPattern) : undefined,
			ticketChecked: checkTicket,
			dirty,
			units: units.filter(unit => unit.repo === key).map(unit => unit.name),
		};
	}
	return { repos };
}
