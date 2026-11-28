import { groupBy } from 'tiny-collections';

export function ordersByStatus(orders) {
	return groupBy(orders, order => order.status);
}
