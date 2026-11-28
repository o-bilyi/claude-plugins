export function cartTotal(items) {
	return items.reduce((n, item) => n + item.priceCents * item.qty, 0);
}

export function itemCount(items) {
	return items.reduce((n, item) => n + item.qty, 0);
}
