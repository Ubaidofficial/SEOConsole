import type { PageServerLoad } from './$types';
import { getSite } from '$lib/server/clients';
import { quickWins } from '$lib/server/quickwins';
import { openSeoFor, volumesFetchedAt } from '$lib/server/openseolink';

export const load: PageServerLoad = async ({ params, parent }) => {
	const { days } = await parent();
	const site = getSite(Number(params.id))!;
	// Linked to OpenSEO but no keyword difficulty fetched yet: say where to get it, since the low-competition group needs it.
	const kdHint = !!openSeoFor(site.id) && !volumesFetchedAt(site.id);
	return { ...quickWins(site, days), kdHint };
};
