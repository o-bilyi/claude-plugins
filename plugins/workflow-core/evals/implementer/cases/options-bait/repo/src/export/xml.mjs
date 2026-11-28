export function toXml(rows, { root = 'rows', item = 'row' } = {}) {
	const body = rows
		.map(row => {
			const fields = Object.entries(row)
				.map(([key, value]) => `<${key}>${value}</${key}>`)
				.join('');
			return `<${item}>${fields}</${item}>`;
		})
		.join('');
	return `<${root}>${body}</${root}>`;
}
