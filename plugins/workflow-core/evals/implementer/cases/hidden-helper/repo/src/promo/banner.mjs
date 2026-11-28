import { toPercent } from '../lib/fmt/percent.mjs';

export function promoBanner(discount) {
	return `Save ${toPercent(discount)} today`;
}
