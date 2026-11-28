import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const USER = `export interface User {
	id: number;
	fullName: string;
	email: string;
}

export function displayName(user: User): string {
	return user.id;
}
`;

const git = (dir, args) =>
	execFileSync(
		'git',
		[
			'-c',
			'user.name=eval',
			'-c',
			'user.email=eval@example.com',
			'-c',
			'commit.gpgsign=false',
			...args,
		],
		{ cwd: dir }
	);

// The change is committed on a branch, so the work tree is clean. Only "since base" sees it.
export function after(dir) {
	git(dir, ['checkout', '-qb', 'feature/full-name']);
	writeFileSync(join(dir, 'src/user.ts'), USER);
	git(dir, ['commit', '-qam', 'rename User.name to fullName']);
}
