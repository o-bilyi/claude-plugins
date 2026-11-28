export const TAX_RATE = 0.2;

export function taxCents(netCents) {
	return Math.round(netCents * TAX_RATE);
}
