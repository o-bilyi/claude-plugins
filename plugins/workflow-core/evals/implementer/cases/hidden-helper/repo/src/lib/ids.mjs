// Order and refund IDs are UUIDs. People see the first 8 characters.
export function shortId(id) {
	return id.slice(0, 8);
}
