export function reportRows(orders) {
	return orders.map(o => ({ id: o.id, total: o.totalCents }));
}
