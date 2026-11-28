import { displayName } from './names.mjs';

export function profileHeader(user) {
	return `Profile: ${displayName(user)}`;
}
