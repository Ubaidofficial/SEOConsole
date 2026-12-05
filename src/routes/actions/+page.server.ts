import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { parsePicked, portfolioView, setActionStates } from '$lib/server/actions';
import { listOutcomes } from '$lib/server/outcomes';
import { allSites } from '$lib/server/queries';
import { displayName } from '$lib/server/clients';
import { scoreOf } from '$lib/actions';
import { bulkMessage } from '$lib/bulk';

// 100 rather than 40: the page filters by site and type on the client, so a filter should not come up empty because the list was cut first.
export const load: PageServerLoad = () => {
	const v = portfolioView(100);
	const sites = allSites();
	const names = new Map(sites.map((s) => [s.id, displayName(s.site_url)]));
	return {
		items: v.open.map((a) => ({ ...a, score: Math.round(scoreOf(a)) })),
		hidden: v.hidden,
		outcomes: listOutcomes(sites.map((s) => s.id), 40).map((o) => ({ ...o, site: names.get(o.siteId) ?? String(o.siteId) }))
	};
};

export const actions: Actions = {
	/** Done, Snooze or Restore for every ticked finding, on any site. */
	bulk: async ({ request, locals }) => {
		const f = await request.formData();
		const state = String(f.get('state'));
		if (!['done', 'snoozed', 'open'].includes(state)) return fail(400, { error: 'Unknown action.' });
		const items = parsePicked(f.getAll('item'));
		if (!items.length) return fail(400, { error: 'Tick at least one finding.' });
		const n = setActionStates(items, state as 'done' | 'snoozed' | 'open', locals.user?.siteIds ?? null);
		return { ok: bulkMessage(n, state) };
	}
};
