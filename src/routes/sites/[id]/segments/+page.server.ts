import type { PageServerLoad } from './$types';
import { getSite } from '$lib/server/clients';
import { anonymisedShare, breakdown, historyCoversPrevious, periodFor } from '$lib/server/queries';
import { ctrOf, pctChangeMin } from '$lib/analytics';

const DEVICE_NAME: Record<string, string> = { MOBILE: 'Phone', DESKTOP: 'Desktop', TABLET: 'Tablet' };

export const load: PageServerLoad = async ({ params, parent }) => {
	const { days } = await parent();
	const site = getSite(Number(params.id))!;
	const p = periodFor(site, days);
	// changes only against a stored previous period, and only from a base of 10 clicks or more
	const comparable = historyCoversPrevious(site, p.prevStart);
	const shape = (dim: 'country' | 'device') => {
		const prev = comparable ? new Map(breakdown(site.id, p.prevStart, p.prevEnd, dim).map((r) => [r.key, r])) : null;
		return breakdown(site.id, p.start, p.end, dim).map((r) => ({
			key: dim === 'country' ? r.key.toUpperCase() : r.key,
			name: dim === 'country' ? r.key.toUpperCase() : (DEVICE_NAME[r.key] ?? r.key),
			clicks: r.clicks,
			impressions: r.impressions,
			ctr: ctrOf(r),
			position: r.position,
			clicksDelta: prev ? pctChangeMin(r.clicks, prev.get(r.key)?.clicks ?? 0, 10) : null
		}));
	};
	return { countries: shape('country'), devices: shape('device'), comparable, anonShare: anonymisedShare(site.id, p.start, p.end) };
};
