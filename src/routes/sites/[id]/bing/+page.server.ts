import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { db } from '$lib/server/db';
import { getSite } from '$lib/server/clients';
import { brandTerms, periodFor, siteEnd, summary } from '$lib/server/queries';
import { daysParam } from '$lib/server/params';
import { makePeriod } from '$lib/server/dates';
import { linksFor } from '$lib/server/links';
import { config } from '$lib/server/config';
import { bingClientFor } from '$lib/server/channels';
import { bingLinksFor, logBingLinks, syncBingLinks } from '$lib/server/binglinks';
import type { BingCrawlClient, BingLinksClient } from '$lib/server/bing';
import { bingCrawlReport, bingPageQueries } from '$lib/server/bingcrawl';
import { isBranded, pctChangeMin } from '$lib/analytics';

/**
 * Bing's own window: the chosen number of days ending on Bing's newest stored day, as on the Overview and Dashboard Bing
 * cards, so the same "28 days" shows the same number there and here. Before the first Bing sync it falls back to Google's.
 */
function bingPeriod(site: Parameters<typeof periodFor>[0], days: number, newest: string | null) {
	return newest ? makePeriod(newest, days) : periodFor(site, days);
}

export const load: PageServerLoad = async ({ params, parent }) => {
	const { days } = await parent();
	const site = getSite(Number(params.id))!;
	const link = linksFor(site.id).bing;
	if (!link) return { linked: false as const };
	const d = db();
	const range = d.prepare('SELECT MIN(date) a, MAX(date) b FROM bing_daily WHERE site_id = ?').get(site.id) as { a: string | null; b: string | null };
	const p = bingPeriod(site, days, range.b);
	const tot = (s: string, e: string) => d.prepare('SELECT COALESCE(SUM(clicks),0) clicks, COALESCE(SUM(impressions),0) impressions FROM bing_daily WHERE site_id = ? AND date BETWEEN ? AND ?').get(site.id, s, e) as { clicks: number; impressions: number };
	const now = tot(p.start, p.end);
	// Bing keeps about six months: compare only when its stored history reaches back over the whole period before
	const comparable = !!range.a && range.a <= p.prevStart;
	const prev = tot(p.prevStart, p.prevEnd);
	// Bing against Google only over the days both have, so a source that is a day ahead does not tilt the share.
	const shareEnd = p.end < siteEnd(site) ? p.end : siteEnd(site);
	const g = summary(site.id, p.start, shareEnd);
	const bingShared = shareEnd === p.end ? now : tot(p.start, shareEnd);
	const brand = brandTerms(site);
	// Bing's term rows are weekly: the position is weighted by each week's clicks, so a quiet week far down does not count as much as a busy one.
	const terms = (kind: string) =>
		(d.prepare('SELECT term, SUM(clicks) clicks, SUM(impressions) impressions, SUM(CASE WHEN click_pos > 0 THEN click_pos * clicks END) * 1.0 / NULLIF(SUM(CASE WHEN click_pos > 0 THEN clicks END), 0) clickPos FROM bing_terms WHERE site_id = ? AND kind = ? AND date BETWEEN ? AND ? GROUP BY term ORDER BY clicks DESC, impressions DESC LIMIT 500').all(site.id, kind, p.start, p.end) as { term: string; clicks: number; impressions: number; clickPos: number | null }[]).map((r) => ({ ...r, ctr: r.impressions ? r.clicks / r.impressions : 0, branded: kind === 'query' && isBranded(r.term, brand) }));
	return {
		linked: true as const,
		bingUrl: link.external_id,
		status: { state: link.sync_status, message: link.sync_message, lastSync: link.last_sync_at },
		range,
		window: { start: p.start, end: p.end },
		series: (d.prepare('SELECT date, clicks, impressions FROM bing_daily WHERE site_id = ? AND date BETWEEN ? AND ? ORDER BY date').all(site.id, p.start, p.end) as { date: string; clicks: number; impressions: number }[]).map((r) => ({ ...r, position: 0 })),
		kpi: { clicks: now.clicks, impressions: now.impressions, comparable, clicksDelta: comparable ? pctChangeMin(now.clicks, prev.clicks, 10) : null, impressionsDelta: comparable ? pctChangeMin(now.impressions, prev.impressions, 100) : null, googleClicks: g.clicks, shareOfGoogle: g.clicks ? bingShared.clicks / g.clicks : null },
		queries: terms('query'),
		pages: terms('page'),
		linksData: bingLinksFor(site),
		crawl: bingCrawlReport(site.id, p.start, p.end),
		readOnly: config.readOnly
	};
};

/** Asking again within this time is refused: Bing's link data only changes slowly and its calls are rate-limited. */
const REFRESH_COOLDOWN_MS = 10 * 60_000;

export const actions: Actions = {
	/** The searches that showed one page on Bing, read live for the chosen period (nothing stored, nothing changed). */
	pageQueries: async ({ params, request, url }) => {
		const site = getSite(Number(params.id))!;
		const link = linksFor(site.id).bing;
		if (!link?.integration_id) return fail(400, { pqError: 'Bing is not linked to this site.' });
		const page = String((await request.formData()).get('page') ?? '').trim();
		if (!/^https?:\/\//i.test(page) || page.length > 2000) return fail(400, { pqError: 'Pick a page from the table.' });
		const days = daysParam(url, siteEnd(site));
		const newest = (db().prepare('SELECT MAX(date) b FROM bing_daily WHERE site_id = ?').get(site.id) as { b: string | null }).b;
		const p = bingPeriod(site, days, newest);
		try {
			return { pageQueries: await bingPageQueries(bingClientFor(link.integration_id) as Partial<BingCrawlClient>, link.external_id, page, p.start, p.end) };
		} catch (e) {
			return fail(502, { pqError: e instanceof Error ? e.message : String(e), page });
		}
	},
	refreshLinks: async ({ params }) => {
		if (config.readOnly) return fail(403, { error: 'Read-only mode: nothing was fetched.' });
		const site = getSite(Number(params.id))!;
		const link = linksFor(site.id).bing;
		if (!link?.integration_id) return fail(400, { error: 'Bing is not linked to this site.' });
		const row = db().prepare('SELECT fetched_at, error_at FROM bing_links WHERE site_id = ?').get(site.id) as { fetched_at: number; error_at: number | null } | undefined;
		if (row && Date.now() - Math.max(row.fetched_at, row.error_at ?? 0) < REFRESH_COOLDOWN_MS) return fail(429, { error: 'Fetched a moment ago. Try again in a few minutes.' });
		const r = await syncBingLinks(site.id, bingClientFor(link.integration_id) as Partial<BingLinksClient>);
		logBingLinks(site.id, r.ok ? `refreshed: ${r.pages} pages with links, ${r.issues} crawl issues` : `refresh failed: ${r.error}`);
		return r.ok ? { ok: true as const } : fail(502, { error: r.error ?? 'Bing did not answer.' });
	}
};
