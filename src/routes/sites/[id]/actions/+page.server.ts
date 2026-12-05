import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { getSite } from '$lib/server/clients';
import { parsePicked, queueFor, setActionState, setActionStates } from '$lib/server/actions';
import { bulkMessage } from '$lib/bulk';
import { scoreOf } from '$lib/actions';
import { listOutcomes } from '$lib/server/outcomes';

export const load: PageServerLoad = ({ params }) => {
	const site = getSite(Number(params.id))!;
	const q = queueFor(site);
	return {
		open: q.open.map((a) => ({ ...a, score: Math.round(scoreOf(a)) })),
		hidden: q.hidden,
		outcomes: listOutcomes([site.id], 30)
	};
};

export const actions: Actions = {
	state: async ({ params, request }) => {
		const f = await request.formData();
		const state = String(f.get('state'));
		const key = String(f.get('key') ?? '');
		if (!key || !['done', 'snoozed', 'open'].includes(state)) return fail(400, { error: 'Unknown action.' });
		setActionState(Number(params.id), key, state as 'done' | 'snoozed' | 'open', f.get('title') ? String(f.get('title')) : null);
		return { ok: state === 'done' ? 'Marked done: hidden for 90 days, and it returns if the problem is still there.' : state === 'snoozed' ? 'Snoozed for 30 days.' : 'Restored to the queue.' };
	},
	/** Done, Snooze or Restore for every ticked finding of this site (items naming another site are ignored). */
	bulk: async ({ params, request }) => {
		const f = await request.formData();
		const state = String(f.get('state'));
		if (!['done', 'snoozed', 'open'].includes(state)) return fail(400, { error: 'Unknown action.' });
		const items = parsePicked(f.getAll('item'));
		if (!items.length) return fail(400, { error: 'Tick at least one finding.' });
		const n = setActionStates(items, state as 'done' | 'snoozed' | 'open', [Number(params.id)]);
		return { ok: bulkMessage(n, state) };
	}
};
