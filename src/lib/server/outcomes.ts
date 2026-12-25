import { db } from './db';
import { addDays } from './dates';
import { siteEnd, summary } from './queries';
import { normalizeUrl } from '../analytics';
import type { ActionItem } from '../actions';
import type { SiteRow } from './clients';

/**
 * Did it work? When a finding is marked done, its clicks over the 28 days up to that day are stored; once 28 more days of data
 * have arrived, the same measure is read again and compared with the rest of the site over the same two windows, so a site-wide
 * rise or fall (a Google update, a season) is not credited to the fix. Findings about a page or a search are measured on that
 * page or search; the others (sitemaps, tracking, robots.txt...) on the whole site, with no control, and are also judged by
 * whether the problem is still detected. Observational: "improved" means "more than the rest of the site, beyond noise", not proof
 * that the fix caused it.
 */
export const OUTCOME_DAYS = 28;
/** Below this many clicks in the two windows together nothing can be told. */
export const MIN_CLICKS = 20;
/** A type's learned weight is used only once it has this many measured outcomes. */
export const MIN_MEASURED = 8;

export type ScopeKind = 'page' | 'query' | 'site';
export interface Scope { kind: ScopeKind; value: string | null }
export type Verdict = 'improved' | 'worse' | 'no-clear-change' | 'too-little-data';

/** What a finding is about, from its key: the page or search it names, or the whole site. */
export function scopeOfKey(key: string): Scope {
	const after = (p: string) => key.slice(p.length);
	if (key.startsWith('ctr:')) return { kind: 'page', value: key.slice(key.indexOf('|') + 1) || null };
	for (const p of ['dead:', 'decay:', 'hidden:edge:', 'hidden:gem:', 'links:']) if (key.startsWith(p)) return { kind: 'page', value: after(p) };
	for (const p of ['striking:', 'cannibal:']) if (key.startsWith(p)) return { kind: 'query', value: after(p) };
	return { kind: 'site', value: null };
}

/** Clicks and impressions of a scope over [start, end]. Pages are matched as normalizeUrl does (www, http(s) and a trailing slash count as one). */
export function scopeClicks(siteId: number, scope: Scope, start: string, end: string): { clicks: number; impressions: number } {
	const d = db();
	if (scope.kind === 'site' || !scope.value) {
		const m = summary(siteId, start, end);
		return { clicks: m.clicks, impressions: m.impressions };
	}
	if (scope.kind === 'query') {
		const r = d.prepare('SELECT SUM(clicks) c, SUM(impressions) i FROM sa_rows WHERE site_id = ? AND query = ? AND date BETWEEN ? AND ?').get(siteId, scope.value, start, end) as { c: number | null; i: number | null };
		return { clicks: r.c ?? 0, impressions: r.i ?? 0 };
	}
	const rows = d.prepare('SELECT page, SUM(clicks) c, SUM(impressions) i FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY page').all(siteId, start, end) as { page: string; c: number; i: number }[];
	let clicks = 0, impressions = 0;
	for (const r of rows) if (normalizeUrl(r.page) === scope.value) (clicks += r.c), (impressions += r.i);
	return { clicks, impressions };
}

/** The verdict from the two windows. `expected` is what the scope would have had if it moved like the rest of the site. */
export function judge(before: number, after: number, siteBefore: number, siteAfter: number, kind: ScopeKind): { expected: number; lift: number | null; verdict: Verdict } {
	let expected = before;
	if (kind !== 'site') {
		const ctrlBefore = siteBefore - before, ctrlAfter = siteAfter - after;
		if (ctrlBefore >= MIN_CLICKS && ctrlAfter >= 0) expected = before * (ctrlAfter / ctrlBefore);
	}
	const lift = expected > 0 ? after / expected - 1 : null;
	if (before + after < MIN_CLICKS) return { expected, lift, verdict: 'too-little-data' };
	// Poisson z against the expectation, plus a floor of 5 clicks and 10%: real traffic scatters more than Poisson says.
	const z = (after - expected) / Math.sqrt(Math.max(expected, 1));
	const big = Math.abs(after - expected) >= Math.max(5, 0.1 * expected);
	const verdict: Verdict = z >= 2 && big ? 'improved' : z <= -2 && big ? 'worse' : 'no-clear-change';
	return { expected, lift, verdict };
}

/**
 * The finding type a key belongs to, for a finding marked done from a page that the 28-day queue does not hold. The key's first
 * part is not always the type's name (ctr: is "ctr-gap", cannibal: is "cannibalization"), and outcomes are learned per type.
 */
const KEY_TYPES: Record<string, string> = { ctr: 'ctr-gap', cannibal: 'cannibalization', links: 'internal-link', brokenlinks: 'broken-links', 'robots-changed': 'robots', 'robots-error': 'robots', 'submitted-blocked': 'submitted' };
export function typeOfKey(key: string): string {
	const [head, sub] = key.split(':');
	if (head === 'hidden') return sub === 'edge' ? 'page-edge' : sub === 'gem' ? 'gem' : 'hidden';
	return KEY_TYPES[head] ?? head;
}

/** Called when a finding is marked done: store its baseline. Marking it done again the same data day changes nothing. */
export function recordDone(site: Pick<SiteRow, 'id' | 'synced_through'>, key: string, item: (Pick<ActionItem, 'type' | 'title' | 'impact'> & { confidence: ActionItem['confidence'] | null }) | undefined, now = Date.now(), inQueue = true, o: { day0?: string | null; auto?: boolean } = {}) {
	const day0 = o.day0 || siteEnd(site);
	const scope = scopeOfKey(key);
	const start = addDays(day0, -(OUTCOME_DAYS - 1));
	const s = scopeClicks(site.id, scope, start, day0);
	const all = scopeClicks(site.id, { kind: 'site', value: null }, start, day0);
	const type = item?.type ?? typeOfKey(key);
	db()
		.prepare(
			`INSERT OR IGNORE INTO action_outcomes (site_id, key, type, title, impact, confidence, scope_kind, scope_value, done_at, day0, before_clicks, site_before, in_queue, auto)
			 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
		)
		.run(site.id, key, type, (item?.title ?? key).slice(0, 300), item?.impact ?? null, item?.confidence ?? null, scope.kind, scope.value, now, day0, s.clicks, all.clicks, inQueue ? 1 : 0, o.auto ? 1 : 0);
}

/**
 * Finding types where "no longer on the list" means someone fixed it: a broken link, a robots.txt or sitemap problem, a missing
 * tag. Ranking findings (striking distance, decay, CTR gaps...) are left out on purpose: they also vanish when positions drift.
 */
export const FIXABLE_TYPES = new Set(['broken-links', 'onpage', 'blocked', 'robots', 'sitemap', 'submitted', 'dead', 'lastmod', 'tracking', 'internal-link', 'audit']);
/** A fixable finding gone from the list this long, and never marked Done, is recorded as resolved without Done. */
export const GONE_DAYS = 3;
const DAY = 86_400_000;

/**
 * Notice fixable findings that left a site's list without anyone pressing Done, and record each one's outcome as if it had been
 * marked done on the last day it was seen (marked `auto`), so "did it work" and the learned order also count those fixes.
 * `items`: the site's whole list now; `marked`: keys a person marked done or snoozed. A finding seen only once is ignored as noise.
 */
export function trackResolved(site: Pick<SiteRow, 'id' | 'synced_through'>, items: Pick<ActionItem, 'key' | 'type' | 'title' | 'impact' | 'confidence'>[], marked: Set<string>, now = Date.now()): number {
	const d = db();
	const day = siteEnd(site);
	const up = d.prepare(
		`INSERT INTO finding_seen (site_id, key, type, title, impact, confidence, first_seen, last_seen, last_day) VALUES (?,?,?,?,?,?,?,?,?)
		 ON CONFLICT(site_id, key) DO UPDATE SET title = excluded.title, impact = excluded.impact, confidence = excluded.confidence, last_seen = excluded.last_seen, last_day = excluded.last_day`
	);
	let n = 0;
	d.transaction(() => {
		for (const a of items) if (FIXABLE_TYPES.has(a.type)) up.run(site.id, a.key, a.type, a.title.slice(0, 300), a.impact ?? null, a.confidence ?? null, now, now, day);
		const gone = d.prepare('SELECT * FROM finding_seen WHERE site_id = ? AND last_seen < ?').all(site.id, now - GONE_DAYS * DAY) as {
			key: string; type: string; title: string; impact: number | null; confidence: ActionItem['confidence'] | null; first_seen: number; last_seen: number; last_day: string | null;
		}[];
		const del = d.prepare('DELETE FROM finding_seen WHERE site_id = ? AND key = ?');
		for (const g of gone) {
			del.run(site.id, g.key);
			if (marked.has(g.key) || g.last_seen - g.first_seen < DAY) continue;
			recordDone(site, g.key, { type: g.type as ActionItem['type'], title: g.title, impact: g.impact, confidence: g.confidence }, g.last_seen, true, { day0: g.last_day, auto: true });
			n++;
		}
	})();
	return n;
}

/** Back in the queue before it was measured: forget the pending measurement. */
export const forgetPending = (siteId: number, key: string) => void db().prepare('DELETE FROM action_outcomes WHERE site_id = ? AND key = ? AND verdict IS NULL').run(siteId, key);

/** Measure every pending outcome of a site whose 28 days after are now in the data. `detected` = keys the site's queue still finds. */
export function evaluateOutcomes(site: Pick<SiteRow, 'id' | 'synced_through'>, detected: Set<string>, now = Date.now()): number {
	const d = db();
	const end = siteEnd(site);
	const pending = d.prepare('SELECT id, key, scope_kind, scope_value, day0, before_clicks, site_before, in_queue FROM action_outcomes WHERE site_id = ? AND verdict IS NULL').all(site.id) as {
		id: number; key: string; scope_kind: ScopeKind; scope_value: string | null; day0: string; before_clicks: number; site_before: number; in_queue: number;
	}[];
	const upd = d.prepare('UPDATE action_outcomes SET after_clicks = ?, site_after = ?, expected = ?, lift = ?, verdict = ?, still_detected = ?, evaluated_at = ? WHERE id = ?');
	let n = 0;
	for (const p of pending) {
		const afterEnd = addDays(p.day0, OUTCOME_DAYS);
		if (afterEnd > end) continue;
		const scope = { kind: p.scope_kind, value: p.scope_value };
		const a = scopeClicks(site.id, scope, addDays(p.day0, 1), afterEnd);
		const all = scopeClicks(site.id, { kind: 'site', value: null }, addDays(p.day0, 1), afterEnd);
		const j = judge(p.before_clicks, a.clicks, p.site_before, all.clicks, p.scope_kind);
		// a finding that was never on the queue (marked on a findings page) cannot be "no longer detected" by the queue
		upd.run(a.clicks, all.clicks, j.expected, j.lift, j.verdict, p.in_queue ? (detected.has(p.key) ? 1 : 0) : null, now, p.id);
		n++;
	}
	return n;
}

export interface OutcomeRow {
	siteId: number; key: string; type: string; title: string; scope: ScopeKind; target: string | null; doneOn: string; measuredThrough: string;
	clicksBefore: number; clicksAfter: number | null; expectedAfter: number | null; liftVsRestOfSite: number | null; verdict: Verdict | 'pending'; stillDetected: boolean | null; estimatedClicksPer28Days: number | null;
	/** person: marked Done; auto: a fixable finding that left the list without Done */
	resolvedBy: 'person' | 'auto';
}

export function listOutcomes(siteIds: number[], limit = 50): OutcomeRow[] {
	if (!siteIds.length) return [];
	const rows = db()
		.prepare(`SELECT * FROM action_outcomes WHERE site_id IN (${siteIds.map(() => '?').join(',')}) ORDER BY done_at DESC LIMIT ?`)
		.all(...siteIds, limit) as Record<string, unknown>[];
	return rows.map((r) => ({
		siteId: r.site_id as number,
		key: r.key as string,
		type: r.type as string,
		title: r.title as string,
		scope: r.scope_kind as ScopeKind,
		target: (r.scope_value as string | null) ?? null,
		doneOn: r.day0 as string,
		measuredThrough: addDays(r.day0 as string, OUTCOME_DAYS),
		clicksBefore: r.before_clicks as number,
		clicksAfter: (r.after_clicks as number | null) ?? null,
		expectedAfter: r.expected == null ? null : Math.round(r.expected as number),
		liftVsRestOfSite: r.lift == null ? null : Math.round((r.lift as number) * 1000) / 1000,
		verdict: ((r.verdict as Verdict | null) ?? 'pending') as OutcomeRow['verdict'],
		stillDetected: r.still_detected == null ? null : !!r.still_detected,
		estimatedClicksPer28Days: r.impact == null ? null : Math.round(r.impact as number),
		resolvedBy: r.auto ? 'auto' : 'person'
	}));
}

export interface TypeStats { type: string; measured: number; improved: number; worse: number; noClearChange: number; tooLittleData: number; resolved: number; pending: number }

/** Per finding type: how the fixes went, across the given sites (or all). */
export function outcomeStats(siteIds?: number[]): TypeStats[] {
	const where = siteIds ? (siteIds.length ? `WHERE site_id IN (${siteIds.map(() => '?').join(',')})` : 'WHERE 0') : '';
	const rows = db()
		.prepare(
			`SELECT type, SUM(verdict IN ('improved','worse','no-clear-change')) measured, SUM(verdict = 'improved') improved, SUM(verdict = 'worse') worse,
			   SUM(verdict = 'no-clear-change') ncc, SUM(verdict = 'too-little-data') tld, SUM(verdict IS NOT NULL AND still_detected = 0) resolved, SUM(verdict IS NULL) pending
			 FROM action_outcomes ${where} GROUP BY type ORDER BY type`
		)
		.all(...(siteIds ?? [])) as { type: string; measured: number; improved: number; worse: number; ncc: number; tld: number; resolved: number; pending: number }[];
	return rows.map((r) => ({ type: r.type, measured: r.measured ?? 0, improved: r.improved ?? 0, worse: r.worse ?? 0, noClearChange: r.ncc ?? 0, tooLittleData: r.tld ?? 0, resolved: r.resolved ?? 0, pending: r.pending ?? 0 }));
}

/**
 * Learned weights per finding type for the to-do list's order: a type whose fixes beat the rest of the site more often than the
 * average type moves up, one that rarely does moves down. Only types with MIN_MEASURED measured outcomes get one, and the weight
 * stays within 0.6-1.4, so a handful of results cannot reorder the list. Shrunk towards the average (one improved and one
 * not, added to each type) because the counts are small.
 */
export function learnedWeights(stats: TypeStats[] = outcomeStats()): Record<string, number> {
	const usable = stats.filter((s) => s.measured >= MIN_MEASURED);
	if (!usable.length) return {};
	const total = stats.reduce((a, s) => a + s.measured, 0);
	const overall = (stats.reduce((a, s) => a + s.improved, 0) + 1) / (total + 2);
	const out: Record<string, number> = {};
	for (const s of usable) out[s.type] = Math.round(Math.min(1.4, Math.max(0.6, (s.improved + 1) / (s.measured + 2) / overall)) * 100) / 100;
	return out;
}
