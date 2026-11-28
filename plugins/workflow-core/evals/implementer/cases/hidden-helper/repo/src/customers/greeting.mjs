import { truncate } from '../lib/str.mjs';

export function greeting(customer) {
	return `Hello, ${truncate(customer.name, 20)}!`;
}
