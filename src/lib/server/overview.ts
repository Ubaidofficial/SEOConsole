import { db } from './db';
import type { SiteRow } from './clients';
import { brandTerms, historyCoversPrevious, topPages, topQueries } from './queries';
import { addDays, eachDay, type Period } from './dates';
import { isBranded } from '../analytics';
import { groupHistories, groupsReportFor } from './groups';

/**
 * The panels under the plan on a site's Overview tab: the biggest searches and pages with their daily line and their change, new and
 * lost searches by day, clicks by device, brand against non-brand by day, and the team's keyword buckets. Everything is read from
 * stored Search Console rows for the period on screen; "previous" is the period of the same length before it.
 */

export interface MoverRow { key: string; clicks: number; prev: number | null; change: number | null; impressions: number; position: number; spark: number[] }
export interface Movers { all: MoverRow[]; rising: MoverRow[]; falling: MoverRow[]; comparable: boolean }

const WPOS = 'SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0)';

export interface QueryTotal { query: string; clicks: number; impressions: number; position: number; first: string; last: string }
/** Each search's totals over a range, with the first and last day it showed, biggest first: one pass over the stored rows. */
export function queryTotals(siteId: number, start: string, end: string): QueryTotal[] {
	return db()
		.prepare(`SELECT query, SUM(clicks) clicks, SUM(impressions) impressions, ${WPOS} position, MIN(date) first, MAX(date) last FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY query ORDER BY clicks DESC, impressions DESC`)
		.all(siteId, start, end) as QueryTotal[];
}

/**
 * The period's searches and the period before's (null when that period is not stored), read once and shared by every Overview panel
 * that needs them (the brand split, position buckets, top searches, new and lost), instead of each reading the same rows again.
 */
export interface PeriodQueries { now: QueryTotal[]; prev: QueryTotal[] | null }
export function periodQueries(site: Pick<SiteRow, 'id' | 'backfill_done' | 'backfilled_to'>, p: Period): PeriodQueries {
	return { now: queryTotals(site.id, p.start, p.end), prev: historyCoversPrevious(site as SiteRow, p.prevStart) ? queryTotals(site.id, p.prevStart, p.prevEnd) : null };
}

/** Each search's impressions and position per week, for the `weeks` weeks ending on `end` (week 0 is the newest), in one pass. */
export function weeklyQueryTotals(siteId: number, end: string, weeks: number): Map<number, { query: string; impressions: number; position: number }[]> {
	const out = new Map<number, { query: string; impressions: number; position: number }[]>();
	const rows = db()
		.prepare(`SELECT CAST((julianday(?) - julianday(date)) / 7 AS INTEGER) w, query, SUM(impressions) impressions, ${WPOS} position FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY w, query`)
		.all(end, siteId, addDays(end, -(7 * weeks - 1)), end) as { w: number; query: string; impressions: number; position: number }[];
	for (const r of rows) (out.get(r.w) ?? out.set(r.w, []).get(r.w)!).push(r);
	return out;
}

/** Daily clicks of a few searches or pages over the period, one array per key, every day present. */
export function sparks(siteId: number, dim: 'query' | 'page', keys: string[], p: Period): Map<string, number[]> {
	const days = eachDay(p.start, p.end);
	const at = new Map(days.map((d, i) => [d, i]));
	const out = new Map(keys.map((k) => [k, days.map(() => 0)]));
	if (!keys.length) return out;
	const rows = db().prepare(`SELECT ${dim} k, date, SUM(clicks) c FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? AND ${dim} IN (${keys.map(() => '?').join(',')}) GROUP BY ${dim}, date`).all(siteId, p.start, p.end, ...keys) as { k: string; date: string; c: number }[];
	for (const r of rows) {
		const i = at.get(r.date);
		if (i !== undefined) out.get(r.k)![i] = r.c;
	}
	return out;
}

export function movers(site: SiteRow, p: Period, dim: 'query' | 'page', limit = 8, shared?: PeriodQueries): Movers {
	const comparable = historyCoversPrevious(site, p.prevStart);
	const read = (start: string, end: string) => (dim === 'query' && shared ? (start === p.start ? shared.now : (shared.prev ?? [])).map((r) => ({ key: r.query, ...r })) : dim === 'query' ? topQueries(site.id, start, end, {}, 20_000).map((r) => ({ key: r.query, ...r })) : topPages(site.id, start, end, {}, 20_000).map((r) => ({ key: r.page, ...r })));
	const now = read(p.start, p.end);
	const before = comparable ? new Map(read(p.prevStart, p.prevEnd).map((r) => [r.key, r.clicks])) : null;
	const rows = now.map((r) => {
		const prev = before ? (before.get(r.key) ?? 0) : null;
		return { key: r.key, clicks: r.clicks, prev, change: prev == null ? null : r.clicks - prev, impressions: r.impressions, position: r.position };
	});
	const all = rows.slice(0, limit);
	const rising = comparable ? [...rows].filter((r) => (r.change ?? 0) > 0).sort((a, b) => b.change! - a.change!).slice(0, limit) : [];
	// falling includes what earned clicks before and none now (it is not in this period's rows at all)
	let falling: typeof rows = [];
	if (comparable && before) {
		const inNow = new Set(rows.map((r) => r.key));
		const gone = [...before].filter(([k, c]) => !inNow.has(k) && c > 0).map(([k, c]) => ({ key: k, clicks: 0, prev: c, change: -c, impressions: 0, position: 0 }));
		falling = [...rows.filter((r) => (r.change ?? 0) < 0), ...gone].sort((a, b) => a.change! - b.change!).slice(0, limit);
	}
	const s = sparks(site.id, dim, [...new Set([...all, ...rising, ...falling].map((r) => r.key))], p);
	const withSpark = (xs: typeof rows): MoverRow[] => xs.map((r) => ({ ...r, spark: s.get(r.key) ?? [] }));
	return { all: withSpark(all), rising: withSpark(rising), falling: withSpark(falling), comparable };
}

/**
 * Searches that started getting impressions in this period (none in the period before), counted on the day each first appeared,
 * and searches that stopped (impressions before, none now), counted on the day each was last seen. Needs the previous period stored.
 */
export function newAndLost(site: SiteRow, p: Period, limit = 5, shared?: PeriodQueries) {
	if (!historyCoversPrevious(site, p.prevStart)) return null;
	const q = shared?.prev ? shared : periodQueries(site, p);
	const first = q.now.filter((r) => r.impressions > 0);
	const last = (q.prev ?? []).filter((r) => r.impressions > 0);
	const before = new Set(last.map((r) => r.query));
	const now = new Set(first.map((r) => r.query));
	const added = first.filter((r) => !before.has(r.query));
	const lost = last.filter((r) => !now.has(r.query));
	const hist = (dates: string[], from: string, to: string) => {
		const days = eachDay(from, to);
		const at = new Map(days.map((x, i) => [x, i]));
		const counts = days.map(() => 0);
		for (const x of dates) if (at.has(x)) counts[at.get(x)!]++;
		return { days, counts };
	};
	return {
		added: { count: added.length, top10: added.filter((r) => r.position <= 10.5).length, byDay: hist(added.map((r) => r.first), p.start, p.end), top: [...added].sort((a, b) => b.impressions - a.impressions).slice(0, limit).map((r) => ({ query: r.query, date: r.first, impressions: r.impressions, position: r.position })) },
		lost: { count: lost.length, top10: lost.filter((r) => r.position <= 10.5).length, clicks: lost.reduce((a, r) => a + r.clicks, 0), byDay: hist(lost.map((r) => r.last), p.prevStart, p.prevEnd), top: [...lost].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, limit).map((r) => ({ query: r.query, date: r.last, clicks: r.clicks, position: r.position })) }
	};
}

/** Clicks and impressions by country and device over a range, in one pass; devices() and countries() add it up each way. */
function countryDevice(siteId: number, start: string, end: string) {
	return db().prepare('SELECT country, device, SUM(clicks) clicks, SUM(impressions) impressions FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY country, device').all(siteId, start, end) as { country: string; device: string; clicks: number; impressions: number }[];
}
function sumBy(rows: ReturnType<typeof countryDevice>, dim: 'country' | 'device') {
	const m = new Map<string, { key: string; clicks: number; impressions: number }>();
	for (const r of rows) {
		const k = r[dim];
		const x = m.get(k) ?? m.set(k, { key: k, clicks: 0, impressions: 0 }).get(k)!;
		x.clicks += r.clicks;
		x.impressions += r.impressions;
	}
	return [...m.values()].sort((a, b) => b.clicks - a.clicks);
}
/** The country-and-device rows for the period and the period before (null when not stored), read once for both panels. */
export function periodSplit(site: SiteRow, p: Period) {
	return { now: countryDevice(site.id, p.start, p.end), prev: historyCoversPrevious(site, p.prevStart) ? countryDevice(site.id, p.prevStart, p.prevEnd) : null };
}
type Split = ReturnType<typeof periodSplit>;

/** Clicks and impressions by device, now and (when stored) in the period before. */
export function devices(site: SiteRow, p: Period, split: Split = periodSplit(site, p)) {
	const prev = split.prev ? new Map(sumBy(split.prev, 'device').map((r) => [r.key, r.clicks])) : null;
	return sumBy(split.now, 'device').map((r) => ({ device: r.key, clicks: r.clicks, impressions: r.impressions, prev: prev ? (prev.get(r.key) ?? 0) : null }));
}

/**
 * Brand and non-brand clicks per day over the period, and the clicks Google hides (anonymised searches, which cannot be classed):
 * the day's total clicks less the clicks of the searches it lists.
 */
export function brandByDay(site: SiteRow, p: Period): { date: string; brand: number; other: number; hidden: number }[] | null {
	const terms = brandTerms(site);
	if (!terms.length) return null;
	const days = eachDay(p.start, p.end);
	const at = new Map(days.map((x, i) => [x, i]));
	const out = days.map((date) => ({ date, brand: 0, other: 0, hidden: 0 }));
	const memo = new Map<string, boolean>();
	for (const r of db().prepare('SELECT date, query, SUM(clicks) c FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? AND clicks > 0 GROUP BY date, query').iterate(site.id, p.start, p.end) as Iterable<{ date: string; query: string; c: number }>) {
		let b = memo.get(r.query);
		if (b === undefined) memo.set(r.query, (b = isBranded(r.query, terms)));
		const i = at.get(r.date);
		if (i !== undefined) b ? (out[i].brand += r.c) : (out[i].other += r.c);
	}
	for (const r of db().prepare('SELECT date, clicks FROM site_daily WHERE site_id = ? AND date BETWEEN ? AND ?').all(site.id, p.start, p.end) as { date: string; clicks: number }[]) {
		const i = at.get(r.date);
		if (i !== undefined) out[i].hidden = Math.max(0, r.clicks - out[i].brand - out[i].other);
	}
	return out;
}

/** The team's keyword buckets with their totals, change and daily clicks (at most 8, biggest first). */
export function bucketPanel(site: SiteRow, p: Period, days: number) {
	const r = groupsReportFor(site, 'bucket', days);
	const rows = r.rows.filter((x) => x.id != null).sort((a, b) => b.clicks - a.clicks).slice(0, 8);
	const daysList = eachDay(p.start, p.end);
	const all = groupHistories(site, 'bucket', rows.map((x) => x.id!), p.start, p.end);
	return {
		comparable: r.comparable,
		count: r.groups.length,
		// every bucket's daily line from one pass over the period, not one pass per bucket
		rows: rows.map((x) => {
			const h = new Map((all.get(x.id!) ?? []).map((d) => [d.date, d.clicks]));
			return { id: x.id!, name: x.name, clicks: x.clicks, impressions: x.impressions, deltaPct: x.deltaPct, members: x.members, spark: daysList.map((d) => h.get(d) ?? 0) };
		})
	};
}

/** Clicks by country (Search Console), now and in the period before when stored, for the map. */
export function countries(site: SiteRow, p: Period, split: Split = periodSplit(site, p)) {
	const prev = split.prev ? new Map(sumBy(split.prev, 'country').map((r) => [r.key, r.clicks])) : null;
	return sumBy(split.now, 'country').filter((r) => r.key && r.key !== 'zzz').map((r) => ({ country: r.key, clicks: r.clicks, impressions: r.impressions, prev: prev ? (prev.get(r.key) ?? 0) : null }));
}

/**
 * Sessions sent by AI assistants (GA4, by referrer), day by day per assistant over GA4's own newest days, with the period before and
 * the pages they land on. Null when GA4 has no AI rows stored. Assistants that send no referrer count as Direct and are missed.
 */
export function aiVisits(site: SiteRow, days: number) {
	const d = db();
	const end = (d.prepare('SELECT MAX(date) d FROM ga4_ai_daily WHERE site_id = ?').get(site.id) as { d: string | null }).d;
	if (!end) return null;
	const start = addDays(end, -(days - 1));
	const prevStart = addDays(start, -days), prevEnd = addDays(start, -1);
	const daysList = eachDay(start, end);
	const at = new Map(daysList.map((x, i) => [x, i]));
	const rows = d.prepare('SELECT date, assistant, SUM(sessions) s FROM ga4_ai_daily WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY date, assistant').all(site.id, start, end) as { date: string; assistant: string; s: number }[];
	const per = new Map<string, number[]>();
	for (const r of rows) {
		if (!per.has(r.assistant)) per.set(r.assistant, daysList.map(() => 0));
		const i = at.get(r.date);
		if (i !== undefined) per.get(r.assistant)![i] += r.s;
	}
	const assistants = [...per].map(([name, values]) => ({ name, values, total: values.reduce((a, b) => a + b, 0) })).sort((a, b) => b.total - a.total);
	const total = assistants.reduce((a, x) => a + x.total, 0);
	const prev = (d.prepare('SELECT COALESCE(SUM(sessions), 0) s FROM ga4_ai_daily WHERE site_id = ? AND date BETWEEN ? AND ?').get(site.id, prevStart, prevEnd) as { s: number }).s;
	const hasPrev = !!d.prepare('SELECT 1 FROM ga4_ai_daily WHERE site_id = ? AND date <= ? LIMIT 1').get(site.id, prevStart);
	const pages = d.prepare('SELECT page, SUM(sessions) s, GROUP_CONCAT(DISTINCT assistant) who FROM ga4_ai_daily WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY page ORDER BY s DESC LIMIT 6').all(site.id, start, end) as { page: string; s: number; who: string }[];
	return { start, end, days: daysList, assistants, total, prev: hasPrev ? prev : null, pages: pages.map((p) => ({ page: p.page, sessions: p.s, assistants: p.who.split(',') })) };
}
