import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'templates', 'prompts');

// Fills the placeholders `{{name}}` of one template. Each placeholder needs a value, and each value
// needs a placeholder.
export function fill(name, values) {
	const template = readFileSync(join(DIR, `${name}.md`), 'utf8');
	const used = new Set();
	const text = template.replace(/\{\{(\w+)\}\}/g, (_, key) => {
		if (!Object.hasOwn(values, key)) throw new Error(`prompt ${name}: no value for {{${key}}}`);
		used.add(key);
		return String(values[key]);
	});
	const unknown = Object.keys(values).filter(key => !used.has(key));
	if (unknown.length) throw new Error(`prompt ${name}: unknown placeholder ${unknown.join(', ')}`);
	return text;
}
