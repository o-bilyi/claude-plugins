import { formatCents } from '../lib/money.mjs';

export function cartSummary(cart) {
	return `${cart.items.length} items, ${formatCents(cart.totalCents)}`;
}
