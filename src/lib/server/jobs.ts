import { runClarityScan } from './clarityscan';
import { CLARITY_FRESH_MS, CLARITY_REFRESH_MS } from './clarity';
import { db } from './db';
import { config } from './config';
import { pacificToday } from './dates';
import { syncSite } from './sync';
import { autoTrack } from './ranktrack';
import { syncAccountSites } from './accounts';
import { syncBing, syncClarity, syncGa4, syncGtm } from './channels';
import type { LinkKind } from './links';
import { cruxIntegration, syncCrux } from './crux';
import { monitorSite } from './indexmon';
import { autoResubmitSitemaps, autoSubmitBing, autoSubmitFoundSitemaps, runSubmissionWork, submissionWorkDue } from './submission';
import { autoBuildDue, runAutoBuild } from './requestindex';
import { listTests, warmTests } from './seotests';
import { ensureGa4TestData } from './ga4tests';
import { runMonthlyReport, runUrgentAlerts, runWeeklyDigest } from './digest';
import { runAlertRules } from './alerts';
import { deleteExpiredSites } from './duplicates';
import { actionsFor, evaluateAllOutcomes } from './actions';
import { runContractChecks } from './contracts';
import { checkUrls, staleNoindexPages, weeklyOnPagePages } from './onpage';
import { getSite } from './clients';
import { importGoogleUpdates, lastUpdatesCheck } from './gupdates';
import { syncSitemapUrls } from './sitemapcov';
import { logSitemapChanges } from './autolog';
import { autoSubmit, getKey as indexNowKey, hostStatuses, verifyHosts } from './indexnow';
import { linkHealthFor, verifyLinkTargets } from './linkhealth';
import { retryPendingVerifications, verificationRetryDue } from './siteverify';
import { crawlLinks, RECRAWL_MS } from './internallinks';
import { robotsCheckDue, runRobotsCheck } from './robotswatch';
import { aiVisDue, runDue as runAiVis } from './aivis';
import { auditDue, syncAudit } from './openseolink';
import { linksFor as siteLinks } from './links';
import { backupDue, runBackup } from './backup';
import { ahrefsIntegration, drAnyDue, syncDrAll } from './ahrefs';
import { daAnyDue, mozIntegration, syncDaAll } from './moz';

type Job = { key: string; fn: () => Promise<unknown> };
const waiting: Job[] = [];
const active = new Set<string>();

function pump() {
	while (active.size < config.syncConcurrency && waiting.length) {
		const job = waiting.shift()!;
		active.add(job.key);
		job
			.fn()
			.catch(() => {})
			.finally(() => {
				active.delete(job.key);
				pump();
			});
	}
}

/** Run `fn` in the background, at most `syncConcurrency` at once. Duplicate keys are ignored. */
export function enqueue(key: string, fn: () => Promise<unknown>): boolean {
	if (active.has(key) || waiting.some((j) => j.key === key)) return false;
	waiting.push({ key, fn });
	pump();
	return true;
}

/** Whether a job with this key is queued or running. */
export const jobPending = (key: string) => active.has(key) || waiting.some((j) => j.key === key);

/** AI visibility for one site now (the Run now button): everything not asked in the last hour, within today's cap. */
export const enqueueAiVis = (siteId: number) => enqueue(`aivis:${siteId}`, () => runAiVis({ siteId, force: true }));
export const aiVisRunning = (siteId: number) => jobPending(`aivis:${siteId}`) || jobPending('aivis');

export function queueDepth() {
	return { waiting: waiting.length, active: active.size };
}

type SyncedLink = Exclude<LinkKind, 'openseo'>;

/**
 * The linked sources a "sync this site now" refreshes after Search Console: Bing, GA4 and Tag Manager always, Clarity only when its
 * last sync is older than CLARITY_FRESH_MS. A younger one would spend no Clarity calls (syncClarity skips fresh data) but would still
 * re-run the Clarity page scan for nothing.
 */
export function linksToRefresh(siteId: number, now = Date.now()): SyncedLink[] {
	const links = siteLinks(siteId);
	return (['bing', 'ga4', 'gtm', 'clarity'] as const).filter((k) => {
		const l = links[k];
		if (!l) return false;
		return k !== 'clarity' || !l.last_sync_at || now - l.last_sync_at >= CLARITY_FRESH_MS;
	});
}

/**
 * Search Console now, then the site's linked sources (linksToRefresh), each as its own job with its own quota rules. Returns whether
 * the Search Console job was queued and which linked sources will follow. If a Search Console sync is already running, they are
 * queued straight away.
 */
export function enqueueSiteAndLinks(siteId: number): { started: boolean; linked: SyncedLink[] } {
	const linked = linksToRefresh(siteId);
	const thenLinks = () => {
		for (const k of linksToRefresh(siteId)) enqueueLinkSync(siteId, k);
	};
	const started = enqueueSiteSync(siteId, 'auto', thenLinks);
	if (!started) thenLinks();
	return { started, linked };
}

export function enqueueSiteSync(siteId: number, mode: 'incremental' | 'auto' = 'auto', then?: () => void): boolean {
	const queued = enqueue(`site:${siteId}`, async () => {
		// `then` runs once this pass has finished, whether it succeeded or not (a linked source does not depend on Search Console).
		const r = await syncSite(siteId, { mode }).finally(() => then?.());
		// Keep walking back through history without waiting for the next scheduler tick.
		// Deferred: while this job runs its own key is still active, so re-queueing now would be dropped as a duplicate.
		if (mode === 'auto' && !r.backfillDone) setTimeout(() => enqueueSiteSync(siteId, 'auto'), 0);
		// Tests are only worth computing once the history they compare against is complete.
		else {
			warmTests(siteId);
			try {
				const s = getSite(siteId);
				if (s) autoTrack(s);
			} catch {
				/* tried again after the next sync */
			}
			try {
				const s = getSite(siteId);
				if (s) actionsFor(s);
			} catch {
				/* computed on first view instead */
			}
		}
		return r;
	});
	if (queued) db().prepare("UPDATE sites SET sync_status = 'queued' WHERE id = ? AND sync_status != 'running'").run(siteId);
	return queued;
}

/** Load the daily GA4 landing-page data a site's SEO tests need, then recompute the tests. */
export function enqueueGa4Pages(siteId: number): boolean {
	return enqueue(`ga4pages:${siteId}`, async () => {
		await ensureGa4TestData(siteId, listTests(siteId));
		warmTests(siteId);
	});
}

export function enqueueLinkSync(siteId: number, kind: Exclude<LinkKind, 'openseo'>): boolean {
	// After GA4 itself has synced, refresh the per-page data the tests use (a no-op for a site with no tests).
	const syncGa4AndPages = async (id: number) => {
		const r = await syncGa4(id);
		await ensureGa4TestData(id, listTests(id));
		warmTests(id);
		return r;
	};
	// After a Tag Manager or Clarity sync, look at the pages again: a tag may have been added, or a token just connected.
	const thenScan = (f: (id: number) => Promise<unknown>) => async (id: number) => {
		const r = await f(id);
		if (!process.env.VITEST) await runClarityScan(id).catch(() => {});
		return r;
	};
	const run = kind === 'bing' ? syncBing : kind === 'ga4' ? syncGa4AndPages : kind === 'gtm' ? thenScan(syncGtm) : thenScan(syncClarity);
	const queued = enqueue(`${kind}:${siteId}`, () => (run as (id: number) => Promise<unknown>)(siteId));
	if (queued) db().prepare("UPDATE site_links SET sync_status = 'queued' WHERE site_id = ? AND kind = ? AND sync_status != 'running'").run(siteId, kind);
	return queued;
}

/** Is Clarity's script on the site's pages? Fetches three pages; run daily, and after Clarity or Tag Manager changes. */
export function enqueueClarityScan(siteId: number): boolean {
	return enqueue(`clarityscan:${siteId}`, () => runClarityScan(siteId));
}

/** Core Web Vitals snapshot for one site (CrUX data changes daily, so at most once a day). */
export function enqueueCruxSync(siteId: number): boolean {
	return enqueue(`crux:${siteId}`, () => syncCrux(siteId));
}

/** Ahrefs Domain Rating for every site in one free request: weekly, or at once with force (the Refresh button, or just after connecting). */
export function enqueueDrAll(force = false): boolean {
	if (!ahrefsIntegration() || !(force || drAnyDue())) return false;
	return enqueue('ahrefs', () => syncDrAll());
}

/** Moz Domain Authority for the sites that are due, within the month's row budget; or, with force, for all of them (the Refresh button). */
export function enqueueDaAll(force = false): boolean {
	if (!mozIntegration() || !(force || daAnyDue())) return false;
	return enqueue('moz', () => syncDaAll({ force }));
}

/** Indexing monitor for one site: inspects its top URLs and records changes. Opt-in per site, since it spends URL Inspection quota. */
export function enqueueIndexMonitor(siteId: number): boolean {
	return enqueue(`index:${siteId}`, () => monitorSite(siteId));
}

/** Send what the submission queue may release now and run the re-checks that are due (day 1, 3 and 5 after a URL was accepted). */
export function enqueueSubmissionWork(siteId: number): boolean {
	return enqueue(`submitwork:${siteId}`, async () => {
		const site = getSite(siteId);
		if (site) await runSubmissionWork(site);
	});
}

/** Read a site's submitted sitemaps (a few HTTP requests): daily, or after 6 h if the last attempt had a problem. */
/**
 * Everything that follows a sitemap read, the same whether the daily job, the Indexing tab's button or the MCP tool did the
 * reading. Each step is a no-op unless the site switched it on, and a failing step never stops the others.
 */
export async function afterSitemapRead(siteId: number, r: Awaited<ReturnType<typeof syncSitemapUrls>>) {
	// Pages appearing in or leaving the sitemaps go into the change log.
	logSitemapChanges(siteId, r.changes);
	const site = getSite(siteId);
	if (!site) return { indexNow: null, resubmitted: null, bing: null, foundSubmitted: [] as string[] };
	// New and changed URLs to IndexNow; the sitemaps to Search Console again; the pages to Bing's own submission (skipped when
	// IndexNow already reaches Bing); and a sitemap found on the site while Search Console lists none, with the resubmit opt-in.
	const indexNow = await autoSubmit(site, r.changes).catch(() => null);
	const resubmitted = await autoResubmitSitemaps(site, r.changes).catch(() => null);
	const bing = await autoSubmitBing(site, r.changes).catch(() => null);
	const foundSubmitted = await autoSubmitFoundSitemaps(site, r.found).catch(() => [] as string[]);
	return { indexNow, resubmitted, bing, foundSubmitted };
}

export function enqueueSitemapSync(siteId: number): boolean {
	return enqueue(`sitemap:${siteId}`, async () => {
		const r = await syncSitemapUrls(siteId);
		await afterSitemapRead(siteId, r);
		return r;
	});
}

/** Crawl the site's pages for the internal-link suggestions (up to LINK_CRAWL_PAGES, four at a time): weekly, or when asked. */
export function enqueueLinkCrawl(siteId: number): boolean {
	const queued = enqueue(`links:${siteId}`, () => crawlLinks(siteId));
	// Shown as running from the moment it is queued, so the Internal links tab polls until it has finished.
	if (queued) db().prepare("INSERT INTO link_crawls (site_id, status, started_at) VALUES (?, 'running', ?) ON CONFLICT(site_id) DO UPDATE SET status = 'running', started_at = excluded.started_at").run(siteId, Date.now());
	return queued;
}

const SIX_HOURS = 6 * 3600_000;
const REFRESH_MS: Record<string, number> = { bing: 12 * 3600_000, ga4: SIX_HOURS, gtm: 12 * 3600_000, clarity: CLARITY_REFRESH_MS };

/** Whether the indexing monitor should run for a site now: switched on, not yet done today, and not in a back-off after a failure. */
export const monitorDue = (row: { m: number; c: string | null; n: number | null }, today: string, now = Date.now()) => !!row.m && row.c !== today && (!row.n || row.n <= now);

/** True (and the time noted) when `key` was last noted more than `ms` ago or never: a once-in-a-while gate kept in the kv table. */
export function kvOlderThan(key: string, ms: number, now = Date.now()): boolean {
	const d = db();
	const last = Number((d.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? 0);
	if (now - last <= ms) return false;
	d.prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)').run(key, String(now));
	return true;
}

export function schedulerTick() {
	const d = db();
	// The weekly digest (made once per week, catching up if the server was off on the day) and urgent alerts (every few hours).
	if (!process.env.VITEST) {
		enqueue('digest', async () => {
			await runWeeklyDigest();
			await runMonthlyReport();
			const last = Number((d.prepare("SELECT value FROM kv WHERE key = 'urgent_checked'").get() as { value: string } | undefined)?.value ?? 0);
			if (Date.now() - last > 3 * 3600_000) {
				await runUrgentAlerts();
				d.prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('urgent_checked', ?)").run(String(Date.now()));
			}
		});
	}
	// Alert rules (src/lib/server/alerts.ts): checked hourly against stored data; new data arrives with each sync, every few hours.
	if (!process.env.VITEST) {
		const last = Number((d.prepare("SELECT value FROM kv WHERE key = 'alerts_checked'").get() as { value: string } | undefined)?.value ?? 0);
		if (Date.now() - last > 3600_000) {
			d.prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('alerts_checked', ?)").run(String(Date.now()));
			enqueue('alerts', async () => void (await runAlertRules()));
		}
	}
	// Removed sites past their 14 days of grace are deleted for good.
	deleteExpiredSites();
	// The daily database copy (SQLite's own backup call, checked and pruned); a failure raises an audit entry and one webhook notice a day.
	if (!process.env.VITEST && backupDue()) enqueue('backup', async () => void (await runBackup()));
	// AI visibility: prompts due for another answer, one at a time, within the daily cap (they cost money on the owner's API accounts).
	if (!process.env.VITEST && aiVisDue()) enqueue('aivis', () => runAiVis());
	// Findings marked done are measured again once 28 more days of data are in (src/lib/server/outcomes.ts): cheap, stored data only.
	if (!process.env.VITEST && kvOlderThan('outcomes_checked', SIX_HOURS)) enqueue('outcomes', async () => void evaluateAllOutcomes());
	// The in-app agent (src/lib/server/agent.ts): off until switched on; each site once a day from AGENT_HOUR_UTC, within the daily budget.
	// Imported when needed: it pulls in the chat and the tool layer, which import this module.
	if (!process.env.VITEST) enqueue('agent', async () => { const a = await import('./agent'); if (a.dueSites().length) await a.runDueAgents(); });
	// Live API checks (src/lib/server/contracts.ts): one small read per API a day, to notice a renamed or missing field early.
	if (!process.env.VITEST && !config.demo && kvOlderThan('contracts_checked', 20 * 3600_000)) enqueue('contracts', async () => void (await runContractChecks()));
	// Site-ownership tokens handed out on the Accounts page (or over MCP): Google is asked again hourly for 48 h, so a token placed
	// later verifies and adds the site without anyone coming back to press Verify.
	if (!process.env.VITEST && verificationRetryDue()) enqueue('verify-retry', () => retryPendingVerifications());
	// Google's list of ranking updates changes a few times a year: a daily look is plenty, and a failure just waits for tomorrow.
	if (!process.env.VITEST && Date.now() - (lastUpdatesCheck() ?? 0) > 20 * 3600_000) void importGoogleUpdates();
	const sites = d
		.prepare(
			`SELECT s.id, s.backfill_done, s.last_sync_at FROM sites s JOIN accounts a ON a.id = s.account_id
			 WHERE s.hidden = 0 AND s.deleted_at IS NULL AND a.status = 'active' AND s.permission NOT IN ('siteUnverifiedUser','none')`
		)
		.all() as { id: number; backfill_done: number; last_sync_at: number | null }[];
	for (const s of sites) {
		if (!s.backfill_done) enqueueSiteSync(s.id, 'auto');
		else if (!s.last_sync_at || Date.now() - s.last_sync_at > SIX_HOURS) enqueueSiteSync(s.id, 'incremental');
	}
	if (cruxIntegration()) {
		const today = pacificToday();
		for (const s of sites) if ((d.prepare('SELECT crux_pulled_on p FROM sites WHERE id = ?').get(s.id) as { p: string | null }).p !== today) enqueueCruxSync(s.id);
	}
	enqueueDrAll();
	enqueueDaAll();
	const today = pacificToday();
	for (const s of sites) {
		const sm = d.prepare('SELECT fetched_at f, error e FROM sitemap_sync WHERE site_id = ?').get(s.id) as { f: number; e: string | null } | undefined;
		if (!sm || Date.now() - sm.f > (sm.e ? SIX_HOURS : 24 * 3600_000)) enqueueSitemapSync(s.id);
		const row = d.prepare('SELECT index_monitor m, index_checked_on c, index_next_at n FROM sites WHERE id = ?').get(s.id) as { m: number; c: string | null; n: number | null };
		// `n` is a back-off set after a refusal or a total failure, so a broken connection is not hammered every tick.
		if (monitorDue(row, today)) enqueueIndexMonitor(s.id);
		if (submissionWorkDue(s.id)) enqueueSubmissionWork(s.id);
		// The Request tab's list, built each morning for sites that asked for it (inspection quota is spent, so it is opt-in). It only prepares the list; pressing Request indexing stays a click.
		if (!process.env.VITEST && autoBuildDue(s.id, today)) enqueue(`reqauto:${s.id}`, async () => { const site = getSite(s.id); if (site) await runAutoBuild(site); });
		// The Clarity check fetches the site's own pages, so it stays out of the test run.
		if (!process.env.VITEST) {
			const cs = d.prepare('SELECT checked_at FROM clarity_scans WHERE site_id = ?').get(s.id) as { checked_at: number } | undefined;
			if (!cs || Date.now() - cs.checked_at > 24 * 3600_000) enqueueClarityScan(s.id);
			// OpenSEO's latest site audit, read once a day for a linked site (free: it reads OpenSEO's stored results, it runs no audit).
			if (siteLinks(s.id).openseo && auditDue(s.id)) enqueue(`oseo-audit:${s.id}`, () => syncAudit(s.id));
			// Pages whose last on-page check said noindex, checked again once a day after three days: a lifted block clears by itself.
			const stale = staleNoindexPages(s.id);
			if (stale.length && kvOlderThan(`noindex_recheck:${s.id}`, 20 * 3600_000)) enqueue(`noindex-recheck:${s.id}`, () => checkUrls(s.id, stale));
			// robots.txt once a day per host: a rule that blocks pages with clicks is then caught the next day.
			if (robotsCheckDue(s.id)) enqueue(`robots:${s.id}`, () => runRobotsCheck(s.id));
			// The internal-link crawl fetches up to LINK_CRAWL_PAGES of the site's pages: once a week (a site with no data yet is retried).
			const lc = d.prepare('SELECT finished_at f, pages n FROM link_crawls WHERE site_id = ?').get(s.id) as { f: number | null; n: number } | undefined;
			if (!lc || !lc.n || Date.now() - (lc.f ?? 0) > RECRAWL_MS) enqueueLinkCrawl(s.id);
			// Link targets the crawl did not fetch, up to VERIFY_MAX a day, so broken links show up without pressing "Check".
			else if (kvOlderThan(`links_verify:${s.id}`, 20 * 3600_000))
				enqueue(`links-verify:${s.id}`, async () => {
					const site = getSite(s.id);
					if (site && linkHealthFor(site).unchecked.length) await verifyLinkTargets(s.id);
				});
			// The top 15 pages' on-page check, each page at most once a week (one checked by hand in the meantime is skipped).
			if (kvOlderThan(`onpage_weekly:${s.id}`, 20 * 3600_000)) {
				const urls = weeklyOnPagePages(s.id);
				if (urls.length) enqueue(`onpage-weekly:${s.id}`, () => checkUrls(s.id, urls));
			}
			// IndexNow key files not found yet are looked for again once a day: a key uploaded later starts working by itself, and the
			// first verified host switches automatic submission on (unless someone chose on or off).
			if (indexNowKey(s.id) && kvOlderThan(`indexnow_verify:${s.id}`, 20 * 3600_000))
				enqueue(`indexnow-verify:${s.id}`, async () => {
					const site = getSite(s.id);
					if (site) await verifyHosts(site, hostStatuses(site).filter((x) => !x.ok).map((x) => x.host));
				});
		}
	}
	const links = d
		.prepare("SELECT l.site_id, l.kind, l.last_sync_at FROM site_links l JOIN sites s ON s.id = l.site_id WHERE s.hidden = 0 AND l.kind IN ('bing','ga4','gtm','clarity')")
		.all() as { site_id: number; kind: 'bing' | 'ga4' | 'gtm' | 'clarity'; last_sync_at: number | null }[];
	for (const l of links) if (!l.last_sync_at || Date.now() - l.last_sync_at > REFRESH_MS[l.kind]) enqueueLinkSync(l.site_id, l.kind);
}

/**
 * After a Google account is connected again: re-read its property list, then sync every one of its sites, and also every GA4
 * property and Tag Manager container it is used for. Those links keep their last "token expired" error until they run again,
 * and without this they would wait for their next scheduled turn (hours) while showing the old error.
 */
export async function resumeAccount(accountId: number) {
	await syncAccountSites(accountId);
	const sites = db().prepare("SELECT id FROM sites WHERE account_id = ? AND hidden = 0 AND permission NOT IN ('siteUnverifiedUser','none')").all(accountId) as { id: number }[];
	for (const s of sites) enqueueSiteSync(s.id, 'auto');
	// A GA4 link can use a different Google account than the site's own (automatic matching looks in every account), so links are
	// found by the account they read through, not by the site.
	const links = db().prepare("SELECT l.site_id, l.kind FROM site_links l JOIN sites s ON s.id = l.site_id WHERE l.account_id = ? AND l.kind IN ('ga4','gtm') AND s.hidden = 0").all(accountId) as { site_id: number; kind: 'ga4' | 'gtm' }[];
	for (const l of links) enqueueLinkSync(l.site_id, l.kind);
	return { sites: sites.length, links: links.length };
}

export async function refreshAllAccountSites() {
	const accs = db().prepare("SELECT id FROM accounts WHERE status = 'active'").all() as { id: number }[];
	for (const a of accs) await syncAccountSites(a.id).catch(() => {});
	// Properties added since yesterday get their GA4, Tag Manager, Bing and OpenSEO links without anyone pressing a button.
	// (Imported here, not at the top: connect.ts imports this module.)
	const { autoLinkNewSites } = await import('./connect');
	await autoLinkNewSites().catch(() => {});
}

declare global {
	// eslint-disable-next-line no-var
	var __openSiteConsoleScheduler: NodeJS.Timeout | undefined;
}

export function startScheduler() {
	if (!config.schedulerEnabled || globalThis.__openSiteConsoleScheduler) return;
	// Anything left "running"/"queued" belongs to a process that no longer exists.
	db().prepare("UPDATE sites SET sync_status = 'idle' WHERE sync_status IN ('running','queued')").run();
	db().prepare("UPDATE site_links SET sync_status = 'idle' WHERE sync_status IN ('running','queued')").run();
	db().prepare("UPDATE link_crawls SET status = 'idle' WHERE status = 'running'").run();
	setTimeout(schedulerTick, 3000);
	globalThis.__openSiteConsoleScheduler = setInterval(() => {
		schedulerTick();
		// Once an hour (the tick runs every 15 minutes, so the last run is remembered): a property added in Search Console shows up,
		// and gets its Bing, GA4, Tag Manager and OpenSEO links, within the hour instead of the next night. It is one property-list
		// call per Google account; the link matching only calls the other APIs while a site still has a source to link.
		if (kvOlderThan('properties_refreshed', 55 * 60_000)) void refreshAllAccountSites();
	}, 15 * 60_000);
	globalThis.__openSiteConsoleScheduler.unref?.();
}
