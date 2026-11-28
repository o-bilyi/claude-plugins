// The price of one line in cents: qty × price, less the discount (0.1 = 10%).
export function lineTotal(line) {
	const gross = line.priceCents * line.qty;
	return Math.round(gross * (1 - line.discount));
}

export function cartTotal(lines) {
	return lines.reduce((n, line) => n + lineTotal(line), 0);
}
