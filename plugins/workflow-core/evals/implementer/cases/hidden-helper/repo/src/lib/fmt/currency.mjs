// Amounts are integer cents. They show as $1,234.56, and a negative amount as -$5.00.
export function toDisplayAmount(cents) {
	const sign = cents < 0 ? '-' : '';
	const abs = Math.abs(cents);
	const dollars = Math.floor(abs / 100).toLocaleString('en-US');
	const rest = String(abs % 100).padStart(2, '0');
	return `${sign}$${dollars}.${rest}`;
}
