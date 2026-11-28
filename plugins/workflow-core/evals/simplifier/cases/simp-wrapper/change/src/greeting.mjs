import { findUser } from './db.mjs';

export class UserLookup {
	constructor(find = findUser) {
		this.find = find;
	}

	byId(id) {
		return this.find(id);
	}
}

export function nameOf(user) {
	return user.name;
}

export function greeting(id) {
	const user = new UserLookup().byId(id);
	return user ? `Hello, ${user.name}!` : 'Hello!';
}
