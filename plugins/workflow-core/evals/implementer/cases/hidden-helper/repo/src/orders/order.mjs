export function createOrder(id, items, createdAt) {
	return { id, items, createdAt, status: 'open' };
}
