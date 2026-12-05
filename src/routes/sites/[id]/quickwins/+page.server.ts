import type { PageServerLoad } from './$types';
import { getSite } from '$lib/server/clients';
import { quickWins } from '$lib/server/quickwins';
import { hiddenStates } from '$lib/server/actions';

export const load: PageServerLoad = async ({ params, parent }) => {
	const { days } = await parent();
	const site = getSite(Number(params.id))!;
	const q = quickWins(site, days);
	const states = hiddenStates(site.id);
	// Rows marked Done or Snoozed on Actions sink to the bottom of their group and leave its count, so the totals are what is left to do.
	const groups = q.groups
		.map((g) => {
			const rows = g.rows.map((r) => ({ ...r, state: r.key ? (states.get(r.key) ?? null) : null }));
			const hidden = rows.filter((r) => r.state).length;
			return { ...g, total: Math.max(0, g.total - hidden), hidden, rows: [...rows.filter((r) => !r.state), ...rows.filter((r) => r.state)] };
		})
		.filter((g) => g.total > 0 || g.rows.some((r) => !r.state));
	return { ...q, groups };
};
