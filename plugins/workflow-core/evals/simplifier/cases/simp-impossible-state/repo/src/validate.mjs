// The only entry for request data: it checks every field.
export function validateOrder(body) {
	if (!body || !Array.isArray(body.items) || body.items.length === 0) {
		throw new Error('items must be a non-empty array');
	}
	for (const item of body.items) {
		if (!Number.isInteger(item.priceCents) || !Number.isInteger(item.qty) || item.qty < 1) {
			throw new Error('bad item');
		}
	}
	return { items: body.items.map(i => ({ priceCents: i.priceCents, qty: i.qty })) };
}
