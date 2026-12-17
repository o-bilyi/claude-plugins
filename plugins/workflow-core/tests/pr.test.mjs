import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { lintProse } from '../scripts/lib/prose.mjs';
import { findTicket } from '../scripts/lib/pr.mjs';
import { APP, cleanup, createProject, git, json, wc, writeFile } from './helpers.mjs';

after(cleanup);

const PLUGIN = join(import.meta.dirname, '..');
const TICKETS = {
	...APP,
	pr: {
		titleFormat: '{ticket}: {summary}',
		ticketPattern: 'PROJ-[0-9]+',
		titleExample: 'PROJ-1: x',
	},
};

// A project with one commit on a branch, so that the repo has touched files since the base.
function onBranch(config, branch, message = 'change') {
	const p = createProject({ config });
	git(p.root, ['checkout', '-q', '-b', branch]);
	writeFile(p.root, 'a.txt', 'a\n');
	git(p.root, ['add', '-A']);
	git(p.root, ['commit', '-q', '-m', message]);
	return p;
}

test('P1: findTicket takes the first source with a ticket, in the case of the pattern', () => {
	const sources = [
		['arguments', ''],
		['branch', 'feature/proj-12-login'],
		['log', 'abc PROJ-9 old'],
	];
	assert.deepEqual(findTicket('PROJ-[0-9]+', sources), { ticket: 'PROJ-12', from: 'branch' });
	assert.deepEqual(findTicket('PROJ-[0-9]+', [['arguments', 'proj-3'], ...sources]), {
		ticket: 'PROJ-3',
		from: 'arguments',
	});
	assert.deepEqual(findTicket('PROJ-[0-9]+', [['branch', 'main']]), { ticket: null, from: null });
});

test('P2: pr gives the ticket of the branch, the title, the target and the gh options', () => {
	const p = onBranch(TICKETS, 'feature/proj-12-login');
	const r = wc(p, ['pr', '--json']);
	assert.equal(r.status, 0, r.stderr);
	const [repo] = json(r).repos;
	assert.equal(repo.branch, 'feature/proj-12-login');
	assert.equal(repo.onBase, false);
	assert.equal(repo.prTarget, 'main');
	assert.equal(repo.ticket, 'PROJ-12');
	assert.equal(repo.ticketFrom, 'branch');
	assert.equal(repo.title, 'PROJ-12: {summary}');
	assert.equal(repo.titleExample, 'PROJ-1: x');
	assert.equal(repo.gh, '--base main');
	assert.match(repo.log, /log main\.\.HEAD$/);
	assert.deepEqual(repo.units, ['app']);
});

test('P3: pr finds the ticket in the log, and an argument comes first', () => {
	const p = onBranch(TICKETS, 'feature/login', 'PROJ-7 add login');
	assert.equal(json(wc(p, ['pr', '--json'])).repos[0].ticket, 'PROJ-7');
	const arg = json(wc(p, ['pr', 'proj-40', '--json'])).repos[0];
	assert.equal(arg.ticket, 'PROJ-40');
	assert.equal(arg.ticketFrom, 'arguments');
});

test('P4: pr marks the base branch and a project with no tickets', () => {
	const p = createProject({ config: APP });
	writeFile(p.root, 'a.txt', 'a\n');
	const [repo] = json(wc(p, ['pr', '--json'])).repos;
	assert.equal(repo.onBase, true);
	assert.equal(repo.ticketNeeded, false);
	assert.equal(repo.title, '{summary}');
	const text = wc(p, ['pr']).stdout;
	assert.match(text, /the base branch: ask the user for a branch name/);
	assert.match(text, /no tickets: do not ask for one/);
});

test('P5: the pr skill uses `wc.mjs pr`, and the prose is STE', () => {
	const skill = readFileSync(join(PLUGIN, 'skills/pr/SKILL.md'), 'utf8');
	assert.ok(skill.includes('node "<wc>" pr'));
	assert.ok(!skill.includes('get pr.ticketPattern'), 'the skill still reads the config itself');
	assert.deepEqual(lintProse(skill), []);
});
