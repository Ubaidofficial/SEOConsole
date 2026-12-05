import { db } from './db';

/** One line of the Indexing hub's sub-navigation: a short status beside a tab's name, and how it should read. */
export interface HubBadge {
	text: string;
	tone: 'good' | 'warn' | 'bad' | 'muted';
	title: string;
}
export type HubStatus = Partial<Record<'/indexing' | '/submit' | '/request' | '/sitemaps' | '/indexnow', HubBadge>>;

const n = (sql: string, ...args: unknown[]) => ((db().prepare(sql).get(...args) as { n: number | null } | undefined)?.n ?? 0) as number;
const plural = (k: number, one: string, many = `${one}s`) => `${k.toLocaleString('en-US')} ${k === 1 ? one : many}`;

/**
 * What each of the six indexing tabs has waiting, from stored data only (no Google call), for the hub's sub-navigation: pages the
 * last check found not indexed, URLs queued to send, pages on the Request list, sitemap errors and warnings, and whether IndexNow
 * is set up. A tab with nothing to say gets no badge.
 */
export function hubStatus(siteId: number): HubStatus {
	const out: HubStatus = {};

	const last = db().prepare('SELECT day, indexed, not_indexed FROM index_history WHERE site_id = ? ORDER BY day DESC LIMIT 1').get(siteId) as { day: string; indexed: number; not_indexed: number } | undefined;
	if (last) out['/indexing'] = last.not_indexed ? { text: `${last.not_indexed.toLocaleString('en-US')} not indexed`, tone: 'warn', title: `In the check of ${last.day}: ${plural(last.not_indexed, 'page')} not indexed, ${plural(last.indexed, 'page')} indexed.` } : { text: 'all indexed', tone: 'good', title: `Every page checked on ${last.day} was indexed.` };

	const queued = n('SELECT COUNT(*) n FROM index_queue WHERE site_id = ?', siteId);
	if (queued) out['/submit'] = { text: `${queued.toLocaleString('en-US')} queued`, tone: 'muted', title: `${plural(queued, 'URL')} waiting to be sent: over today's limit, or spread over several days.` };

	const pending = n("SELECT COUNT(*) n FROM index_requests WHERE site_id = ? AND status = 'pending'", siteId);
	const problems = n("SELECT COUNT(*) n FROM index_requests WHERE site_id = ? AND status = 'problem'", siteId);
	if (problems) out['/request'] = { text: `${problems} to fix`, tone: 'bad', title: `${plural(problems, 'page')} Google cannot index until something is fixed${pending ? `, and ${plural(pending, 'page')} to ask about` : ''}.` };
	else if (pending) out['/request'] = { text: `${pending} to ask`, tone: 'warn', title: `${plural(pending, 'page')} on the list to request in Search Console.` };

	const maps = db().prepare('SELECT COUNT(*) n, COALESCE(SUM(errors), 0) errors, COALESCE(SUM(warnings), 0) warnings FROM gsc_sitemaps WHERE site_id = ?').get(siteId) as { n: number; errors: number; warnings: number };
	if (maps.errors) out['/sitemaps'] = { text: plural(maps.errors, 'error'), tone: 'bad', title: `Search Console reports ${plural(maps.errors, 'error')} in this site's sitemaps.` };
	else if (maps.warnings) out['/sitemaps'] = { text: plural(maps.warnings, 'warning'), tone: 'warn', title: `Search Console reports ${plural(maps.warnings, 'warning')} in this site's sitemaps.` };
	else if (maps.n) out['/sitemaps'] = { text: 'clean', tone: 'good', title: `${plural(maps.n, 'sitemap')} in Search Console, no warnings or errors.` };

	const key = db().prepare('SELECT auto FROM indexnow_keys WHERE site_id = ?').get(siteId) as { auto: number } | undefined;
	if (key) {
		const hosts = db().prepare('SELECT ok FROM indexnow_hosts WHERE site_id = ?').all(siteId) as { ok: number }[];
		const bad = hosts.filter((h) => !h.ok).length;
		if (!hosts.length) out['/indexnow'] = { text: 'not verified', tone: 'warn', title: 'A key exists, but no host has been checked for its key file yet.' };
		else if (bad) out['/indexnow'] = { text: 'key not found', tone: 'bad', title: `The key file was not found on ${plural(bad, 'host')}: submissions there are refused.` };
		else out['/indexnow'] = { text: key.auto ? 'automatic' : 'on', tone: 'good', title: key.auto ? 'Set up; new and changed sitemap URLs are sent automatically.' : 'Set up; URLs are sent when you submit them.' };
	} else out['/indexnow'] = { text: 'off', tone: 'muted', title: 'Not set up: Bing and other IndexNow engines are not told about changes.' };

	return out;
}
