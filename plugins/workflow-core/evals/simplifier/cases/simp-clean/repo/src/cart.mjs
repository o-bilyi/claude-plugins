export function cartTotal(items) {
	return items.reduce((n, item) => n + item.priceCents * item.qty, 0);
}
