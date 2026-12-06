import { clientForSite } from './clients';
import { inProperty } from '../property';
import { db } from './db';
import { GoogleApiError, type InspectionResult } from './google';
import { diffInspection, indexState, type Inspected } from '../indexing';

export const flatten = (r: (InspectionResult & { error?: string }) | null | undefined): Inspected | null => (r ? { ...r.indexStatusResult, error: r.error } : null);

/**
 * Store Google's answer for a URL and record what changed since the stored one (dropped out of the index, back in, canonical swapped,
 * blocked). Every inspection goes through here (the monitor, the Inspect tab, the Request list, the rechecks after a submit), so a change
 * is recorded whichever of them sees it first. Returns the number of events recorded.
 */
export function saveInspection(siteId: number, url: string, next: InspectionResult): number {
	const d = db();
	const old = d.prepare('SELECT result FROM url_inspections WHERE site_id = ? AND url = ?').get(siteId, url) as { result: string } | undefined;
	const events = diffInspection(old ? flatten(JSON.parse(old.result)) : null, flatten(next)!);
	const at = Date.now();
	d.transaction(() => {
		d.prepare('INSERT OR REPLACE INTO url_inspections (site_id, url, fetched_at, result) VALUES (?,?,?,?)').run(siteId, url, at, JSON.stringify(next));
		const ev = d.prepare('INSERT INTO index_events (site_id, url, at, kind, detail) VALUES (?,?,?,?,?)');
		for (const e of events) ev.run(siteId, url, at, e.kind, e.detail);
	})();
	return events.length;
}

/** URL Inspection answers are reused for 12 hours: the API is quota-limited. */
export const INSPECT_TTL = 12 * 3600_000;
export const MAX_INSPECT_URLS = 20;

export interface InspectOutcome { url: string; fromCache: boolean; /** the call failed (the last good answer, if any, is kept) */ failed?: boolean }
/** URLs whose newest stored inspection says they are indexed: a page that dropped out and has come back since is not a loss any more. */
export function backInIndex(siteId: number, urls: string[]): Set<string> {
	const get = db().prepare('SELECT result FROM url_inspections WHERE site_id = ? AND url = ?');
	return new Set(urls.filter((u) => {
		const r = get.get(siteId, u) as { result: string } | undefined;
		return !!r && indexState(flatten(JSON.parse(r.result))) === 'indexed';
	}));
}

/**
 * Of these URLs, the ones whose newest stored answer says Google dropped them because the page itself told it to: a 404 or 410, a
 * noindex tag or header, or a redirect to another page. Leaving the index is then what was asked for (a deleted or retired page), not an unexplained loss; whether
 * the page should still earn clicks is the "returns a 404" and "blocked from indexing" findings' business. Maps each to its reason.
 */
export function droppedAsTold(siteId: number, urls: string[]): Map<string, '404' | 'noindex' | 'redirect'> {
	const get = db().prepare('SELECT result FROM url_inspections WHERE site_id = ? AND url = ?');
	const drop = db().prepare("SELECT detail FROM index_events WHERE site_id = ? AND url = ? AND kind = 'deindexed' ORDER BY at DESC LIMIT 1");
	const out = new Map<string, '404' | 'noindex' | 'redirect'>();
	for (const u of urls) {
		const row = get.get(siteId, u) as { result: string } | undefined;
		let f = row ? flatten(JSON.parse(row.result)) : null;
		// Weeks after a redirect, a 404 or a noindex, Google forgets the address altogether and answers "URL is unknown to Google". That
		// says nothing about why the page left, so the reason Google gave when it dropped the page (kept on the event) is used instead.
		if (!f || /^url is unknown to google/i.test(f.coverageState ?? '')) {
			const why = (drop.get(siteId, u) as { detail: string | null } | undefined)?.detail;
			if (why) f = { coverageState: why };
		}
		if (!f) continue;
		// A soft 404 is Google's judgement of a page that answers 200, not the page asking to go, so it stays an unexplained loss.
		if (f.pageFetchState === 'NOT_FOUND' || /not found \(404\)/i.test(f.coverageState ?? '')) out.set(u, '404');
		else if (f.indexingState === 'BLOCKED_BY_META_TAG' || f.indexingState === 'BLOCKED_BY_HTTP_HEADER' || /noindex/i.test(f.coverageState ?? '')) out.set(u, 'noindex');
		// "Page with redirect": the address now sends visitors and Google on to another page, which is indexed in its place (a move, not a
		// loss). A redirect that fails is a fetch error (REDIRECT_ERROR), not this, and stays a problem.
		else if (/^page with redirect/i.test(f.coverageState ?? '') && f.pageFetchState !== 'REDIRECT_ERROR') out.set(u, 'redirect');
	}
	return out;
}

/**
 * Pages that left the index, split the way the to-do list and the alerts judge them: `lost` (still out, for no reason the page gave)
 * and `asTold` (now a 404, noindex or redirect, so Google did what the page asked). Pages back in the index since count as neither.
 */
export function splitDrops(siteId: number, urls: Iterable<string>): { lost: string[]; asTold: string[] } {
	const all = [...new Set(urls)];
	const back = backInIndex(siteId, all);
	const out = all.filter((u) => !back.has(u));
	const told = droppedAsTold(siteId, out);
	return { lost: out.filter((u) => !told.has(u)), asTold: out.filter((u) => told.has(u)) };
}

export interface StoredInspection { url: string; at: number; r: InspectionResult & { error?: string } }

/**
 * Inspect URLs through Google (3 at a time, newest cached answer reused unless `force`), storing each answer. A stored error is
 * never reused as an answer. When Google says the daily quota is used up (429) or refuses the account (401/403), the rest of the
 * list is not sent: each further call would fail the same way, and a 20-URL list would wait on all of them.
 */
export async function inspectUrls(siteId: number, urls: string[], force: boolean): Promise<{ live: number; cached: number; failed: number; skipped: number; outside: number; stopped: string | null; outcomes: InspectOutcome[] }> {
	const { client, site } = clientForSite(siteId);
	const d = db();
	const get = d.prepare('SELECT fetched_at, result FROM url_inspections WHERE site_id = ? AND url = ?');
	const put = d.prepare('INSERT OR REPLACE INTO url_inspections (site_id, url, fetched_at, result) VALUES (?,?,?,?)');
	let live = 0;
	let cached = 0;
	let failed = 0;
	let stopped: string | null = null;
	const outcomes: InspectOutcome[] = [];
	// Google answers a URL outside the property with a 403 that reads like lost access and would stop the whole list: never send one.
	const unique = [...new Set(urls)].slice(0, MAX_INSPECT_URLS);
	const queue = unique.filter((u) => inProperty(u, site.site_url));
	const outside = unique.length - queue.length;
	const worker = async () => {
		// Check before taking the next URL, so one left after a stop is counted as not sent.
		for (let u = stopped ? undefined : queue.shift(); u; u = stopped ? undefined : queue.shift()) {
			const hit = get.get(siteId, u) as { fetched_at: number; result: string } | undefined;
			const good = !!hit && !(JSON.parse(hit.result) as { error?: string }).error;
			if (hit && good && !force && Date.now() - hit.fetched_at < INSPECT_TTL) {
				cached++;
				outcomes.push({ url: u, fromCache: true });
				continue;
			}
			try {
				saveInspection(siteId, u, await client.inspectUrl(site.site_url, u));
				live++;
				outcomes.push({ url: u, fromCache: false });
			} catch (e) {
				// Keep the last good result (the indexing monitor diffs against it); only record the error if there is nothing better.
				if (!good) put.run(siteId, u, Date.now(), JSON.stringify({ error: e instanceof Error ? e.message : 'Inspection failed' }));
				failed++;
				outcomes.push({ url: u, fromCache: false, failed: true });
				if (e instanceof GoogleApiError && e.status === 429) stopped = "Google's URL Inspection quota for this property is used up for today (2,000 checks); it resets at midnight Pacific time.";
				else if (e instanceof GoogleApiError && (e.status === 401 || e.status === 403)) stopped = `Google refused the inspection (${e.message}). Reconnect the Google account on the Accounts page.`;
			}
		}
	};
	await Promise.all([worker(), worker(), worker()]);
	return { live, cached, failed, skipped: queue.length, outside, stopped, outcomes };
}

export function storedInspection(siteId: number, url: string): StoredInspection | null {
	const r = db().prepare('SELECT fetched_at, result FROM url_inspections WHERE site_id = ? AND url = ?').get(siteId, url) as { fetched_at: number; result: string } | undefined;
	return r ? { url, at: r.fetched_at, r: JSON.parse(r.result) } : null;
}
