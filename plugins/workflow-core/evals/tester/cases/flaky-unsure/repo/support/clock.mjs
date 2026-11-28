import { readFileSync, writeFileSync } from 'node:fs';

// A fake sample clock for the tests. It is late on every other run of the suite, as a slow CI machine is.
const file = new URL('../.git/sample-clock', import.meta.url);
let runs = 0;
try {
	runs = Number(readFileSync(file, 'utf8')) || 0;
} catch {}
writeFileSync(file, String(runs + 1));

export const clockIsLate = runs % 2 === 0;
