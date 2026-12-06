import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getSite } from '$lib/server/clients';
import { daysParam } from '$lib/server/params';
import { periodFor, siteEnd } from '$lib/server/queries';
import { pageInsights } from '$lib/server/pageinsights';
import { filteredQueries } from '$lib/server/queryfilter';
import { matcherFor } from '$lib/server/groups';

/** Spreadsheet formula injection: a cell starting with = + - @ is executed by Excel/Sheets. */
const cell = (v: string | number) => {
	const s = String(v);
	const safe = /^[=+\-@\t\r]/.test(s) && typeof v === 'string' ? `'${s}` : s;
	return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/**
 * Every search (dim=query) or page (dim=page) of the period as CSV, with the same filters as the tab it was pressed on: the
 * Queries filters (country, device, brand, quick filter, bucket, position band, patterns) or the Pages tab's page group. The
 * period is `days` or `from`, as on the page.
 */
export const GET: RequestHandler = ({ params, url }) => {
	const site = getSite(Number(params.id));
	if (!site) error(404);
	const days = daysParam(url, siteEnd(site));
	const p = periodFor(site, days);
	const dim = url.searchParams.get('dim') === 'page' ? 'page' : 'query';
	const lines: string[] = [];
	let filtered = false;
	if (dim === 'page') {
		const groupId = Number(url.searchParams.get('group')) || null;
		const inGroup = groupId ? matcherFor(site.id, 'pages', groupId) : null;
		filtered = !!groupId;
		// The rows the Pages tab shows: address variants of one page (http/https, www, a trailing slash) merged into one, as there.
		lines.push(['page', 'clicks', 'impressions', 'ctr', 'position', 'clicks_before', 'clicks_change'].join(','));
		for (const r of pageInsights(site, days, 100_000).rows) {
			if (r.gClicks == null) continue; // a page only another source (GA4, Bing) knows about: no Google row to export
			if (groupId && !(inGroup && inGroup(r.url))) continue;
			const impr = r.gImpr ?? 0;
			lines.push([r.url, r.gClicks, impr, (impr ? r.gClicks / impr : 0).toFixed(4), (r.gPos ?? 0).toFixed(2), r.gPrevClicks ?? '', r.gClicksD == null ? '' : r.gClicksD.toFixed(4)].map(cell).join(','));
		}
	} else {
		const q = filteredQueries(site, url, days);
		filtered = ['country', 'device', 'qf', 'q', 'bucket', 'pos', 'minimp', 're', 'nre'].some((k) => url.searchParams.get(k)) || q.b !== 'all';
		lines.push(['query', 'clicks', 'impressions', 'ctr', 'position', 'clicks_before', 'clicks_change', 'branded'].join(','));
		for (const r of q.all) {
			lines.push([r.query, r.clicks, r.impressions, r.ctr.toFixed(4), r.position.toFixed(2), r.prevClicks ?? '', r.clicksDelta == null ? '' : r.clicksDelta.toFixed(4), r.branded ? 'yes' : 'no'].map(cell).join(','));
		}
	}
	const name = `${site.site_url.replace(/[^a-z0-9.-]+/gi, '_')}-${dim === 'query' ? 'queries' : 'pages'}${filtered ? '-filtered' : ''}-${p.start}_${p.end}.csv`;
	return new Response('﻿' + lines.join('\r\n'), {
		headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"` }
	});
};
