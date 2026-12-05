/**
 * `use:menuKeys` on a <details> dropdown of links: Arrow Down and Up (and Home, End) move between its links, and Escape closes
 * it and puts focus back on its toggle, so a keyboard user is never left on a link that just disappeared. Tab still works as
 * in any list of links (the dropdown is a disclosure, not an ARIA menu).
 */
export function menuKeys(node: HTMLDetailsElement) {
	const onKey = (e: KeyboardEvent) => {
		if (!node.open) return;
		const summary = node.querySelector('summary');
		if (e.key === 'Escape') {
			e.preventDefault();
			node.open = false;
			summary?.focus();
			return;
		}
		if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
		const items = [...node.querySelectorAll<HTMLElement>('a[href], button:not([disabled])')].filter((el) => !summary?.contains(el));
		if (!items.length) return;
		e.preventDefault();
		const i = items.indexOf(document.activeElement as HTMLElement);
		const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (i + 1) % items.length : i <= 0 ? items.length - 1 : i - 1;
		items[next].focus();
	};
	node.addEventListener('keydown', onKey);
	return { destroy: () => node.removeEventListener('keydown', onKey) };
}
