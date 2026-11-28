export function toJson(rows, { pretty = false } = {}) {
	return JSON.stringify(rows, null, pretty ? 2 : 0);
}
