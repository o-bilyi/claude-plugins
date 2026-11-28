import { formatDay } from '../lib/fmt/date.mjs';
import { shortId } from '../lib/ids.mjs';

export function orderSummary(order) {
	return `Order ${shortId(order.id)}: ${order.items.length} item(s), ${formatDay(order.createdAt)}`;
}
