import { db } from './db';
import type { SiteRow } from './clients';
import { addDays, pacificToday } from './dates';
import { brandTerms, dailySeries, fittedCurve, historyCoversPrevious, previousGapWhy, pageTotals, periodFor, queryHistory, siteEnd, queryPageRows, summary, topPages, topQueries } from './queries';
import { MIN_PREV_CLICKS, ctrOf, isBranded, normalizeUrl, pctChange, pctChangeMin } from '../analytics';

/** How long Google's answer about a URL is taken as current (the same two weeks the Actions queue gives blocking evidence). */
export const INSPECTION_EVIDENCE_MAX_AGE_MS = 14 * 86_400_000;
import { buildHeatmap, completeMonths, countryCannibalization, groupPages, localeReport, spansHosts, topicClusters, urlSection } from '../groups';
import { classifyUrl, indexState, withoutFragment, type UrlClass } from '../indexing';
import { classifyIntent, computeMovers, INTENTS, isQuestionQuery, newAndLost, positionBands, projectClicks, trajectoryOf, weeklyTotals, type Intent, type Keyed } from '../trends';
import { AI_ASSISTANTS } from '../ai';
import { linksFor } from './links';
import { PERIODS } from '../periods';
import { SOURCE_ROW_LIMIT } from './ga4';

type Site = Pick<SiteRow, 'id' | 'synced_through' | 'site_url' | 'brand_terms' | 'backfilled_to' | 'backfill_done'>;
const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Whether the previous period can be trusted as a baseline. While history is still downloading, or for a site that has no
 * data before the current period, every query and page would look brand new: +3,600% and "25 winners" that are really just
 * missing data. Same rule the Overview uses (historyCoversPrevious), plus: the previous period must hold something.
 */
export function comparability(site: Site, p: { prevStart: string; prevEnd: string; days: number }): { comparable: boolean; reason: string | null } {
	if (!historyCoversPrevious(site, p.prevStart)) return { comparable: false, reason: site.backfill_done ? `${previousGapWhy(site, p.days, p.prevStart)}, so there is nothing to compare with.` : `The previous ${p.days} days are still being downloaded, so changes against them would be wrong. This clears once the history backfill finishes.` };
	if (summary(site.id, p.prevStart, p.prevEnd).impressions <= 0) return { comparable: false, reason: `There is no data for the ${p.days} days before this period (a new site, or Search Console has none), so there is nothing to compare with.` };
	return { comparable: true, reason: null };
}
const keyedQ = (rows: { query: string; clicks: number; impressions: number; position: number }[]): Keyed[] => rows.map((r) => ({ key: r.query, clicks: r.clicks, impressions: r.impressions, position: r.position }));
const keyedP = (rows: { page: string; clicks: number; impressions: number; position: number }[]): Keyed[] => rows.map((r) => ({ key: r.page, clicks: r.clicks, impressions: r.impressions, position: r.position }));

// ── Trends ───────────────────────────────────────────────────────────────────
export function trendsReport(site: Site, days: number, limit = 25) {
	const p = periodFor(site, days);
	const cmp = comparability(site, p);
	const qNow = topQueries(site.id, p.start, p.end, {}, 100_000);
	const qPrev = cmp.comparable ? topQueries(site.id, p.prevStart, p.prevEnd, {}, 100_000) : [];
	const pNow = topPages(site.id, p.start, p.end, {}, 50_000);
	const pPrev = cmp.comparable ? topPages(site.id, p.prevStart, p.prevEnd, {}, 50_000) : [];
	const terms = brandTerms(site);
	const nonBrand = (rows: typeof qNow) => rows.filter((r) => !isBranded(r.query, terms));
	// Every mover, new and lost query is found first and only the rows are cut to `limit`, so the counts and click sums a page shows
	// are the real ones, not the length of a cut list.
	const nl = cmp.comparable ? newAndLost(keyedQ(qNow), keyedQ(qPrev), { limit: Infinity }) : { added: [], lost: [] };
	const qm = cmp.comparable ? computeMovers(keyedQ(qNow), keyedQ(qPrev), { limit: Infinity }) : { winners: [], losers: [] };
	const pm = cmp.comparable ? computeMovers(keyedP(pNow), keyedP(pPrev), { limit: Infinity }) : { winners: [], losers: [] };
	const moved = (m: { change: number }[]) => ({ n: m.length, clicks: m.reduce((a, r) => a + r.change, 0) });
	const listed = (m: { clicks: number }[]) => ({ n: m.length, clicks: m.reduce((a, r) => a + r.clicks, 0) });
	const totals = { queryWinners: moved(qm.winners), queryLosers: moved(qm.losers), pageWinners: moved(pm.winners), pageLosers: moved(pm.losers), added: listed(nl.added), lost: listed(nl.lost) };
	const prevByQuery = new Map(qPrev.map((r) => [r.query, r]));
	const questions = qNow.filter((r) => isQuestionQuery(r.query));
	const qClicks = qNow.reduce((a, r) => a + r.clicks, 0);
	const qImpr = qNow.reduce((a, r) => a + r.impressions, 0);
	return {
		period: p,
		comparable: cmp.comparable,
		reason: cmp.reason,
		queryMovers: { winners: qm.winners.slice(0, limit), losers: qm.losers.slice(0, limit) },
		pageMovers: { winners: pm.winners.slice(0, limit), losers: pm.losers.slice(0, limit) },
		newQueries: nl.added.slice(0, limit),
		lostQueries: nl.lost.slice(0, limit),
		totals,
		bands: { now: positionBands(nonBrand(qNow)), prev: cmp.comparable ? positionBands(nonBrand(qPrev)) : null },
		questions: {
			count: questions.length,
			clickShare: qClicks ? questions.reduce((a, r) => a + r.clicks, 0) / qClicks : 0,
			impressionShare: qImpr ? questions.reduce((a, r) => a + r.impressions, 0) / qImpr : 0,
			rows: questions.slice(0, limit).map((r) => ({ query: r.query, clicks: r.clicks, impressions: r.impressions, ctr: ctrOf(r), position: r.position, clicksDelta: pctChangeMin(r.clicks, prevByQuery.get(r.query)?.clicks ?? 0, MIN_PREV_CLICKS) }))
		}
	};
}

const WEEKS_HISTORY = 26;
const firstStored = (siteId: number) => (db().prepare('SELECT MIN(date) d FROM site_daily WHERE site_id = ?').get(siteId) as { d: string | null }).d ?? undefined;

/** Weekly site clicks for the last `WEEKS_HISTORY` complete weeks, a projection, and the same weeks a year earlier if stored. */
export function forecastReport(site: Site, horizon = 8) {
	const end = siteEnd(site);
	const start = addDays(end, -(7 * WEEKS_HISTORY) - 365);
	const days = dailySeries(site.id, start, end, false);
	const weekly = weeklyTotals(days, end, WEEKS_HISTORY, firstStored(site.id));
	const projection = projectClicks(weekly, horizon);
	// Same calendar weeks last year, for the projected weeks: a rough read on seasonality the projection does not model.
	let lastYear: { weekEnd: string; clicks: number }[] | null = null;
	if (projection) {
		const byDate = new Map(days.map((d) => [d.date, d.clicks]));
		const out = projection.points.map((pt) => {
			const we = addDays(pt.weekEnd, -364);
			let have = 0;
			let clicks = 0;
			for (let i = 0; i < 7; i++) {
				const v = byDate.get(addDays(we, -i));
				if (v !== undefined) (have++, (clicks += v));
			}
			return { weekEnd: we, clicks, have };
		});
		lastYear = out.every((o) => o.have === 7) ? out.map(({ weekEnd, clicks }) => ({ weekEnd, clicks })) : null;
	}
	return { weekly, projection, lastYear };
}

/** Direction of the weekly clicks of the site's biggest queries over the last 12 weeks. */
export function trajectories(site: Site, n = 15) {
	const end = siteEnd(site);
	const p = periodFor(site, 84);
	const first = firstStored(site.id);
	return topQueries(site.id, p.start, end, {}, n).map((q) => {
		const w = weeklyTotals(queryHistory(site.id, q.query, addDays(end, -84), end), end, 12, first);
		const t = trajectoryOf(w.map((x) => x.clicks));
		return { query: q.query, clicks: q.clicks, direction: t.direction, weeklyChangePct: t.weeklyChangePct == null ? null : r2(t.weeklyChangePct * 100), weekly: w.map((x) => x.clicks) };
	});
}

// ── Month by month, query counts, intent ─────────────────────────────────────
const lastDayOf = (month: string) => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };

/**
 * Complete calendar months, newest last: the site's clicks and impressions each month, the change on the month before, and the pages
 * (and queries) that grew and fell most that month, beyond noise (the same test as the movers view).
 */
export function monthlyReport(site: Site, months = 6, perMonth = 5) {
	const end = site.synced_through ? siteEnd(site) : null;
	const first = firstStored(site.id);
	if (!end || !first) return { months: [] as ReturnType<typeof monthRow>[], note: 'No stored history yet.' };
	const all = completeMonths(first, end);
	if (all.length < 2) return { months: [], note: 'Needs two complete months of stored history.' };
	const keep = all.slice(-(Math.min(Math.max(months, 1), 24) + 1));
	const data = keep.map((m) => {
		const lo = `${m}-01`, hi = lastDayOf(m);
		return { month: m, totals: summary(site.id, lo, hi), pages: topPages(site.id, lo, hi, {}, 50_000), queries: topQueries(site.id, lo, hi, {}, 100_000) };
	});
	function monthRow(i: number) {
		const cur = data[i], prev = data[i - 1];
		const pm = computeMovers(keyedP(cur.pages), keyedP(prev.pages), { limit: perMonth });
		const qm = computeMovers(keyedQ(cur.queries), keyedQ(prev.queries), { limit: perMonth });
		const mv = (m: { key: string; clicks: number; prevClicks: number; change: number }) => ({ key: m.key, clicks: m.clicks, previous: m.prevClicks, change: m.change });
		return {
			month: cur.month, clicks: cur.totals.clicks, impressions: cur.totals.impressions, position: r2(cur.totals.position ?? 0),
			clicksChangePct: prev.totals.clicks ? r2(((cur.totals.clicks - prev.totals.clicks) / prev.totals.clicks) * 100) : null,
			pageWinners: pm.winners.map(mv), pageLosers: pm.losers.map(mv), queryWinners: qm.winners.map(mv), queryLosers: qm.losers.map(mv)
		};
	}
	return { months: data.slice(1).map((_, i) => monthRow(i + 1)), note: null as string | null };
}

/**
 * How many different searches the site was shown for, week by week (complete weeks ending on the newest stored day): all of them,
 * those that brought a click, and those with an average position in the top 10. A growing count with flat clicks usually means
 * new, still low rankings; a shrinking one is lost reach.
 */
export function queryCountReport(site: Site, weeks = 12) {
	const end = site.synced_through ? siteEnd(site) : null;
	if (!end) return { weeks: [] as { weekEnding: string; queries: number; withClicks: number; top10: number; complete: boolean }[] };
	const n = Math.min(Math.max(weeks, 2), 52);
	const start = addDays(end, -(7 * n) + 1);
	const first = firstStored(site.id);
	const rows = db().prepare(`SELECT wk, COUNT(*) queries, SUM(c > 0) withClicks, SUM(pos <= 10) top10 FROM (
			SELECT CAST((julianday(?) - julianday(date)) / 7 AS INTEGER) wk, query, SUM(clicks) c, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) pos
			FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY wk, query HAVING SUM(impressions) > 0
		) GROUP BY wk`).all(end, site.id, start, end) as { wk: number; queries: number; withClicks: number; top10: number }[];
	const byWk = new Map(rows.map((r) => [r.wk, r]));
	const out = [];
	for (let wk = n - 1; wk >= 0; wk--) {
		const weekEnding = addDays(end, -7 * wk);
		const r = byWk.get(wk);
		out.push({ weekEnding, queries: r?.queries ?? 0, withClicks: r?.withClicks ?? 0, top10: r?.top10 ?? 0, complete: !first || addDays(weekEnding, -6) >= first });
	}
	return { weeks: out };
}

/** Clicks and impressions by likely search intent (classifyIntent: English, rule-based), with the biggest searches of each. */
export function intentReport(site: Site, days: number, perIntent = 5) {
	const p = periodFor(site, days);
	const terms = brandTerms(site);
	const rows = topQueries(site.id, p.start, p.end, {}, 100_000);
	const groups = new Map<Intent, typeof rows>(INTENTS.map((i) => [i, []]));
	for (const r of rows) groups.get(classifyIntent(r.query, terms))!.push(r);
	const tc = rows.reduce((a, r) => a + r.clicks, 0) || 1, ti = rows.reduce((a, r) => a + r.impressions, 0) || 1;
	return {
		period: p,
		brandTermsSet: terms.length > 0,
		intents: INTENTS.map((intent) => {
			const g = groups.get(intent)!;
			const c = g.reduce((a, r) => a + r.clicks, 0), i = g.reduce((a, r) => a + r.impressions, 0);
			const pos = i ? g.reduce((a, r) => a + r.position * r.impressions, 0) / i : null;
			return { intent, queries: g.length, clicks: c, impressions: i, clickShare: r2((c / tc) * 100), impressionShare: r2((i / ti) * 100), ctr: i ? r2((c / i) * 100) : null, position: pos == null ? null : r2(pos), top: g.slice(0, perIntent).map((r) => ({ query: r.query, clicks: r.clicks, impressions: r.impressions, position: r2(r.position) })) };
		})
	};
}

// ── Groups, topics, heatmap, locales ─────────────────────────────────────────
export function groupsReport(site: Site, days: number, depth = 1) {
	const p = periodFor(site, days);
	const cmp = comparability(site, p);
	const groups = groupPages(pageTotals(site.id, p.start, p.end, 50_000), cmp.comparable ? pageTotals(site.id, p.prevStart, p.prevEnd, 50_000) : [], depth);
	const terms = brandTerms(site);
	const topics = topicClusters(topQueries(site.id, p.start, p.end, {}, 20_000), { brandTerms: terms });
	return { period: p, comparable: cmp.comparable, reason: cmp.reason, groups, topics };
}

export function heatmapReport(site: Site, by: 'group' | 'page' = 'group', depth = 1) {
	const end = site.synced_through ? siteEnd(site) : null;
	const first = (db().prepare('SELECT MIN(date) d FROM site_daily WHERE site_id = ?').get(site.id) as { d: string | null }).d;
	if (!end || !first) return { months: [] as string[], rows: [] };
	const months = completeMonths(first, end);
	if (months.length < 2) return { months, rows: [] };
	const lo = `${months[0]}-01`;
	const hi = `${months[months.length - 1]}-31`;
	const cells = db()
		.prepare('SELECT substr(date,1,7) month, page, SUM(clicks) clicks FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY month, page')
		.all(site.id, lo, hi) as { month: string; page: string; clicks: number }[];
	const withHost = by === 'group' && spansHosts(cells.map((c) => c.page));
	const keyed = cells.map((c) => ({ key: by === 'group' ? urlSection(c.page, depth, withHost) : c.page, month: c.month, clicks: c.clicks }));
	return { months, rows: buildHeatmap(keyed, months, { limit: by === 'group' ? 30 : 40 }) };
}

export function localesReport(site: Site, days: number) {
	const p = periodFor(site, days);
	const rows = db()
		.prepare('SELECT page, country, SUM(clicks) clicks, SUM(impressions) impressions FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY page, country')
		.all(site.id, p.start, p.end) as { page: string; country: string; clicks: number; impressions: number }[];
	return localeReport(rows);
}

export function countryCannibalReport(site: Site, days: number, limit = 100) {
	const p = periodFor(site, days);
	const rows = db()
		.prepare('SELECT country, query, page, SUM(clicks) clicks, SUM(impressions) impressions, SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0) position FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY country, query, page HAVING SUM(impressions) >= 3 ORDER BY impressions DESC LIMIT 150000')
		.all(site.id, p.start, p.end) as { country: string; query: string; page: string; clicks: number; impressions: number; position: number }[];
	const curve = fittedCurve(queryPageRows(site.id, p.start, p.end), brandTerms(site));
	return countryCannibalization(rows, curve, { limit });
}

// ── Weak and dead URLs ───────────────────────────────────────────────────────
export interface UrlClassRow { page: string; cls: UrlClass; clicks: number; prevClicks: number; impressions: number; position: number; index: string; fetchState: string | null }

export function urlClassesReport(site: Site, days: number) {
	const p = periodFor(site, days);
	// http/https, www, trailing-slash and ?query variants of a page are one page: Google moving between them (or a tracking parameter
	// such as ?srsltid= going quiet) is not a page "gone from search". Each page is named by its busiest variant.
	const merge = (rows: { page: string; clicks: number; impressions: number; position: number }[]) => {
		const by = new Map<string, { page: string; clicks: number; impressions: number; position: number; top: number }>();
		for (const r of rows) {
			const k = normalizeUrl(r.page);
			const o = by.get(k);
			if (!o) by.set(k, { ...r, top: r.clicks * 1e6 + r.impressions });
			else {
				const imp = o.impressions + r.impressions;
				const busier = r.clicks * 1e6 + r.impressions > o.top;
				by.set(k, { page: busier ? r.page : o.page, top: Math.max(o.top, r.clicks * 1e6 + r.impressions), clicks: o.clicks + r.clicks, impressions: imp, position: imp ? (o.position * o.impressions + r.position * r.impressions) / imp : 0 });
			}
		}
		return by;
	};
	const now = merge(topPages(site.id, p.start, p.end, {}, 50_000));
	const cmp = comparability(site, p);
	// Without a trustworthy previous period, "dead" and "fading" cannot be judged; the other classes only need this period.
	const prev = merge(cmp.comparable ? topPages(site.id, p.prevStart, p.prevEnd, {}, 50_000) : []);
	// Google's answer about a URL counts for two weeks: an old 404 or "not indexed" from a page that has recovered since is not a finding.
	const fresh = Date.now() - INSPECTION_EVIDENCE_MAX_AGE_MS;
	const insp = new Map<string, { state: ReturnType<typeof indexState>; fetch: string | null; at: number }>();
	for (const r of db().prepare('SELECT url, fetched_at, result FROM url_inspections WHERE site_id = ? AND fetched_at >= ?').all(site.id, fresh) as { url: string; fetched_at: number; result: string }[]) {
		// normalizeUrl folds page#section into its page, and Google calls every page#section unknown: that answer must not stand for the page.
		if (withoutFragment(r.url) !== r.url) continue;
		const j = JSON.parse(r.result) as { error?: string; indexStatusResult?: { verdict?: string; pageFetchState?: string } };
		const k = normalizeUrl(r.url);
		if ((insp.get(k)?.at ?? -1) < r.fetched_at) insp.set(k, { state: indexState({ verdict: j.indexStatusResult?.verdict, error: j.error }), fetch: j.indexStatusResult?.pageFetchState ?? null, at: r.fetched_at });
	}
	const curve = fittedCurve(queryPageRows(site.id, p.start, p.end), brandTerms(site));
	const rows: UrlClassRow[] = [];
	for (const k of new Set([...now.keys(), ...prev.keys()])) {
		const n = now.get(k);
		const b = prev.get(k);
		const page = (n && b ? (n.top >= b.top ? n.page : b.page) : (n ?? b)!.page);
		const i = insp.get(k);
		const perf = { clicks: n?.clicks ?? 0, impressions: n?.impressions ?? 0, position: n?.position ?? 0, prevClicks: b?.clicks ?? 0, prevImpressions: b?.impressions ?? 0, index: i?.state, fetchState: i?.fetch ?? undefined };
		rows.push({ page, cls: classifyUrl(perf, curve), clicks: perf.clicks, prevClicks: perf.prevClicks, impressions: perf.impressions, position: perf.position, index: i?.state ?? 'not checked', fetchState: i?.fetch ?? null });
	}
	const counts: Record<UrlClass, number> = { dead: 0, 'not-indexed': 0, fading: 0, underperforming: 0, weak: 0, healthy: 0 };
	for (const r of rows) counts[r.cls]++;
	const lost: Record<string, number> = {};
	for (const r of rows) if (r.cls !== 'healthy') lost[r.cls] = (lost[r.cls] ?? 0) + Math.max(0, r.prevClicks - r.clicks);
	return { period: p, comparable: cmp.comparable, reason: cmp.reason, counts, lostClicks: lost, rows: rows.filter((r) => r.cls !== 'healthy').sort((a, b) => b.prevClicks - a.prevClicks || b.impressions - a.impressions) };
}

// ── AI-assistant traffic ─────────────────────────────────────────────────────
export function aiTrafficReport(site: Site, days: number) {
	if (!linksFor(site.id).ga4) return { linked: false as const };
	const d = db();
	const s = d.prepare('SELECT ga4_periods_on periods, ga4_periods_end pend, ga4_ai_on ai FROM sites WHERE id = ?').get(site.id) as { periods: string | null; pend: string | null; ai: string | null };
	if (!s.periods) return { linked: true as const, status: 'pending' as const };
	// AI sessions were pulled for the `days` ending on the stored window end (older pulls ended on the pull date), so the denominator
	// must be the same window.
	const end = s.pend ?? s.periods;
	const start = addDays(end, -(days - 1));
	const total = (d.prepare('SELECT SUM(sessions) s FROM ga4_daily WHERE site_id = ? AND date BETWEEN ? AND ?').get(site.id, start, end) as { s: number | null }).s ?? 0;
	if (!s.ai) return { linked: true as const, status: 'failed' as const };
	const rows = d.prepare('SELECT assistant, page, sessions, engaged_sessions engaged, key_events keyEvents FROM ga4_ai WHERE site_id = ? AND days = ? ORDER BY sessions DESC').all(site.id, days) as { assistant: string; page: string; sessions: number; engaged: number; keyEvents: number }[];
	const by = AI_ASSISTANTS.map((a) => {
		const mine = rows.filter((r) => r.assistant === a);
		return { assistant: a, sessions: mine.reduce((x, r) => x + r.sessions, 0), engaged: mine.reduce((x, r) => x + r.engaged, 0), keyEvents: r2(mine.reduce((x, r) => x + r.keyEvents, 0)), pages: mine.length };
	}).filter((x) => x.sessions > 0);
	const sessions = by.reduce((a, b) => a + b.sessions, 0);
	return {
		linked: true as const,
		status: 'ok' as const,
		window: { start, end },
		sessions,
		shareOfAllSessions: total ? sessions / total : null,
		assistants: by,
		pages: rows.slice(0, 100).map((r) => ({ page: r.page, assistant: r.assistant, sessions: r.sessions, engaged: r.engaged, keyEvents: r2(r.keyEvents) }))
	};
}

// ── Traffic sources (GA4 source / medium) ────────────────────────────────────
export interface SourceRow { source: string; medium: string; channel: string; sessions: number; prevSessions: number | null; sessionsDelta: number | null; engaged: number; engagementRate: number; keyEvents: number }

/** A source's or landing page's change in sessions is only worked out from this many sessions in the window before: 2 → 9 is not "+350%". */
export const MIN_PREV_SESSIONS = 10;

/**
 * Sessions by GA4 source / medium for one of the stored period lengths (PERIODS), with the change against the window before it
 * when that window was fetched. `search` keeps sources or mediums containing the text (case-insensitive); `channel` keeps one
 * channel group (e.g. Referral). Totals are over the rows kept.
 */
export function trafficSourcesReport(site: Site, days: number, o: { search?: string; channel?: string } = {}) {
	if (!linksFor(site.id).ga4) return { linked: false as const };
	const d = db();
	const s = d.prepare('SELECT ga4_sources_on pulled, ga4_sources_error error FROM sites WHERE id = ?').get(site.id) as { pulled: string | null; error: string | null };
	if (!s.pulled) return s.error ? { linked: true as const, status: 'failed' as const, error: s.error } : { linked: true as const, status: 'pending' as const };
	const win = (which: 'now' | 'prev') => d.prepare('SELECT start_date start, end_date end, rows FROM ga4_source_windows WHERE site_id = ? AND days = ? AND which = ?').get(site.id, days, which) as { start: string; end: string; rows: number } | undefined;
	const now = win('now');
	if (!now) return { linked: true as const, status: 'no-window' as const, periods: [...PERIODS] };
	const prev = win('prev');
	type R = { source: string; medium: string; channel: string; sessions: number; engaged: number; keyEvents: number };
	const q = 'SELECT source, medium, channel, sessions, engaged_sessions engaged, key_events keyEvents FROM ga4_sources WHERE site_id = ? AND days = ? AND which = ?';
	const key = (r: R) => `${r.source}\n${r.medium}\n${r.channel}`;
	const prevRows = new Map((prev ? (d.prepare(q).all(site.id, days, 'prev') as R[]) : []).map((r) => [key(r), r.sessions]));
	const needle = o.search?.trim().toLowerCase() ?? '';
	const channel = o.channel?.trim().toLowerCase() ?? '';
	const rows: SourceRow[] = (d.prepare(q + ' ORDER BY sessions DESC').all(site.id, days, 'now') as R[])
		.filter((r) => (!needle || r.source.toLowerCase().includes(needle) || r.medium.toLowerCase().includes(needle)) && (!channel || r.channel.toLowerCase() === channel))
		.map((r) => {
			// A source absent from a fetched previous window had no sessions then (or was below the row limit): shown as new, not as a change.
			const p = prev ? (prevRows.get(key(r)) ?? 0) : null;
			return { source: r.source, medium: r.medium, channel: r.channel, sessions: r.sessions, prevSessions: p, sessionsDelta: p == null ? null : pctChangeMin(r.sessions, p, MIN_PREV_SESSIONS), engaged: r.engaged, engagementRate: r.sessions ? r.engaged / r.sessions : 0, keyEvents: r2(r.keyEvents) };
		});
	return {
		linked: true as const,
		status: 'ok' as const,
		window: { start: now.start, end: now.end },
		previousWindow: prev ? { start: prev.start, end: prev.end } : null,
		/** True when GA4 returned the row limit, so small sources past it are missing. */
		truncated: now.rows >= SOURCE_ROW_LIMIT,
		/** The last refresh failed: these rows are from the last success (window.end). */
		staleError: s.error,
		sessions: rows.reduce((a, r) => a + r.sessions, 0),
		rows
	};
}

// ── Landing pages, every channel (GA4) ───────────────────────────────────────
export interface LandingRow { page: string; sessions: number; prevSessions: number | null; sessionsDelta: number | null; engagementRate: number; keyEvents: number; topChannel: string; organicShare: number; channels: { channel: string; sessions: number }[] }

/**
 * Landing pages over one of the stored period lengths, all channels summed, with each page's channel mix (top channel, share from
 * Organic Search) and its change against the window before when that was fetched. Pulled with the traffic sources, so it shares
 * their status. `search` keeps pages containing the text.
 */
export function landingPagesReport(site: Site, days: number, o: { search?: string } = {}) {
	if (!linksFor(site.id).ga4) return { linked: false as const };
	const d = db();
	const s = d.prepare('SELECT ga4_sources_on pulled, ga4_sources_error error FROM sites WHERE id = ?').get(site.id) as { pulled: string | null; error: string | null };
	if (!s.pulled) return s.error ? { linked: true as const, status: 'failed' as const, error: s.error } : { linked: true as const, status: 'pending' as const };
	const win = (which: 'now' | 'prev') => d.prepare('SELECT start_date start, end_date end, pages_truncated truncated FROM ga4_source_windows WHERE site_id = ? AND days = ? AND which = ?').get(site.id, days, which) as { start: string; end: string; truncated: number } | undefined;
	const now = win('now');
	if (!now) return { linked: true as const, status: 'no-window' as const, periods: [...PERIODS] };
	const prev = win('prev');
	type R = { page: string; channel: string; sessions: number; engaged: number; keyEvents: number };
	const q = 'SELECT page, channel, sessions, engaged_sessions engaged, key_events keyEvents FROM ga4_pages WHERE site_id = ? AND days = ? AND which = ?';
	const prevBy = new Map<string, number>();
	if (prev) for (const r of d.prepare(q).all(site.id, days, 'prev') as R[]) prevBy.set(r.page, (prevBy.get(r.page) ?? 0) + r.sessions);
	const byPage = new Map<string, { sessions: number; engaged: number; keyEvents: number; channels: Map<string, number> }>();
	for (const r of d.prepare(q).all(site.id, days, 'now') as R[]) {
		const cur = byPage.get(r.page) ?? { sessions: 0, engaged: 0, keyEvents: 0, channels: new Map() };
		cur.sessions += r.sessions;
		cur.engaged += r.engaged;
		cur.keyEvents += r.keyEvents;
		cur.channels.set(r.channel, (cur.channels.get(r.channel) ?? 0) + r.sessions);
		byPage.set(r.page, cur);
	}
	const needle = o.search?.trim().toLowerCase() ?? '';
	const rows: LandingRow[] = [...byPage]
		.filter(([page]) => !needle || page.toLowerCase().includes(needle))
		.map(([page, v]) => {
			const channels = [...v.channels].map(([channel, sessions]) => ({ channel, sessions })).sort((a, b) => b.sessions - a.sessions);
			const p = prev ? (prevBy.get(page) ?? 0) : null;
			return { page, sessions: v.sessions, prevSessions: p, sessionsDelta: p == null ? null : pctChangeMin(v.sessions, p, MIN_PREV_SESSIONS), engagementRate: v.sessions ? v.engaged / v.sessions : 0, keyEvents: r2(v.keyEvents), topChannel: channels[0]?.channel ?? '', organicShare: v.sessions ? (v.channels.get('Organic Search') ?? 0) / v.sessions : 0, channels };
		})
		.sort((a, b) => b.sessions - a.sessions);
	return { linked: true as const, status: 'ok' as const, window: { start: now.start, end: now.end }, previousWindow: prev ? { start: prev.start, end: prev.end } : null, truncated: !!now.truncated, staleError: s.error, rows };
}

// ── Key events by name (GA4) ─────────────────────────────────────────────────
/**
 * Key events by event name over the `days` ending on GA4's newest stored day, with the change against the days before. Stored by
 * day, so any period works, 24h included. `none` means the breakdowns were pulled and GA4 has no key events at all: none are set up.
 */
export function keyEventsReport(site: Site, days: number) {
	if (!linksFor(site.id).ga4) return { linked: false as const };
	const d = db();
	// GA4's newest complete day: today is still being counted, and a window ending on it would make every change look like a fall.
	const end = (d.prepare('SELECT MAX(date) d FROM ga4_daily WHERE site_id = ? AND date < ?').get(site.id, pacificToday()) as { d: string | null }).d;
	const error = (d.prepare('SELECT ga4_dims_error e FROM sites WHERE id = ?').get(site.id) as { e: string | null }).e;
	const anyEvents = !!d.prepare('SELECT 1 FROM ga4_event_daily WHERE site_id = ? LIMIT 1').get(site.id);
	const pulled = !!d.prepare('SELECT 1 FROM ga4_dim_daily WHERE site_id = ? LIMIT 1').get(site.id);
	if (!end || (!anyEvents && !pulled)) return error ? { linked: true as const, status: 'failed' as const, error } : { linked: true as const, status: 'pending' as const };
	if (!anyEvents) {
		if (error) return { linked: true as const, status: 'failed' as const, error };
		// Key events SEOConsole marked itself (track_key_event), so "none recorded" is not mistaken for "none marked".
		const marked = (d.prepare("SELECT detail, at FROM audit_log WHERE action = 'ga4.key_event_created' AND site_id = ? ORDER BY at").all(site.id) as { detail: string; at: number }[])
			.map((r) => ({ event: r.detail.split(': ').pop() ?? r.detail, at: r.at }))
			.filter((m, i, all) => all.findIndex((x) => x.event === m.event) === i);
		return { linked: true as const, status: 'none' as const, marked };
	}
	const start = addDays(end, -(days - 1));
	const prevStart = addDays(start, -days);
	const prevEnd = addDays(start, -1);
	const q = 'SELECT event, SUM(key_events) keyEvents FROM ga4_event_daily WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY event';
	// The change needs the whole previous window stored (GA4's history here can be shorter than the window), and enough events in it
	// for a percentage to mean anything.
	const firstEvent = (d.prepare('SELECT MIN(date) d FROM ga4_event_daily WHERE site_id = ?').get(site.id) as { d: string | null }).d;
	const prevStored = !!firstEvent && firstEvent <= prevStart;
	const before = new Map((prevStored ? (d.prepare(q).all(site.id, prevStart, prevEnd) as { event: string; keyEvents: number }[]) : []).map((r) => [r.event, r.keyEvents]));
	const events = (d.prepare(q + ' ORDER BY keyEvents DESC').all(site.id, start, end) as { event: string; keyEvents: number }[]).map((r) => ({ event: r.event, keyEvents: r2(r.keyEvents), prevKeyEvents: prevStored ? r2(before.get(r.event) ?? 0) : null, keyEventsDelta: prevStored ? pctChangeMin(r.keyEvents, before.get(r.event) ?? 0, 10) : null }));
	return { linked: true as const, status: 'ok' as const, window: { start, end }, staleError: error, total: r2(events.reduce((a, e) => a + e.keyEvents, 0)), events };
}
