import { initials } from './users.mjs';

export function avatarText(user) {
	return initials(user);
}
