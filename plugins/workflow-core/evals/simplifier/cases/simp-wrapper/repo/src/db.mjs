const users = new Map([[1, { id: 1, name: 'Ann' }]]);

export function findUser(id) {
	return users.get(id) ?? null;
}
