import { db, withRegexBudget } from './db';
import { addDays, daysBetween, eachDay, makePeriod, pacificToday, retentionHorizon, type Period } from './dates';
import { fitCtrCurve, isBranded, parseTerms, pctChangeMin, sumMetrics, type CtrCurve, type Metrics, type PRow, type QPRow, type QRow } from '../analytics';
import type { SiteRow } from './clients';
import { coverageMap } from '../property';
import { ALL_TYPES, type AnyType } from '../searchTypes';

const WPOS = 'SUM(position * impressions) * 1.0 / NULLIF(SUM(impressions), 0)';
const num = (n: unknown) => (typeof n === 'number' ? n : 0);

function metrics(r: { clicks: unknown; impressions: unknown; position: unknown } | undefined): Metrics {
	return { clicks: num(r?.clicks), impressions: num(r?.impressions), position: num(r?.position) };
}

/**
 * The "end" of every period for a site: the newest day we hold (never a day we have not synced), and never today. Search Console
 * hands over today's first hours as "fresh data", so a period ending today would set a few hours against full days and every
 * comparison would lean negative. Yesterday is still revised for a day or two; the charts draw it dashed.
 */
export function siteEnd(site: Pick<SiteRow, 'id' | 'synced_through'>): string {
	const yesterday = addDays(pacificToday(), -1);
	if (!site.synced_through) return addDays(pacificToday(), -2);
	return site.synced_through > yesterday ? yesterday : site.synced_through;
}

/** The newest day of data among the sites a page shows: what "since a date" runs to on the dashboard and the portfolio (each site's own window still ends at its own newest day). */
export function newestDataDay(sites: Pick<SiteRow, 'id' | 'synced_through'>[] = allSites()): string {
	return sites.reduce((m, s) => (siteEnd(s) > m ? siteEnd(s) : m), '') || addDays(pacificToday(), -2);
}

export function periodFor(site: Pick<SiteRow, 'id' | 'synced_through'>, days: number): Period {
	return makePeriod(siteEnd(site), days);
}

export function summary(siteId: number, start: string, end: string): Metrics {
	return metrics(
		db()
			.prepare(`SELECT SUM(clicks) clicks, SUM(impressions) impressions, ${WPOS} position FROM site_daily WHERE site_id = ? AND date BETWEEN ? AND ?`)
			.get(siteId, start, end) as never
	);
}

export interface DayRow extends Metrics { date: string }

/** Totals per search type for a window. Web comes from site_daily; the others from site_daily_type. Missing = no traffic. */
export function typeBreakdown(siteId: number, start: string, end: string): Partial<Record<AnyType, Metrics>> {
	const out: Partial<Record<AnyType, Metrics>> = { web: summary(siteId, start, end) };
	const rows = db()
		.prepare(`SELECT search_type t, SUM(clicks) clicks, SUM(impressions) impressions, ${WPOS} position FROM site_daily_type WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY search_type`)
		.all(siteId, start, end) as { t: AnyType; clicks: number; impressions: number; position: number | null }[];
	for (const r of rows) out[r.t] = metrics(r);
	return out;
}

/** Daily clicks per search type (calendar filled with zeros), for the small trend charts. */
export function typeSeries(siteId: number, start: string, end: string): Record<AnyType, number[]> {
	const days = eachDay(start, end);
	const idx = new Map(days.map((d, i) => [d, i]));
	const out = Object.fromEntries(ALL_TYPES.map((t) => [t, new Array(days.length).fill(0)])) as Record<AnyType, number[]>;
	for (const r of dailySeries(siteId, start, end, false)) out.web[idx.get(r.date)!] = r.clicks;
	const rows = db().prepare('SELECT search_type t, date, clicks FROM site_daily_type WHERE site_id = ? AND date BETWEEN ? AND ?').all(siteId, start, end) as { t: AnyType; date: string; clicks: number }[];
	for (const r of rows) if (out[r.t] && idx.has(r.date)) out[r.t][idx.get(r.date)!] = r.clicks;
	return out;
}

export interface AppearanceRow extends Metrics { appearance: string }
/** Latest search-appearance report for the window length, if one has been pulled; endsOn is the window's last day. */
export function appearanceFor(siteId: number, days: number): { rows: AppearanceRow[]; pulledOn: string | null; endsOn: string | null } {
	const rows = db()
		.prepare('SELECT appearance, clicks, impressions, position, pulled_on, window_end FROM site_appearance WHERE site_id = ? AND days = ? ORDER BY clicks DESC, impressions DESC')
		.all(siteId, days) as (AppearanceRow & { pulled_on: string; window_end: string | null })[];
	return { rows: rows.map((r) => ({ appearance: r.appearance, ...metrics(r) })), pulledOn: rows[0]?.pulled_on ?? null, endsOn: rows[0] ? (rows[0].window_end ?? rows[0].pulled_on) : null };
}

/** A page's change in clicks against the window before is only worked out from this many clicks then: 1 → 3 is not "+200%". */
export const TYPE_PAGE_MIN_PREV_CLICKS = 5;

export interface TypePageRow { page: string; clicks: number; impressions: number; ctr: number; position: number; prevClicks: number | null; clicksDelta: number | null }

/**
 * Pages in each non-web search type over one of the stored windows, with the clicks each had in the window before when that was fetched
 * (a page absent from a fetched previous window had none then). Types with no stored pages are left out. pulledOn is null before the first pull.
 */
export function typePagesFor(siteId: number, days: number): { pulledOn: string | null; endsOn: string | null; types: Partial<Record<AnyType, { rows: TypePageRow[]; hasPrev: boolean }>> } {
	const d = db();
	const all = d.prepare('SELECT search_type type, which, page, clicks, impressions, position, pulled_on, window_end FROM site_type_pages WHERE site_id = ? AND days = ?').all(siteId, days) as { type: AnyType; which: string; page: string; clicks: number; impressions: number; position: number; pulled_on: string; window_end: string | null }[];
	const types: Partial<Record<AnyType, { rows: TypePageRow[]; hasPrev: boolean }>> = {};
	for (const t of new Set(all.map((r) => r.type))) {
		const mine = all.filter((r) => r.type === t);
		// The pull asks for the previous window exactly when Google still keeps all of it, so an empty answer means "no clicks then", not "unknown".
		const pulled = mine[0].pulled_on;
		const end = mine[0].window_end ?? pulled;
		const hasPrev = mine.some((r) => r.which === 'prev') || addDays(end, -(2 * days - 1)) >= retentionHorizon(pulled);
		const prev = new Map(mine.filter((r) => r.which === 'prev').map((r) => [r.page, r.clicks]));
		types[t] = {
			hasPrev,
			rows: mine
				.filter((r) => r.which === 'now')
				.sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
				.map((r) => {
					const p = hasPrev ? (prev.get(r.page) ?? 0) : null;
					return { page: r.page, clicks: r.clicks, impressions: r.impressions, ctr: r.impressions ? r.clicks / r.impressions : 0, position: r.position, prevClicks: p, clicksDelta: p == null ? null : pctChangeMin(r.clicks, p, TYPE_PAGE_MIN_PREV_CLICKS) };
				})
		};
	}
	return { pulledOn: all[0]?.pulled_on ?? null, endsOn: all[0] ? (all[0].window_end ?? all[0].pulled_on) : null, types };
}

/**
 * Search Console returns no row for a day with no impressions, so small sites have gaps. Charts and anomaly
 * detection need a real calendar: fill the missing days with zeros (position 0 = "no data", drawn as a gap).
 */
export function fillDays(rows: DayRow[], start: string, end: string): DayRow[] {
	const have = new Map(rows.map((r) => [r.date, r]));
	return eachDay(start, end).map((date) => have.get(date) ?? { date, clicks: 0, impressions: 0, position: 0 });
}

export function dailySeries(siteId: number, start: string, end: string, fill = true): DayRow[] {
	const rows = db().prepare('SELECT date, clicks, impressions, position FROM site_daily WHERE site_id = ? AND date BETWEEN ? AND ? ORDER BY date').all(siteId, start, end) as DayRow[];
	return fill ? fillDays(rows, start, end) : rows;
}

/**
 * True once the stored history reaches back over the whole previous comparison period. Search Console keeps about 16 months, so
 * a finished backfill is not enough: for a long period the window before it is older than anything Google kept, and comparing
 * against the few days that are stored would turn every figure into a huge rise.
 */
export function historyCoversPrevious(site: Pick<SiteRow, 'backfill_done' | 'backfilled_to'>, prevStart: string): boolean {
	// the oldest stored day; a site marked done before the start was recorded reaches back to Search Console's limit
	const from = site.backfilled_to ?? (site.backfill_done ? retentionHorizon(pacificToday()) : null);
	return !!from && from <= prevStart;
}

/** Why the previous period cannot be compared: still downloading, older than Search Console keeps, or simply empty. */
export function previousGapWhy(site: Pick<SiteRow, 'backfill_done' | 'backfilled_to'>, days: number, prevStart: string): string {
	if (!site.backfill_done) return `The ${days} days before this period are still downloading`;
	if (prevStart < retentionHorizon(pacificToday())) return `Search Console keeps about 16 months, so the ${days} days before this period are not available to compare with`;
	return `There is no data for the ${days} days before this period (a new site, or Search Console has none)`;
}

export interface Filters { country?: string; device?: string; search?: string; page?: string }

/** A LIKE pattern that matches the text literally anywhere: % and _ in the text are not wildcards. */
export const likeOf = (s: string) => `%${s.replace(/[\\%_]/g, (c) => '\\' + c)}%`;

function where(f: Filters): { sql: string; args: string[] } {
	const parts: string[] = [];
	const args: string[] = [];
	if (f.country) (parts.push('country = ?'), args.push(f.country));
	if (f.device) (parts.push('device = ?'), args.push(f.device));
	if (f.page) (parts.push('page = ?'), args.push(f.page));
	if (f.search) (parts.push("(query LIKE ? ESCAPE '\\' OR page LIKE ? ESCAPE '\\')"), args.push(likeOf(f.search), likeOf(f.search)));
	return { sql: parts.length ? ' AND ' + parts.join(' AND ') : '', args };
}

/**
 * One row per search for striking-distance lists: the page Google shows most for it (its position and impressions), with the
 * search's clicks across all your pages. Summing impressions over pages counts one results page once per page of yours on it,
 * and averaging positions over pages puts a search you rank #2 and #18 for at "position 10". `topPage` names the page that ranks.
 */
export function strikingQueries(siteId: number, start: string, end: string, f: Filters = {}): (QRow & { topPage: string })[] {
	const w = where(f);
	return db()
		.prepare(
			`WITH qp AS (SELECT query, page, SUM(clicks) c, SUM(impressions) i, ${WPOS} pos FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ?${w.sql} GROUP BY query, page),
			 ranked AS (SELECT query, page, i, pos, SUM(c) OVER (PARTITION BY query) clicks, ROW_NUMBER() OVER (PARTITION BY query ORDER BY i DESC, pos ASC) n FROM qp)
			 SELECT query, clicks, i impressions, pos position, page topPage FROM ranked WHERE n = 1 ORDER BY clicks DESC, impressions DESC`
		)
		.all(siteId, start, end, ...w.args) as (QRow & { topPage: string })[];
}

export function topQueries(siteId: number, start: string, end: string, f: Filters = {}, limit = 500): QRow[] {
	const w = where(f);
	return db()
		.prepare(`SELECT query, SUM(clicks) clicks, SUM(impressions) impressions, ${WPOS} position FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ?${w.sql} GROUP BY query ORDER BY clicks DESC, impressions DESC LIMIT ?`)
		.all(siteId, start, end, ...w.args, limit) as QRow[];
}

export function topPages(siteId: number, start: string, end: string, f: Filters = {}, limit = 500): PRow[] {
	const w = where(f);
	return db()
		.prepare(`SELECT page, SUM(clicks) clicks, SUM(impressions) impressions, ${WPOS} position FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ?${w.sql} GROUP BY page ORDER BY clicks DESC, impressions DESC LIMIT ?`)
		.all(siteId, start, end, ...w.args, limit) as PRow[];
}

export type PerfDim = 'query' | 'page' | 'country' | 'device' | 'date';
export interface PerfFilters { country?: string; device?: string; queryContains?: string; pageContains?: string; queryRegex?: string; pageRegex?: string; queryExcludes?: string; pageExcludes?: string }
const PERF_DIMS: readonly string[] = ['query', 'page', 'country', 'device', 'date'];
const like = likeOf;

/** Web-search performance grouped by one dimension, from the query-level rows (so anonymised queries are not in it). */
export function performanceBy(siteId: number, start: string, end: string, dim: PerfDim, f: PerfFilters = {}, limit = 50_000): (Metrics & { key: string })[] {
	if (!PERF_DIMS.includes(dim)) throw new Error(`Unknown dimension ${dim}`);
	const parts: string[] = [];
	const args: (string | number)[] = [];
	if (f.country) (parts.push('country = ?'), args.push(f.country));
	if (f.device) (parts.push('device = ?'), args.push(f.device));
	if (f.queryContains) (parts.push("query LIKE ? ESCAPE '\\'"), args.push(like(f.queryContains)));
	if (f.pageContains) (parts.push("page LIKE ? ESCAPE '\\'"), args.push(like(f.pageContains)));
	if (f.queryExcludes) (parts.push("query NOT LIKE ? ESCAPE '\\'"), args.push(like(f.queryExcludes)));
	if (f.pageExcludes) (parts.push("page NOT LIKE ? ESCAPE '\\'"), args.push(like(f.pageExcludes)));
	// REGEXP calls the regexp() function registered in openDb, which refuses patterns that could run away (safeRegex).
	if (f.queryRegex) (parts.push('query REGEXP ?'), args.push(f.queryRegex));
	if (f.pageRegex) (parts.push('page REGEXP ?'), args.push(f.pageRegex));
	const extra = parts.length ? ' AND ' + parts.join(' AND ') : '';
	const run = () => db()
		.prepare(`SELECT ${dim} AS key, SUM(clicks) clicks, SUM(impressions) impressions, ${WPOS} position FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ?${extra} GROUP BY ${dim} ORDER BY clicks DESC, impressions DESC LIMIT ?`)
		.all(siteId, start, end, ...args, limit) as (Metrics & { key: string })[];
	return f.queryRegex || f.pageRegex ? withRegexBudget(3000, run) : run();
}

export function queryPageRows(siteId: number, start: string, end: string, minImpressions = 3, limit = 150_000): QPRow[] {
	return db()
		.prepare(`SELECT query, page, SUM(clicks) clicks, SUM(impressions) impressions, ${WPOS} position FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY query, page HAVING SUM(impressions) >= ? ORDER BY impressions DESC LIMIT ?`)
		.all(siteId, start, end, minImpressions, limit) as QPRow[];
}

export function pageTotals(siteId: number, start: string, end: string, limit = 50_000): PRow[] {
	return topPages(siteId, start, end, {}, limit);
}

export function breakdown(siteId: number, start: string, end: string, dim: 'country' | 'device') {
	return db()
		.prepare(`SELECT ${dim} AS key, SUM(clicks) clicks, SUM(impressions) impressions, ${WPOS} position FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY ${dim} ORDER BY clicks DESC`)
		.all(siteId, start, end) as (Metrics & { key: string })[];
}

export function queryHistory(siteId: number, query: string, start: string, end: string): DayRow[] {
	return db()
		.prepare(`SELECT date, SUM(clicks) clicks, SUM(impressions) impressions, ${WPOS} position FROM sa_rows WHERE site_id = ? AND query = ? AND date BETWEEN ? AND ? GROUP BY date ORDER BY date`)
		.all(siteId, query, start, end) as DayRow[];
}

export function pageHistory(siteId: number, page: string, start: string, end: string): DayRow[] {
	return db()
		.prepare(`SELECT date, SUM(clicks) clicks, SUM(impressions) impressions, ${WPOS} position FROM sa_rows WHERE site_id = ? AND page = ? AND date BETWEEN ? AND ? GROUP BY date ORDER BY date`)
		.all(siteId, page, start, end) as DayRow[];
}

/** Share of clicks Google did not attribute to any query (anonymised), from totals vs detail rows. */
export function anonymisedShare(siteId: number, start: string, end: string): number | null {
	const total = summary(siteId, start, end).clicks;
	const detail = num(
		(db().prepare('SELECT SUM(clicks) c FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ?').get(siteId, start, end) as { c: number | null }).c
	);
	return total > 0 ? Math.max(0, (total - detail) / total) : null;
}

export function brandTerms(site: Pick<SiteRow, 'brand_terms' | 'site_url'>): string[] {
	const terms = parseTerms(site.brand_terms);
	if (terms.length) return terms;
	// Default guess: the registrable-ish name of the domain (greenleaf.example -> greenleaf)
	const host = site.site_url.replace(/^sc-domain:/, '').replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0];
	const label = host.split('.')[0];
	return label.length >= 4 ? [label.toLowerCase().replace(/[^a-z0-9]/g, '')] : [];
}

/** CTR curve fitted on non-branded query/page rows (brand CTR is far higher and would distort it). */
export function fittedCurve(rows: QPRow[], terms: string[]): CtrCurve {
	return fitCtrCurve(rows.filter((r) => !isBranded(r.query, terms)));
}

export function allSites(opts: { includeHidden?: boolean } = {}): (SiteRow & { account_email: string; account_label: string | null; account_status: string })[] {
	return db()
		.prepare(
			`SELECT s.*, a.email AS account_email, a.label AS account_label, a.status AS account_status
			 FROM sites s JOIN accounts a ON a.id = s.account_id
			 WHERE s.deleted_at IS NULL ${opts.includeHidden ? '' : "AND s.hidden = 0 AND s.permission != 'none'"} ORDER BY s.site_url`
		)
		.all() as never;
}

export interface SiteCard {
	site: ReturnType<typeof allSites>[number];
	/** id of the Domain property that already contains this URL-prefix property's data, if any */
	coveredBy: number | null;
	/** previous-period comparisons are only trustworthy once that period has been downloaded */
	comparable: boolean;
	now: Metrics;
	prev: Metrics;
	spark: number[];
	period: Period;
}

/** `only` limits the cards to these site ids (a team member's sites, an API key's sites), and coverage is worked out among them alone:
 * a property covered by one the viewer cannot see must still be counted in their totals. */
export function siteCards(days: number, opts: { includeHidden?: boolean; only?: readonly number[] | Set<number> | null } = {}): SiteCard[] {
	const only = opts.only == null ? null : new Set(opts.only);
	const sites = allSites(opts).filter((s) => !only || only.has(s.id));
	// Only a property whose data is really counted can cover another: an unverified Domain property would otherwise hide the URL-prefix one
	// that still has access, and neither would be counted.
	const cover = coverageMap(sites.filter((s) => !s.hidden && !['siteUnverifiedUser', 'none'].includes(s.permission)));
	return sites.map((site) => {
		const period = periodFor(site, days);
		return {
			site,
			coveredBy: cover.get(site.id) ?? null,
			comparable: historyCoversPrevious(site, period.prevStart),
			period,
			now: summary(site.id, period.start, period.end),
			prev: summary(site.id, period.prevStart, period.prevEnd),
			spark: dailySeries(site.id, period.start, period.end).map((r) => r.clicks)
		};
	});
}

/** Each site is counted once: URL-prefix properties already inside a Domain property are left out. */
export function portfolioTotals(cards: SiteCard[]) {
	// A property Google has not verified yet never syncs: it has no numbers to add and would hold every comparison back for good.
	const counted = cards.filter((c) => c.coveredBy === null && c.site.permission !== 'siteUnverifiedUser');
	return {
		now: sumMetrics(counted.map((c) => c.now)),
		prev: sumMetrics(counted.map((c) => c.prev)),
		sites: cards.length,
		/** properties covered by a Domain property (the same traffic again) */
		duplicates: cards.filter((c) => c.coveredBy !== null).length,
		/** properties Google has not verified yet: shown, with no numbers to add */
		unverified: cards.filter((c) => c.coveredBy === null && c.site.permission === 'siteUnverifiedUser').length,
		/** the sites the totals add up */
		counted: counted.length,
		/** false while any counted site is still downloading the history the comparison needs */
		comparable: counted.every((c) => c.comparable),
		loading: counted.filter((c) => !c.comparable).length
	};
}

// ── Annotations & before/after ───────────────────────────────────────────────
export interface Annotation { id: number; site_id: number; date: string; title: string; note: string | null; kind: string; page_prefix: string | null }

export function annotationsFor(siteId: number): Annotation[] {
	return db().prepare('SELECT id, site_id, date, title, note, kind, page_prefix FROM annotations WHERE site_id = ? ORDER BY date DESC').all(siteId) as Annotation[];
}

export interface ExperimentResult {
	windowDays: number;
	afterDays: number;
	tooEarly: boolean;
	before: { clicksPerDay: number; impressionsPerDay: number; position: number };
	after: { clicksPerDay: number; impressionsPerDay: number; position: number };
	controlBeforeClicksPerDay: number;
	controlAfterClicksPerDay: number;
}

/** Compare the N days before a change with the N days from it, for a page scope, against the whole site. */
export function experiment(site: Pick<SiteRow, 'id' | 'synced_through'>, a: Pick<Annotation, 'date' | 'page_prefix'>, windowDays = 28): ExperimentResult {
	const end = siteEnd(site);
	const afterDays = Math.max(0, Math.min(windowDays, daysBetween(a.date, end) + 1));
	const bStart = addDays(a.date, -windowDays);
	const bEnd = addDays(a.date, -1);
	const aEnd = addDays(a.date, afterDays - 1);
	const d = db();
	const scoped = (s: string, e: string) => {
		if (!a.page_prefix) return metrics(summary(site.id, s, e));
		return metrics(
			d.prepare(`SELECT SUM(clicks) clicks, SUM(impressions) impressions, ${WPOS} position FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? AND page LIKE ? ESCAPE '\\'`).get(site.id, s, e, likeOf(a.page_prefix).slice(0, -1).slice(1) + '%') as never
		);
	};
	const per = (m: Metrics, days: number) => ({ clicksPerDay: days ? m.clicks / days : 0, impressionsPerDay: days ? m.impressions / days : 0, position: m.position });
	return {
		windowDays,
		afterDays,
		tooEarly: afterDays < 7,
		before: per(scoped(bStart, bEnd), windowDays),
		after: per(afterDays ? scoped(a.date, aEnd) : { clicks: 0, impressions: 0, position: 0 }, afterDays),
		controlBeforeClicksPerDay: summary(site.id, bStart, bEnd).clicks / windowDays,
		controlAfterClicksPerDay: afterDays ? summary(site.id, a.date, aEnd).clicks / afterDays : 0
	};
}
