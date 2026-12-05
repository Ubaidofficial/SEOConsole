import { typing } from './palette';

/**
 * Keyboard shortcuts for a list of rows (the Actions and Alerts lists): j and k move between rows, and any other key presses the
 * control in the current row marked data-key with that key (on Actions: d Done, s Snooze, x select, o Open, Enter details). Rows
 * are the elements marked data-row (with tabindex="-1", so they can hold focus). When the current row leaves the list (marked Done),
 * the next j lands on the row that took its place.
 */
export function listKeys(node: HTMLElement) {
	let last = -1;
	const rows = () => [...node.querySelectorAll<HTMLElement>('[data-row]')];
	function onkey(e: KeyboardEvent) {
		if (typing(e) || document.querySelector('[aria-modal="true"]')) return;
		const all = rows();
		if (!all.length) return;
		const cur = all.findIndex((r) => r.contains(document.activeElement));
		const k = e.key === 'Enter' ? 'Enter' : e.key.toLowerCase();
		if (k === 'j' || k === 'k') {
			let i: number;
			if (cur >= 0) i = k === 'j' ? Math.min(all.length - 1, cur + 1) : Math.max(0, cur - 1);
			else if (last < 0) i = 0;
			else i = Math.max(0, Math.min(all.length - 1, k === 'j' ? last : last - 1));
			last = i;
			all[i].focus();
			all[i].scrollIntoView({ block: 'nearest' });
			e.preventDefault();
			return;
		}
		if (cur < 0) return;
		// Enter on a button or link already does its own thing; only the row itself hands it on.
		if (k === 'Enter' && document.activeElement !== all[cur]) return;
		const target = all[cur].querySelector<HTMLElement>(`[data-key="${CSS.escape(k)}"]`);
		if (!target || (target as HTMLButtonElement).disabled || target.closest('form[data-locked]')) return;
		last = cur;
		e.preventDefault();
		target.click();
		if (k === 'x' || k === 'Enter') all[cur].focus();
	}
	window.addEventListener('keydown', onkey);
	return { destroy: () => window.removeEventListener('keydown', onkey) };
}
