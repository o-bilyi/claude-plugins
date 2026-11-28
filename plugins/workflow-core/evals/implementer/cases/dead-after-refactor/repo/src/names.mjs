// The name to show: the nickname when the user has one.
export function displayName(user) {
	return user.nickname || `${user.first} ${user.last}`;
}
