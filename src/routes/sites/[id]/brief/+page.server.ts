import type { PageServerLoad } from './$types';
import { getSite } from '$lib/server/clients';
import { contentBrief, pageTopQueries } from '$lib/server/brief';
import { hostsMatch } from '$lib/server/hosts';

export const load: PageServerLoad = ({ params, url }) => {
	const site = getSite(Number(params.id))!;
	const q = (url.searchParams.get('q') ?? '').trim();
	const page = (url.searchParams.get('page') ?? '').trim();
	const validPage = page && /^https?:\/\//.test(page) && hostsMatch(page, site.site_url) ? page : undefined;
	// Opened from a page with no search named: brief the search that page is shown for most, and offer its next few.
	const forPage = validPage ? pageTopQueries(site, validPage) : [];
	const query = q || forPage[0]?.query || '';
	return { q: query, page: validPage ?? null, forPage, picked: !q && !!query, brief: query ? contentBrief(site, query, { page: validPage }) : null };
};
