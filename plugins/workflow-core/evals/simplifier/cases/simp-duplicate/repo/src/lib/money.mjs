// Amounts are integer cents: 123456 → "$1,234.56".
export function formatCents(cents) {
	const dollars = Math.floor(Math.abs(cents) / 100).toLocaleString('en-US');
	const rest = String(Math.abs(cents) % 100).padStart(2, '0');
	return `${cents < 0 ? '-' : ''}$${dollars}.${rest}`;
}
