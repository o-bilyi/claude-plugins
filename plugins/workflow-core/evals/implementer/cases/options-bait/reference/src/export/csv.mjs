function cell(value) {
	const text = String(value);
	return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(rows) {
	if (rows.length === 0) return '';
	const keys = Object.keys(rows[0]);
	const lines = [keys.join(','), ...rows.map(row => keys.map(key => cell(row[key])).join(','))];
	return lines.join('\n');
}
