import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { allSites } from '$lib/server/queries';
import { displayName } from '$lib/server/clients';

/**
 * The sites the command palette (⌘K) lists: every site this person may open, by name, as the site switcher has them. Fetched the
 * first time the palette opens, so pages do not carry the list on every load.
 */
export const GET: RequestHandler = ({ locals }) => {
	const scope = locals.user?.siteIds ?? null;
	const sites = allSites()
		.filter((s) => !scope || scope.includes(s.id))
		.map((s) => ({ id: s.id, name: s.label || displayName(s.site_url) }))
		.sort((a, b) => a.name.localeCompare(b.name));
	return json({ sites });
};
