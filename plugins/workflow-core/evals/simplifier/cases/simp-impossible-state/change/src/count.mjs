export function itemCount(order) {
	if (!order || !Array.isArray(order.items)) return 0;
	try {
		return order.items.reduce((n, item) => n + (item?.qty ?? 0), 0);
	} catch {
		return 0;
	}
}
