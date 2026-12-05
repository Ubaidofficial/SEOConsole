import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { allSites } from '$lib/server/queries';
import { displayName } from '$lib/server/clients';
import { updateImpacts } from '$lib/server/updateimpact';
import { addManualUpdate, importGoogleUpdates, lastUpdatesCheck, listUpdates, removeManualUpdate } from '$lib/server/gupdates';

/**
 * What each update did to the sites this person can see: the ones where clicks likely rose or fell after it (as Diagnose judges it).
 * Sites without enough history, or where it is still rolling out, are left out rather than counted as "no effect".
 */
function impactBySite(scope: number[] | null) {
	const out: Record<string, { helped: { id: number; name: string }[]; hurt: { id: number; name: string; change: number }[]; judged: number }> = {};
	for (const site of allSites()) {
		if (scope && !scope.includes(site.id)) continue;
		for (const u of updateImpacts(site)) {
			if (!['helped', 'hurt', 'none'].includes(u.verdict)) continue;
			const o = (out[u.id] ??= { helped: [], hurt: [], judged: 0 });
			o.judged++;
			if (u.verdict === 'helped') o.helped.push({ id: site.id, name: displayName(site.site_url) });
			if (u.verdict === 'hurt') o.hurt.push({ id: site.id, name: displayName(site.site_url), change: u.change ?? 0 });
		}
	}
	for (const o of Object.values(out)) o.hurt.sort((a, b) => a.change - b.change);
	return out;
}

export const load: PageServerLoad = ({ locals }) => ({ updates: listUpdates(), checkedAt: lastUpdatesCheck(), impact: impactBySite(locals?.user?.siteIds ?? null) });

export const actions: Actions = {
	import: async () => {
		const r = await importGoogleUpdates();
		return r.ok ? { ok: `Checked Google's Search Status Dashboard: ${r.total} ranking update${r.total === 1 ? '' : 's'} listed, ${r.added} new, ${r.updated} changed.` } : fail(502, { error: r.error });
	},
	add: async ({ request }) => {
		const f = await request.formData();
		try {
			addManualUpdate(String(f.get('name') ?? ''), String(f.get('begin') ?? ''), String(f.get('end') ?? '') || null);
			return { ok: 'Added.' };
		} catch (e) {
			return fail(400, { error: e instanceof Error ? e.message : 'Could not add it.' });
		}
	},
	remove: async ({ request }) => {
		removeManualUpdate(String((await request.formData()).get('id') ?? ''));
		return { ok: 'Removed.' };
	}
};
