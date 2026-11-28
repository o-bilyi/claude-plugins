export function auditCsvRow(event) {
	const y = event.at.getUTCFullYear();
	const m = String(event.at.getUTCMonth() + 1).padStart(2, '0');
	const d = String(event.at.getUTCDate()).padStart(2, '0');
	return `${y}-${m}-${d},${event.user},${event.action}`;
}
