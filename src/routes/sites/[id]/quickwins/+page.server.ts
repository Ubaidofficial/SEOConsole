import type { PageServerLoad } from './$types';
import { getSite } from '$lib/server/clients';
import { quickWins } from '$lib/server/quickwins';
import { hiddenStates } from '$lib/server/actions';

export const load: PageServerLoad = async ({ params, parent }) => {
	const { days } = await parent();
	const site = getSite(Number(params.id))!;
	const q = quickWins(site, days);
	const states = hiddenStates(site.id);
	return { ...q, groups: q.groups.map((g) => ({ ...g, rows: g.rows.map((r) => ({ ...r, state: r.key ? (states.get(r.key) ?? null) : null })) })) };
};
