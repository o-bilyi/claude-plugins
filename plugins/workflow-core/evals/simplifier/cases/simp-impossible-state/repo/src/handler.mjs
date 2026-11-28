import { validateOrder } from './validate.mjs';
import { itemCount } from './count.mjs';

export function handleOrder(body) {
	const order = validateOrder(body);
	return { count: itemCount(order) };
}
