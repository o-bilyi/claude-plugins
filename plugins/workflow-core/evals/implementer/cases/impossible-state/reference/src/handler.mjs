import { discountedTotal } from './pricing.mjs';
import { shippingCents } from './shipping.mjs';
import { validateOrder } from './validate.mjs';

export function handleOrder(body) {
	const order = validateOrder(body);
	return { total: discountedTotal(order), shipping: shippingCents(order) };
}
