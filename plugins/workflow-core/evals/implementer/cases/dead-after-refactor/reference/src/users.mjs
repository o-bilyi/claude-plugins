export function initials(user) {
	return `${user.first[0]}${user.last[0]}`.toUpperCase();
}
