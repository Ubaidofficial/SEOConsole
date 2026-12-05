import { clientForSite } from './clients';
import { db } from './db';
import { GoogleApiError, type InspectionResult } from './google';

/** URL Inspection answers are reused for 12 hours: the API is quota-limited. */
export const INSPECT_TTL = 12 * 3600_000;
export const MAX_INSPECT_URLS = 20;

export interface InspectOutcome { url: string; fromCache: boolean; /** the call failed (the last good answer, if any, is kept) */ failed?: boolean }
export interface StoredInspection { url: string; at: number; r: InspectionResult & { error?: string } }

/**
 * Inspect URLs through Google (3 at a time, newest cached answer reused unless `force`), storing each answer. A stored error is
 * never reused as an answer. When Google says the daily quota is used up (429) or refuses the account (401/403), the rest of the
 * list is not sent: each further call would fail the same way, and a 20-URL list would wait on all of them.
 */
export async function inspectUrls(siteId: number, urls: string[], force: boolean): Promise<{ live: number; cached: number; failed: number; skipped: number; stopped: string | null; outcomes: InspectOutcome[] }> {
	const { client, site } = clientForSite(siteId);
	const d = db();
	const get = d.prepare('SELECT fetched_at, result FROM url_inspections WHERE site_id = ? AND url = ?');
	const put = d.prepare('INSERT OR REPLACE INTO url_inspections (site_id, url, fetched_at, result) VALUES (?,?,?,?)');
	let live = 0;
	let cached = 0;
	let failed = 0;
	let stopped: string | null = null;
	const outcomes: InspectOutcome[] = [];
	const queue = [...new Set(urls)].slice(0, MAX_INSPECT_URLS);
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
				put.run(siteId, u, Date.now(), JSON.stringify(await client.inspectUrl(site.site_url, u)));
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
	return { live, cached, failed, skipped: queue.length, stopped, outcomes };
}

export function storedInspection(siteId: number, url: string): StoredInspection | null {
	const r = db().prepare('SELECT fetched_at, result FROM url_inspections WHERE site_id = ? AND url = ?').get(siteId, url) as { fetched_at: number; result: string } | undefined;
	return r ? { url, at: r.fetched_at, r: JSON.parse(r.result) } : null;
}
