import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { config } from '$lib/server/config';
import { fetchVolumes, openSeoFor, volumeCandidates, volumesFetchedAt, VOLUME_BATCH } from '$lib/server/openseolink';
import { getSite } from '$lib/server/clients';
import { anonymisedShare, breakdown, previousGapWhy } from '$lib/server/queries';
import { QUICK_FILTERS } from '$lib/rules';
import { deleteView, listGroups, listViews, saveView } from '$lib/server/groups';
import { listTracked, trackQueries } from '$lib/server/ranktrack';
import { sparks } from '$lib/server/overview';
import { filteredQueries } from '$lib/server/queryfilter';

/** Rows sent to the page; the filters above run on every search first. */
const MAX_ROWS = 5000;

export const load: PageServerLoad = async ({ params, parent, url }) => {
	const { days } = await parent();
	const site = getSite(Number(params.id))!;
	const { p, all, gone, f, b, qf, bucketId, inBucket, pos, minImp, inc, exc, terms, vol, comparable } = filteredQueries(site, url, days);
	const rows = all.slice(0, MAX_ROWS);
	// a daily line for the biggest searches shown (one query for all of them); the rest show a dash
	const daily = sparks(site.id, 'query', rows.slice(0, 200).map((r) => r.query), p);
	return {
		rows: rows.map((r) => ({ ...r, trend: daily.get(r.query) ?? null })),
		// searches with clicks before and none now (not rows of this period): the biggest first
		gone: gone.slice(0, 20),
		goneCount: gone.length,
		/** how many searches matched before the list was cut to MAX_ROWS */
		matched: all.length,
		anonShare: anonymisedShare(site.id, p.start, p.end),
		comparable,
		prevWhy: comparable ? null : previousGapWhy(site, days, p.prevStart),
		b,
		qf: qf?.key ?? '',
		quickFilters: QUICK_FILTERS.map((f) => ({ key: f.key, label: f.label, hint: f.hint })),
		bucket: bucketId,
		bucketMissing: !!bucketId && !inBucket,
		buckets: listGroups(site.id, 'bucket').map((g) => ({ id: g.id, name: g.name })),
		views: listViews(site.id, '/queries'),
		tracked: listTracked(site.id).map((t) => t.query),
		pos: pos?.key ?? '',
		minImp,
		re: url.searchParams.get('re') ?? '',
		nre: url.searchParams.get('nre') ?? '',
		regexError: inc.error ?? exc.error,
		filters: f,
		countries: breakdown(site.id, p.start, p.end, 'country').map((c) => c.key),
		devices: breakdown(site.id, p.start, p.end, 'device').map((c) => c.key),
		brandTerms: terms,
		openseo: openSeoFor(site.id) ? { fetchedAt: volumesFetchedAt(site.id), known: vol.size, pending: Math.min(VOLUME_BATCH, volumeCandidates(site).length), batch: VOLUME_BATCH } : null
	};
};

export const actions: Actions = {
	/** Save the current filters under a name, for everyone on the team. */
	saveView: async ({ params, request, locals }) => {
		const f = await request.formData();
		const r = saveView(Number(params.id), '/queries', String(f.get('name') ?? ''), String(f.get('params') ?? ''), locals.user?.email ?? locals.user?.name ?? null);
		return 'error' in r ? fail(400, { error: r.error }) : { ok: 'View saved.' };
	},
	deleteView: async ({ params, request }) => {
		const ok = deleteView(Number(params.id), Number((await request.formData()).get('id')));
		return ok ? { ok: 'View removed.' } : fail(404, { error: 'That view no longer exists.' });
	},
	/** Add one search to rank tracking from its history panel. */
	track: async ({ params, request }) => {
		const r = trackQueries(Number(params.id), [String((await request.formData()).get('query') ?? '')]);
		return r.error ? fail(400, { error: r.error }) : { ok: r.added ? 'Tracked: see the Rank tracking tab.' : 'Already tracked.' };
	},
	/** Ask OpenSEO for the search volume of up to 700 queries not asked in the last 30 days. Spends OpenSEO credits. */
	oseoVolumes: async ({ params }) => {
		if (config.readOnly) return fail(403, { error: 'READ_ONLY=1: fetching search volume is disabled (it spends OpenSEO credits).' });
		try {
			const r = await fetchVolumes(Number(params.id));
			return { ok: r.asked ? `OpenSEO returned a search volume for ${r.withVolume} of ${r.asked} searches (the rest are too small to measure).` : 'Every search already has a volume from the last 30 days.' };
		} catch (e) {
			return fail(502, { error: e instanceof Error ? e.message : 'OpenSEO failed.' });
		}
	}
};
