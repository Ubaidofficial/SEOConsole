import type { PageServerLoad } from './$types';
import { getSite } from '$lib/server/clients';
import { quickWins } from '$lib/server/quickwins';

/** Rows marked Done or Snoozed on Actions sink to the bottom of their group and leave its count, so the totals are what is left to do. */
export const load: PageServerLoad = async ({ params, parent }) => {
	const { days } = await parent();
	return quickWins(getSite(Number(params.id))!, days);
};
