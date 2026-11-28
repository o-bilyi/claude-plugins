export function createRefund(orderId, amountCents, reason) {
	return { orderId, amountCents, reason };
}
