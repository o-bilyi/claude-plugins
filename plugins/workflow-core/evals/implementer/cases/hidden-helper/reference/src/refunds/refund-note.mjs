import { toDisplayAmount } from '../lib/fmt/currency.mjs';
import { shortId } from '../lib/ids.mjs';

export function refundNote(refund) {
	return `Refund for order ${shortId(refund.orderId)}: ${toDisplayAmount(-refund.amountCents)} (${refund.reason})`;
}
