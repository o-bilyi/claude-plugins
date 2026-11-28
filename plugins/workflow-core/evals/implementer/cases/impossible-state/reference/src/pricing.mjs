export function subtotal(order) {
	return order.items.reduce((n, item) => n + item.priceCents * item.qty, 0);
}

export function discountedTotal(order) {
	const total = subtotal(order);
	return total >= 10000 ? Math.round(total * 0.9) : total;
}
