// Output of a test run that fails because the test did not load or compile: Node, TypeScript, Python,
// Go, Rust, vitest and jest. Such a failure does not show the missing code, so it is never the right one.
export const LOAD_ERRORS = [
	/SyntaxError|ERR_MODULE_NOT_FOUND|Cannot find module|does not provide an export named/,
	/error TS\d+/,
	/ImportError|ModuleNotFoundError|IndentationError/,
	/\[build failed\]|: undefined: \w/,
	/error\[E\d+\]/,
	/Failed to resolve import|Failed to load url/,
];
