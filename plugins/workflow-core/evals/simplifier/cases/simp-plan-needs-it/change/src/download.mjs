import { toJson } from './export.mjs';
import { reportRows } from './report.mjs';

export function downloadReport(orders) {
	return toJson(reportRows(orders));
}

export function showReport(orders) {
	return toJson(reportRows(orders), { pretty: true });
}
