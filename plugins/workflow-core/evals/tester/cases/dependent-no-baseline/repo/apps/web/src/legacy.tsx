export function initWidgets(): void {
	const root = document.getElementById('app');
	if (!root) return;
	// eslint-disable-next-line
	jQuery(root).fadeIn();
}
