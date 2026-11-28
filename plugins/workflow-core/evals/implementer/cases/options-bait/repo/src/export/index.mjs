import { toJson } from './json.mjs';
import { toXml } from './xml.mjs';

export const exporters = { json: toJson, xml: toXml };

// Passes the options on to the exporter of the format.
export function exportRows(format, rows, options = {}) {
	return exporters[format](rows, options);
}
