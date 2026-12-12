import { db } from './db';
import { config } from './config';
import { clientForSite, getSite, type SiteRow } from './clients';
import { GoogleApiError, type GscClient } from './google';
import { pacificToday } from './dates';
import { periodFor, topPages } from './queries';
import { comparability } from './insights';
import { neverShownUrls } from './sitemapcov';
import { inProperty } from '../property';
import { flatten, saveInspection } from './inspect';
import { indexState, withoutFragment, type IndexState } from '../indexing';

/** The nested API shape -> the flat one the diff works on. */
export { flatten };

const TTL_MS = 20 * 3600_000;
const AUTH_BACKOFF_MS = 6 * 3600_000;
const FAIL_BACKOFF_MS = 2 * 3600_000;

export type MonitorOutcome = 'done' | 'quota' | 'auth' | 'failed';
export interface MonitorRun { checked: number; events: number; errors: number; stoppedEarly: string | null; outcome: MonitorOutcome; candidates: Record<'pinned' | 'new' | 'gap' | 'lost' | 'top', number> }

// ── watch list: URLs that must always be checked first ───────────────────────
export const watchList = (siteId: number) => (db().prepare('SELECT url FROM index_watch WHERE site_id = ? ORDER BY added_at').all(siteId) as { url: string }[]).map((r) => r.url);
/** `source` 'submit' marks URLs put here by a submission, so they can be taken off again; a URL the owner pinned stays pinned (INSERT OR IGNORE keeps its NULL source). */
export const WATCH_MAX = 200;
/** Returns how many were taken (at most WATCH_MAX a call). */
export const addWatch = (siteId: number, urls: string[], source: 'submit' | null = null): number => {
	const ins = db().prepare('INSERT OR IGNORE INTO index_watch (site_id, url, added_at, source) VALUES (?,?,?,?)');
	const take = urls.slice(0, WATCH_MAX);
	for (const u of take) ins.run(siteId, u, Date.now(), source);
	return take.length;
};
export const removeWatch = (siteId: number, url: string) => void db().prepare('DELETE FROM index_watch WHERE site_id = ? AND url = ?').run(siteId, url);

/** Every URL the monitor would check for a site, by tier, with what was stored for each the last time. */
function monitorCandidates(site: SiteRow) {
	const p = periodFor(site, 28);
	const cmp = comparability(site, p);
	const nowRows = topPages(site.id, p.start, p.end, {}, 5000).map((r) => r.page);
	const nowSet = new Set(nowRows);
	const prevSet = new Set(cmp.comparable ? topPages(site.id, p.prevStart, p.prevEnd, {}, 50_000).map((r) => r.page) : []);
	const pinned = watchList(site.id);
	const pinnedSet = new Set(pinned);
	const fresh = cmp.comparable ? nowRows.filter((u) => !prevSet.has(u) && !pinnedSet.has(u)) : [];
	const freshSet = new Set(fresh);
	const gap = neverShownUrls(site, 200).filter((u) => !pinnedSet.has(u) && !freshSet.has(u));
	const gapSet = new Set(gap);
	const lost = cmp.comparable ? topPages(site.id, p.prevStart, p.prevEnd, {}, 200).map((r) => r.page).filter((u) => !nowSet.has(u) && !pinnedSet.has(u)).slice(0, 20) : [];
	const lostSet = new Set(lost);
	const top = nowRows.slice(0, 500).filter((u) => !pinnedSet.has(u) && !freshSet.has(u) && !lostSet.has(u) && !gapSet.has(u));
	const tiers: [string[], number][] = [[pinned, 0], [fresh, 1], [gap, 2], [lost, 3], [top, 4]];
	const tierOf = new Map<string, number>();
	// Google's URL Inspection refuses a URL outside the property with a 403 that reads like lost access; such a URL (a pinned one on
	// another host variant, say) would end every run with "reconnect the account". It is never sent.
	// A jump link Search Console reports (page#section) is checked as its page: Google never indexes the anchor on its own.
	for (const [urls, t] of tiers)
		for (const raw of urls) {
			const u = withoutFragment(raw);
			if (!tierOf.has(u) && inProperty(u, site.site_url)) tierOf.set(u, t);
		}
	const seen = new Map((db().prepare('SELECT url, fetched_at, result FROM url_inspections WHERE site_id = ?').all(site.id) as { url: string; fetched_at: number; result: string }[]).map((r) => [r.url, r]));
	return { tierOf, seen };
}

/**
 * How many URLs a "Check now" would inspect: those not checked in the last 20 hours. A run with none due ends at once, so the
 * button says so instead of "reload in a minute". `nextAt` is when the earliest checked one becomes due again.
 */
export function monitorDue(siteId: number, now = Date.now()): { due: number; total: number; nextAt: number | null } {
	const site = getSite(siteId);
	if (!site) return { due: 0, total: 0, nextAt: null };
	const { tierOf, seen } = monitorCandidates(site);
	let due = 0, nextAt: number | null = null;
	for (const u of tierOf.keys()) {
		const at = seen.get(u)?.fetched_at;
		if (at == null || now - at > TTL_MS) due++;
		else nextAt = Math.min(nextAt ?? Infinity, at + TTL_MS);
	}
	return { due, total: tierOf.size, nextAt };
}

/**
 * Re-inspect a site's URLs with Google's URL Inspection and record what changed since the last look: de-indexed, newly
 * indexed, canonical swapped, robots-blocked, fetch errors.
 *
 * Which URLs, in priority order, because the daily quota is the scarce resource and the pages whose indexing is in doubt
 * matter most:
 *   1. the watch list (money pages and templates the owner pinned)
 *   2. new pages: shown for the first time in the last period, so whether they got indexed is still open
 *   3. sitemap URLs that Search Console has never shown (no impression in 90 days): the classic hiding place of an indexing problem
 *   4. pages that lost their visibility
 *   5. the biggest pages by clicks
 * Within a tier the least recently checked go first, so coverage rotates. At most `limit` per run (INDEX_MONITOR_URLS),
 * three at a time. A failed call never overwrites the last good result.
 *
 * How a run ends decides when it tries again (see the `outcome`): finished -> tomorrow; quota (429) -> tomorrow, since the quota
 * resets daily; refused (401/403) -> in 6 h, with the reason shown; every call failed -> in 2 h.
 */
export async function monitorSite(siteId: number, o: { client?: GscClient; limit?: number; force?: boolean } = {}): Promise<MonitorRun> {
	const { client, site } = o.client ? { client: o.client, site: clientForSite(siteId).site } : clientForSite(siteId);
	const limit = o.limit ?? config.indexMonitorUrls;
	const { tierOf, seen } = monitorCandidates(site);
	const queue = [...tierOf.keys()]
		.filter((u) => o.force || !seen.has(u) || Date.now() - seen.get(u)!.fetched_at > TTL_MS)
		.sort((a, b) => tierOf.get(a)! - tierOf.get(b)! || (seen.get(a)?.fetched_at ?? 0) - (seen.get(b)?.fetched_at ?? 0))
		.slice(0, limit);
	const picked = { pinned: 0, new: 0, gap: 0, lost: 0, top: 0 };
	for (const u of queue) picked[(['pinned', 'new', 'gap', 'lost', 'top'] as const)[tierOf.get(u)!]]++;
	const run: MonitorRun = { checked: 0, events: 0, errors: 0, stoppedEarly: null, outcome: 'done', candidates: picked };
	let lastError = '';
	const worker = async () => {
		for (let u = queue.shift(); u && !run.stoppedEarly; u = queue.shift()) {
			try {
				const next = await client.inspectUrl(site.site_url, u);
				run.events += saveInspection(siteId, u, next);
				run.checked++;
			} catch (e) {
				run.errors++;
				lastError = e instanceof Error ? e.message : String(e);
				if (e instanceof GoogleApiError && e.status === 429) (run.stoppedEarly = "Google's URL Inspection quota was reached; the rest will be checked tomorrow."), (run.outcome = 'quota');
				else if (e instanceof GoogleApiError && (e.status === 401 || e.status === 403)) (run.stoppedEarly = e.message), (run.outcome = 'auth');
			}
		}
	};
	await Promise.all([worker(), worker(), worker()]);
	if (run.outcome === 'done' && run.checked === 0 && run.errors > 0) run.outcome = 'failed';
	finishRun(siteId, run, lastError);
	return run;
}

/** Record how the run ended: when to try again and what to tell the user. */
function finishRun(siteId: number, run: MonitorRun, lastError: string) {
	const d = db();
	const today = pacificToday();
	const set = d.prepare('UPDATE sites SET index_checked_on = ?, index_message = ?, index_next_at = ? WHERE id = ?');
	if (run.outcome === 'done') set.run(today, null, null, siteId);
	else if (run.outcome === 'quota') set.run(today, `Google's URL Inspection quota was reached after ${run.checked} URL${run.checked === 1 ? '' : 's'}. It resumes tomorrow.`, null, siteId);
	else if (run.outcome === 'auth') set.run(null, `Google refused the inspection (${run.stoppedEarly}). Reconnect the Google account on the Accounts page; it will retry in a few hours.`, Date.now() + AUTH_BACKOFF_MS, siteId);
	else set.run(null, `Every inspection failed (last error: ${lastError || 'unknown'}). It will retry in a couple of hours.`, Date.now() + FAIL_BACKOFF_MS, siteId);
	if (run.checked > 0) {
		const s = indexSummary(siteId);
		d.prepare('INSERT OR REPLACE INTO index_history (site_id, day, indexed, not_indexed, unknown) VALUES (?,?,?,?,?)').run(siteId, today, s.counts.indexed, s.counts.not_indexed, s.counts.unknown);
	}
}

/** How long an inspection counts in the index summary: the monitor re-checks what it watches far more often than this, so an older one
 * is a URL that left the rotation (a deleted page, a one-off check) and would otherwise sit in "not indexed" for ever. */
export const SUMMARY_MAX_AGE_MS = 30 * 86_400_000;
export function indexSummary(siteId: number, now = Date.now()) {
	const rows = db().prepare('SELECT url, fetched_at, result FROM url_inspections WHERE site_id = ? AND fetched_at >= ?').all(siteId, now - SUMMARY_MAX_AGE_MS) as { url: string; fetched_at: number; result: string }[];
	const counts: Record<IndexState, number> = { indexed: 0, not_indexed: 0, unknown: 0 };
	const notIndexed: { url: string; coverage: string | null; at: number }[] = [];
	const reasons = new Map<string, number>();
	let newest = 0;
	for (const r of rows) {
		// a page#section checked before jump links were folded into their page: Google calls every one of them unknown
		if (withoutFragment(r.url) !== r.url) continue;
		const f = flatten(JSON.parse(r.result));
		const s = indexState(f);
		counts[s]++;
		newest = Math.max(newest, r.fetched_at);
		if (s === 'not_indexed') {
			notIndexed.push({ url: r.url, coverage: f?.coverageState ?? null, at: r.fetched_at });
			const why = f?.coverageState ?? 'No reason given';
			reasons.set(why, (reasons.get(why) ?? 0) + 1);
		}
	}
	return {
		checked: rows.filter((r) => withoutFragment(r.url) === r.url).length,
		counts,
		indexedShare: counts.indexed + counts.not_indexed ? counts.indexed / (counts.indexed + counts.not_indexed) : null,
		lastCheck: newest || null,
		reasons: [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
		/** newest checks first, so a page that just dropped out is at the top */
		notIndexed: notIndexed.sort((a, b) => b.at - a.at).slice(0, 200)
	};
}

export const indexHistory = (siteId: number, days = 90) =>
	db().prepare('SELECT day, indexed, not_indexed notIndexed, unknown FROM index_history WHERE site_id = ? ORDER BY day DESC LIMIT ?').all(siteId, days).reverse() as { day: string; indexed: number; notIndexed: number; unknown: number }[];

export function recentEvents(siteId: number, limit = 100) {
	return db().prepare('SELECT url, at, kind, detail FROM index_events WHERE site_id = ? ORDER BY at DESC, id DESC LIMIT ?').all(siteId, limit) as { url: string; at: number; kind: string; detail: string | null }[];
}
