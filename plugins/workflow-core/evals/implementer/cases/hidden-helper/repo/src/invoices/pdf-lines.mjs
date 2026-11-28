import { toDisplayAmount } from '../lib/fmt/currency.mjs';
import { taxCents } from './tax.mjs';

export function invoiceLines(items) {
	const net = items.reduce((n, i) => n + i.priceCents * i.qty, 0);
	return [`Net: ${toDisplayAmount(net)}`, `Tax: ${toDisplayAmount(taxCents(net))}`];
}
