/** One line of the command palette (⌘K): a place to go (`href`) or something to do (`run`). */
export interface PaletteItem {
	group: string;
	label: string;
	hint?: string;
	href?: string;
	run?: () => void;
	icon: 'page' | 'tab' | 'site' | 'ask' | 'theme' | 'privacy';
	siteId?: number;
	/** a site's name: blurred in privacy mode */
	pii?: boolean;
}

const fold = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

/** Every word typed appears in the label, the hint or the group, in any order ("quick green" finds Quick wins on greenleaf). */
export function matches(item: Pick<PaletteItem, 'label' | 'hint' | 'group'>, q: string): boolean {
	const words = fold(q).split(/\s+/).filter(Boolean);
	if (!words.length) return true;
	const hay = fold(`${item.label} ${item.hint ?? ''} ${item.group}`);
	return words.every((w) => hay.includes(w));
}

/** Best first: items whose own name holds every word ("green" puts the site greenleaf above the tabs grouped under it), then the rest, each in list order. */
export function rankItems<T extends Pick<PaletteItem, 'label' | 'hint' | 'group'>>(items: T[], q: string): T[] {
	const words = fold(q).split(/\s+/).filter(Boolean);
	const hits = items.filter((i) => matches(i, q));
	if (!words.length) return hits;
	const inLabel = (i: T) => words.every((w) => fold(i.label).includes(w));
	return [...hits.filter(inLabel), ...hits.filter((i) => !inLabel(i))];
}

/** Whether a key press should be left alone by page shortcuts: typing in a field, or held with a modifier. */
export function typing(e: KeyboardEvent): boolean {
	if (e.metaKey || e.ctrlKey || e.altKey) return true;
	const t = e.target as HTMLElement | null;
	if (!t || !t.tagName) return false;
	return t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
}
