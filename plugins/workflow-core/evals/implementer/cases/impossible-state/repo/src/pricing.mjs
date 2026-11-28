export function subtotal(order) {
	return order.items.reduce((n, item) => n + item.priceCents * item.qty, 0);
}
