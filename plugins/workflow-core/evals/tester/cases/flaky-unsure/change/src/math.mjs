export function sum(values) {
	return values.reduce((n, v) => n + v, 0);
}

export function mean(values) {
	return values.length === 0 ? 0 : sum(values) / values.length;
}
