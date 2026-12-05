import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getSite } from '$lib/server/clients';
import { addDays } from '$lib/server/dates';
import { fillDays, pageHistory, queryHistory, siteEnd } from '$lib/server/queries';
import { db } from '$lib/server/db';
import { groupHistory } from '$lib/server/groups';

/**
 * kind=split: for one search, each competing page's position week by week (impression-weighted), over the last 16 weeks. Used by the
 * Cannibalization tab to show whether the pages take turns (Google cannot decide) or one is steadily winning.
 */
function splitHistory(siteId: number, query: string, pages: string[], end: string) {
	const WEEKS = 16;
	const start = addDays(end, -(WEEKS * 7 - 1));
	const weeks = Array.from({ length: WEEKS }, (_, i) => addDays(start, i * 7));
	const list = pages.slice(0, 4);
	if (!list.length) return { weeks, pages: [] };
	const rows = db().prepare(`SELECT page, date, SUM(impressions) i, SUM(position * impressions) pw FROM sa_rows WHERE site_id = ? AND query = ? AND date BETWEEN ? AND ? AND page IN (${list.map(() => '?').join(',')}) GROUP BY page, date`).all(siteId, query, start, end, ...list) as { page: string; date: string; i: number; pw: number }[];
	const acc = new Map(list.map((p) => [p, weeks.map(() => ({ i: 0, pw: 0 }))]));
	for (const r of rows) {
		const w = Math.floor((Date.parse(r.date) - Date.parse(start)) / (7 * 86_400_000));
		if (w >= 0 && w < WEEKS) { const c = acc.get(r.page)![w]; c.i += r.i; c.pw += r.pw; }
	}
	return { weeks, pages: list.map((p) => ({ page: p, positions: acc.get(p)!.map((c) => (c.i ? c.pw / c.i : null)) })) };
}

export const GET: RequestHandler = ({ params, url }) => {
	const site = getSite(Number(params.id));
	if (!site) return json([], { status: 404 });
	const kind = url.searchParams.get('kind');
	const value = url.searchParams.get('value') ?? '';
	const end = siteEnd(site);
	const start = addDays(end, -Math.min(600, Number(url.searchParams.get('days')) || 480));
	// a keyword bucket (type=bucket) or page group (type=pages), by id: its daily totals
	if (kind === 'group') return json(fillDays(groupHistory(site, url.searchParams.get('type') === 'pages' ? 'pages' : 'bucket', Number(value), start, end), start, end));
	if (kind === 'split') return json(splitHistory(site.id, value, url.searchParams.getAll('page'), end));
	if (kind === 'pages') {
		// which of the site's pages rank for one search, over the selected period
		const from = addDays(end, -(Math.min(480, Number(url.searchParams.get('period')) || 28) - 1));
		return json(db().prepare('SELECT page, SUM(clicks) clicks, SUM(impressions) impressions, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) position FROM sa_rows WHERE site_id = ? AND query = ? AND date BETWEEN ? AND ? GROUP BY page ORDER BY impressions DESC LIMIT 10').all(site.id, value, from, end));
	}
	if (kind === 'queries') {
		// the searches one page is shown for, over the selected period, most impressions first (the Pages tab's row detail)
		const from = addDays(end, -(Math.min(480, Number(url.searchParams.get('period')) || 28) - 1));
		return json(db().prepare('SELECT query, SUM(clicks) clicks, SUM(impressions) impressions, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) position FROM sa_rows WHERE site_id = ? AND page = ? AND date BETWEEN ? AND ? GROUP BY query ORDER BY impressions DESC LIMIT 10').all(site.id, value, from, end));
	}
	if (kind === 'lost') {
		// the searches one page lost between two windows (the Decay tab's row detail), the biggest loss first
		const d = (k: string) => { const v = url.searchParams.get(k) ?? ''; return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null; };
		const [s, e, bs, be] = [d('start'), d('end'), d('bstart'), d('bend')];
		if (!s || !e || !bs || !be) return json([], { status: 400 });
		return json(db().prepare(`SELECT query, SUM(CASE WHEN date BETWEEN @s AND @e THEN clicks ELSE 0 END) clicks, SUM(CASE WHEN date BETWEEN @bs AND @be THEN clicks ELSE 0 END) before,
			SUM(CASE WHEN date BETWEEN @bs AND @be THEN clicks ELSE 0 END) - SUM(CASE WHEN date BETWEEN @s AND @e THEN clicks ELSE 0 END) lost,
			SUM(CASE WHEN date BETWEEN @s AND @e THEN position * impressions END) * 1.0 / NULLIF(SUM(CASE WHEN date BETWEEN @s AND @e THEN impressions END), 0) position,
			SUM(CASE WHEN date BETWEEN @bs AND @be THEN position * impressions END) * 1.0 / NULLIF(SUM(CASE WHEN date BETWEEN @bs AND @be THEN impressions END), 0) positionBefore
			FROM sa_rows WHERE site_id = @site AND page = @page AND (date BETWEEN @s AND @e OR date BETWEEN @bs AND @be) GROUP BY query HAVING lost > 0 ORDER BY lost DESC LIMIT 10`).all({ s, e, bs, be, site: site.id, page: value }));
	}
	return json(fillDays(kind === 'page' ? pageHistory(site.id, value, start, end) : queryHistory(site.id, value, start, end), start, end));
};
