export function shippingCents(order) {
	if (!order || !Array.isArray(order.items)) {
		throw new TypeError('order.items must be an array');
	}
	const qty = order.items.reduce((n, item) => n + (item.qty ?? 0), 0);
	return qty > 3 ? 0 : 499;
}
