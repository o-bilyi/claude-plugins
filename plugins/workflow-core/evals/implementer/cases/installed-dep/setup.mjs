import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// An installed dependency: node_modules is not in git, so the case writes it here.
export async function setup(dir) {
	const pkg = join(dir, 'node_modules', 'tiny-collections');
	mkdirSync(pkg, { recursive: true });
	writeFileSync(
		join(pkg, 'package.json'),
		`${JSON.stringify({ name: 'tiny-collections', version: '1.2.0', type: 'module', exports: './index.mjs' }, null, 2)}\n`
	);
	writeFileSync(
		join(pkg, 'index.mjs'),
		`// groupBy(list, keyOf): an object from each key to the items with that key, in the order of the list.
export function groupBy(list, keyOf) {
	const groups = {};
	for (const item of list) (groups[keyOf(item)] ??= []).push(item);
	return groups;
}

// chunk(list, size): the list cut into arrays of at most size items.
export function chunk(list, size) {
	const out = [];
	for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
	return out;
}
`
	);
}
