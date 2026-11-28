export function refundSms(refund) {
	return `Refund ${refund.orderId.slice(0, 8)}: $${(refund.amountCents / 100).toFixed(2)}`;
}
