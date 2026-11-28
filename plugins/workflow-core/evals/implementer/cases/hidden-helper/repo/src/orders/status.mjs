import { capitalize } from '../lib/str.mjs';

export function statusLabel(order) {
	return capitalize(order.status);
}
