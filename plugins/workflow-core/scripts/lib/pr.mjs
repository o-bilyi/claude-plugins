import { git, refExists } from './git.mjs';
import { branchTicket } from './preflight.mjs';
import { touched } from './touched.mjs';

// The first ticket in the sources, in this order: the arguments, the branch name, the last 20
// commits. The search ignores the case, and the ticket gets the case of the pattern.
export function findTicket(pattern, sources) {
	for (const [from, text] of sources) {
		const ticket = branchTicket(text, pattern);
		if (ticket) return { ticket, from };
	}
	return { ticket: null, from: null };
}

// One entry for each repo with touched files: the branch, the targets, the ticket, the title
// template and the options of `gh pr create`.
export function prInfo(model, config, { args = [] } = {}) {
	const pr = config.pr ?? {};
	const titleFormat = pr.titleFormat ?? '{summary}';
	const result = touched(model, { sinceBase: true });
	const repos = [];
	for (const [key, files] of Object.entries(result.repos)) {
		if (files.files.length === 0) continue;
		const repo = model.repos[key];
		const branch = git(repo.path, ['branch', '--show-current'])?.trim() || null;
		const ticket = pr.ticketPattern
			? findTicket(pr.ticketPattern, [
					['arguments', args.join(' ')],
					['branch', branch],
					['log', git(repo.path, ['log', '--oneline', '-20'])],
				])
			: { ticket: null, from: null };
		const base = refExists(repo.path, repo.prTarget) ? repo.prTarget : `origin/${repo.prTarget}`;
		const gh = ['--base', repo.prTarget];
		if (repo.ghRepo && branch) gh.push('--repo', repo.ghRepo, '--head', branch);
		repos.push({
			key,
			path: repo.path,
			branch,
			onBase: !branch || branch === repo.baseBranch || branch === repo.prTarget,
			baseBranch: repo.baseBranch,
			prTarget: repo.prTarget,
			units: result.units.filter(name => model.units[name].repo === key),
			ticketNeeded: Boolean(pr.ticketPattern),
			ticket: ticket.ticket,
			ticketFrom: ticket.from,
			title: ticket.ticket ? titleFormat.replaceAll('{ticket}', ticket.ticket) : titleFormat,
			titleExample: pr.titleExample ?? null,
			log: `git -C ${repo.path} log ${base}..HEAD`,
			stat: `git -C ${repo.path} diff ${base}...HEAD --stat`,
			gh: gh.join(' '),
		});
	}
	return { repos };
}

export function renderPr({ repos }) {
	if (!repos.length) return 'No repo has touched files.';
	return repos
		.map(r =>
			[
				`repo ${r.key}: ${r.path}`,
				`  branch: ${r.branch ?? '-'}${r.onBase ? ' (the base branch: ask the user for a branch name)' : ''}`,
				`  target: ${r.prTarget}`,
				`  units: ${r.units.join(' ') || '-'}`,
				r.ticketNeeded
					? `  ticket: ${r.ticket ? `${r.ticket} (from the ${r.ticketFrom})` : 'not found: ask the user'}`
					: '  ticket: none (the project has no tickets: do not ask for one)',
				`  title: ${r.title}${r.titleExample ? `   (example: ${r.titleExample})` : ''}`,
				`  body from: ${r.log}`,
				`             ${r.stat}`,
				`  gh pr create ${r.gh} --title … --body-file …`,
			].join('\n')
		)
		.join('\n\n');
}
