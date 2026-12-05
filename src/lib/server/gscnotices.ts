import { db } from './db';
import type { GscClient } from './google';

/**
 * Search Console's own notices that its API does expose. Google's Messages inbox has no API (the Search Console API offers search
 * analytics, sitemaps, sites and URL inspection only), so the notices it emails are rebuilt here from API data where that is possible:
 *
 * - sitemap errors: the sitemap report (sitemaps.list) gives each submitted sitemap's error and warning counts. It is read on each
 *   sync and kept in gsc_sitemaps; the built-in "Sitemap errors" alert rule judges it hourly (src/lib/server/alerts.ts).
 * - lost access: the property sync already raises "Search Console access lost" (setSearchConsoleAccess in alerts.ts).
 * - pages leaving the index: the index monitor's URL inspections feed the "Pages leaving Google" rule.
 *
 * Everything else Google only emails (manual actions, security issues, new owners, indexing issue spikes) comes in through the
 * forwarded-email endpoint (src/lib/server/gscmail.ts).
 */

export interface StoredSitemap { path: string; errors: number; warnings: number; isPending: boolean; lastSubmitted: string | null; lastDownloaded: string | null }

/** Read the sitemap report and replace what is stored for the site. Extra data: returns false on failure, never throws. */
export async function readSitemapReport(client: Pick<GscClient, 'listSitemaps'>, siteId: number, siteUrl: string, now = Date.now()): Promise<boolean> {
	if (typeof client.listSitemaps !== 'function') return false;
	let list: Awaited<ReturnType<GscClient['listSitemaps']>>;
	try {
		list = await client.listSitemaps(siteUrl);
	} catch {
		return false; // the last good report stays, so a passing API error neither opens nor ends the alert
	}
	const d = db();
	d.transaction(() => {
		d.prepare('DELETE FROM gsc_sitemaps WHERE site_id = ?').run(siteId);
		const ins = d.prepare('INSERT OR REPLACE INTO gsc_sitemaps (site_id, path, errors, warnings, is_pending, last_submitted, last_downloaded) VALUES (?,?,?,?,?,?,?)');
		for (const s of list) if (s.path) ins.run(siteId, s.path, Math.max(0, Number(s.errors) || 0), Math.max(0, Number(s.warnings) || 0), s.isPending ? 1 : 0, s.lastSubmitted ?? null, s.lastDownloaded ?? null);
		d.prepare('UPDATE sites SET gsc_sitemaps_at = ? WHERE id = ?').run(now, siteId);
	})();
	return true;
}

/**
 * After a sitemap was removed or submitted: read Search Console's list again so the stored report (the Indexing badge and the
 * "Sitemap errors" alert) stops naming a removed sitemap. If the read fails, at least forget the removed one.
 */
export async function refreshSitemapReport(client: Pick<GscClient, 'listSitemaps'>, siteId: number, siteUrl: string, removed?: string): Promise<void> {
	if (!(await readSitemapReport(client, siteId, siteUrl)) && removed) db().prepare('DELETE FROM gsc_sitemaps WHERE site_id = ? AND path = ?').run(siteId, removed);
	const { rejudge } = await import('./alerts');
	rejudge(siteId, 'sitemap_errors');
}

/** The stored report: null when it was never read; else every sitemap, those with errors first. */
export function sitemapReport(siteId: number): { readAt: number; sitemaps: StoredSitemap[] } | null {
	const at = db().prepare('SELECT gsc_sitemaps_at a FROM sites WHERE id = ?').get(siteId) as { a: number | null } | undefined;
	if (!at?.a) return null;
	const rows = db().prepare('SELECT path, errors, warnings, is_pending, last_submitted, last_downloaded FROM gsc_sitemaps WHERE site_id = ? ORDER BY errors DESC, warnings DESC, path').all(siteId) as { path: string; errors: number; warnings: number; is_pending: number; last_submitted: string | null; last_downloaded: string | null }[];
	return { readAt: at.a, sitemaps: rows.map((r) => ({ path: r.path, errors: r.errors, warnings: r.warnings, isPending: !!r.is_pending, lastSubmitted: r.last_submitted, lastDownloaded: r.last_downloaded })) };
}
