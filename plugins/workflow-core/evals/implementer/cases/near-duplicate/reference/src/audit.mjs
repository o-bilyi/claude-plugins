import { formatDateTime } from './time.mjs';

export function auditLine(event) {
	return `${formatDateTime(event.at)} ${event.user} ${event.action}`;
}
