import { fullName } from './users.mjs';

export function profileHeader(user) {
	return `Profile: ${fullName(user)}`;
}
