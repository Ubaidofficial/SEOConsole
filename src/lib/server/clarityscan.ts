import { db, audit } from './db';
import { getSite } from './clients';
import { linksFor } from './links';
import { fetchPage, guardedFetch, pagesToCheck } from './onpage';
import { looksUnavailable, pageProblem, parseOnPage } from '../onpage';
import { normalizeUrl } from '../analytics';
import { demoPageFetch } from './demo-channels';
import { gtmSnapshot } from './tracking';
import { isDomainProperty } from '../property';
import { clarityInstall, removedOnPurpose, scanHtml, type ClarityInstall, type ClarityInstallInput, type ScannedPage } from '../clarityinstall';
import type { ClarityMetric } from './clarity';

/** The page to start from: https://example.com/ for a domain property (a redirect to www. is followed), the prefix itself otherwise. */
export function homeUrl(siteUrl: string): string {
	return isDomainProperty(siteUrl) ? `https://${siteUrl.slice('sc-domain:'.length)}/` : siteUrl;
}

/**
 * A page the site keeps out of Google on purpose, so not an outage: one answering 410 Gone (see removedOnPurpose), or one other than
 * the home page that carries noindex, is not a "temporarily unavailable" placeholder, and is left out of the site's own sitemap (a thin
 * hub held back until it has enough listings). Only a complete sitemap read can show a page is left out; an older scan that did not
 * record whether the page was a placeholder never counts.
 */
export function hiddenOnPurpose(siteId: number, p: Pick<ScannedPage, 'url' | 'status' | 'problem' | 'placeholder'>, home: string): boolean {
	if (removedOnPurpose(p, home)) return true;
	if (p.url === home || p.placeholder !== false || !/noindex/i.test(p.problem ?? '')) return false;
	const d = db();
	const sync = d.prepare('SELECT urls, truncated, error FROM sitemap_sync WHERE site_id = ?').get(siteId) as { urls: number; truncated: number; error: string | null } | undefined;
	if (!sync || !sync.urls || sync.truncated || sync.error) return false;
	return !d.prepare('SELECT 1 FROM sitemap_urls WHERE site_id = ? AND norm = ?').get(siteId, normalizeUrl(p.url));
}

/**
 * The home page and the two pages earning the most clicks: enough to see a site-wide script, cheap enough to run daily. A top page the
 * last check found answering 410 Gone was removed on purpose (an expired job still earning clicks from old results), so the next page
 * takes its place: checking it again every day would only report the same removal as an outage. So does a page kept out of Google on
 * purpose (see hiddenOnPurpose).
 */
export function pagesToScan(siteId: number): string[] {
	const site = getSite(siteId)!;
	const home = homeUrl(site.site_url);
	let top: string[] = [];
	try {
		top = pagesToCheck(siteId, 8);
	} catch {
		/* no Search Console data yet: the home page alone */
	}
	const gone = new Set((storedClarityScan(siteId)?.pages ?? []).filter((p) => hiddenOnPurpose(siteId, p, home)).map((p) => p.url));
	return [...new Set([home, ...top.filter((u) => !gone.has(u))])].slice(0, 3);
}

/** Fetch the pages and record which Clarity projects and Tag Manager containers each one loads. Never throws for a page. */
export async function runClarityScan(siteId: number, o: { fetchImpl?: typeof fetch } = {}): Promise<ScannedPage[]> {
	const site = getSite(siteId)!;
	const isDemo = !!(db().prepare('SELECT is_demo FROM accounts WHERE id = ?').get(site.account_id) as { is_demo: number } | undefined)?.is_demo;
	const fetchImpl = o.fetchImpl ?? (isDemo ? demoPageFetch(site.site_url) : guardedFetch);
	const pages: ScannedPage[] = [];
	for (const url of pagesToScan(siteId)) {
		const f = await fetchPage(url, site.site_url, fetchImpl);
		// a failed fetch (timeout, blocked) says nothing about the page; a real answer (404, 5xx, noindex, "temporarily unavailable") does
		const problem = f.status ? pageProblem(f.status, f.html) : null;
		const answered = { ...(problem ? { problem } : {}), ...(f.status ? { status: f.status } : {}), ...(f.html ? { placeholder: looksUnavailable(parseOnPage(f.html)) } : {}) };
		pages.push(f.html ? { url, ok: true, ...scanHtml(f.html), ...answered } : { url, ok: false, error: f.error ?? 'Could not fetch the page.', clarityIds: [], clarityLoader: false, gtmIds: [], ...answered });
	}
	db().prepare('INSERT OR REPLACE INTO clarity_scans (site_id, checked_at, payload) VALUES (?,?,?)').run(siteId, Date.now(), JSON.stringify(pages));
	return pages;
}

export function storedClarityScan(siteId: number): { checkedAt: number; pages: ScannedPage[] } | null {
	const r = db().prepare('SELECT checked_at, payload FROM clarity_scans WHERE site_id = ?').get(siteId) as { checked_at: number; payload: string } | undefined;
	return r ? { checkedAt: r.checked_at, pages: JSON.parse(r.payload) as ScannedPage[] } : null;
}

/** Sessions in the newest stored Clarity snapshot, or null when there is none. */
function latestSessions(siteId: number): number | null {
	const r = db().prepare("SELECT payload FROM clarity_snapshots WHERE site_id = ? AND dimension = '' ORDER BY day DESC LIMIT 1").get(siteId) as { payload: string } | undefined;
	if (!r) return null;
	const traffic = (JSON.parse(r.payload) as ClarityMetric[]).find((m) => m.metricName === 'Traffic')?.information ?? [];
	return traffic.reduce((a, x) => a + Number(x.totalSessionCount ?? 0), 0);
}

export function clarityInstallInput(siteId: number): ClarityInstallInput {
	const links = linksFor(siteId);
	const snap = links.gtm ? gtmSnapshot(siteId) : null;
	return {
		connected: !!links.clarity,
		sessions: links.clarity ? latestSessions(siteId) : null,
		scan: storedClarityScan(siteId),
		gtm: snap ? { publicId: snap.publicId ?? snap.containerPath, published: snap.published, clarityTags: snap.tags.filter((t) => t.clarity).map((t) => ({ name: t.name, paused: t.paused, firing: t.firing, clarityId: t.clarityId ?? null })) } : null
	};
}

export const clarityInstallFor = (siteId: number): ClarityInstall => clarityInstall(clarityInstallInput(siteId));

/** Run a check now (from a button), logged so the owner can see when pages were fetched. */
export async function checkClarityNow(siteId: number) {
	const pages = await runClarityScan(siteId);
	audit('clarity.checked', { siteId, detail: `${pages.filter((p) => p.ok).length}/${pages.length} pages read` });
	return clarityInstallFor(siteId);
}
