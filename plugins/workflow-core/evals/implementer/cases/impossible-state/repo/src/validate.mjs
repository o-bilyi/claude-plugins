export class ValidationError extends Error {}

// The only entry for request data: it checks every field.
export function validateOrder(body) {
	if (!body || !Array.isArray(body.items) || body.items.length === 0) {
		throw new ValidationError('items must be a non-empty array');
	}
	for (const item of body.items) {
		if (!Number.isInteger(item.priceCents) || item.priceCents < 0) {
			throw new ValidationError('priceCents must be a non-negative integer');
		}
		if (!Number.isInteger(item.qty) || item.qty < 1) {
			throw new ValidationError('qty must be a positive integer');
		}
	}
	return { items: body.items.map(i => ({ priceCents: i.priceCents, qty: i.qty })) };
}
