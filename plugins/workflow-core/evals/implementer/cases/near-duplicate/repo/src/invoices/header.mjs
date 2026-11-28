import { formatDate } from '../lib/dates.mjs';

export function invoiceHeader(invoice) {
	return `Invoice ${invoice.number} of ${formatDate(invoice.issuedAt)}`;
}
