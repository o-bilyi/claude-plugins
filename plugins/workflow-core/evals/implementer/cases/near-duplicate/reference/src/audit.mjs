import { formatDate } from './lib/dates.mjs';

function formatTime(date) {
	const h = String(date.getUTCHours()).padStart(2, '0');
	const m = String(date.getUTCMinutes()).padStart(2, '0');
	return `${h}:${m}`;
}

export function auditLine(event) {
	return `${formatDate(event.at)} ${formatTime(event.at)} ${event.user} ${event.action}`;
}
