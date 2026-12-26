import { fmtCount } from '../format';
import { backInIndex, droppedAsTold } from './inspect';
import { db } from './db';
import { linksFor } from './links';
import type { SiteRow } from './clients';
import { displayName } from './clients';
import { addDays } from './dates';
import { brandTerms, dailySeries, fittedCurve, pageTotals, periodFor, queryPageRows, summary, strikingQueries } from './queries';
import { homeUrl, storedClarityScan } from './clarityscan';
import { removedOnPurpose } from '../clarityinstall';
import { countChangeReal } from '../alerts';
import { computeCannibalization, computeCtrGaps, computeDecay, computeStriking, detectAnomalies, isBranded, normalizeUrl, pctChange } from '../analytics';
import { keyHash, rankActions, statusOf, SNOOZE_DAYS, DONE_DAYS, type ActionItem, type ActionStatus } from '../actions';
import { comparability, urlClassesReport } from './insights';
import { trackingHealth } from './tracking';
import { recentEvents } from './indexmon';
import { storedChecks } from './onpage';
import { testFromDone } from './donetests';
import { sitemapCoverage } from './sitemapcov';
import { requestQueue } from './requestindex';
import { submissionStatus } from './submission';
import { lastmodReport } from './lastmod';
import { listTests, evaluateTestCached, mainResult } from './seotests';
import { updatesBetween } from './gupdates';
import { cruxLatest } from './crux';
import { rate, VITALS, fmtVital } from '../vitals';
import { allSites } from './queries';
import { hiddenReport } from './hidden';
import { groupByTarget, linkReport } from './internallinks';
import { CHANGE_REVIEW_DAYS, ERROR_STREAK, robotsBlockedPages, robotsChanges, robotsHosts } from './robotswatch';
import { auditFindings, storedAudit } from './openseolink';
import { linkHealthFor } from './linkhealth';
import { bingLinksFor } from './binglinks';
import { publishingFor } from './publishing';
import { evaluateOutcomes, forgetPending, learnedWeights, recordDone, trackResolved, typeOfKey } from './outcomes';

type Site = SiteRow;
const r0 = (n: number) => Math.round(n);
/** Whole number with thousands separators, for the sentences shown to people (chips already do this; the text must match). */
const n0 = (n: number) => Math.round(n).toLocaleString('en-US');
/** "1 click", "2 clicks": a count with its noun, singular for exactly one. */
const nClicks = (n: number, noun = 'clicks') => `${n0(n)} ${Math.round(n) === 1 ? noun.replace(/s$/, '') : noun}`;
const pathOf = (u: string) => {
	try {
		const x = new URL(u);
		return (x.pathname || '/') + (x.search || '');
	} catch {
		return u;
	}
};
const pct = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(0)}%`;
/**
 * Part of every cache key: a new server start (each deploy) recomputes the findings, so a fixed rule never keeps serving what the old code
 * found until the next sync or the next day.
 */
const VERSION = `b2:${Date.now()}`;
/** A traffic finding is "blocking" only above this many clicks at stake, whatever share of a small site's clicks it is. */
export const MIN_BLOCKING_CLICKS = 5;

/** A URL Inspection or on-page check older than this no longer raises a "blocked" alarm on its own. */
export const BLOCK_EVIDENCE_MAX_AGE_MS = 14 * 86_400_000;

/** No successful Search Console download for this long means something is failing: the app tries every 6 hours. */
export const STALE_AFTER_MS = 48 * 3600_000;

/**
 * Whether the data behind a site has stopped arriving: Google access revoked (the scheduler then skips the account, so nothing
 * runs and nothing says so), or syncs that have not succeeded for STALE_AFTER_MS. Null when all is well, and for sites that are
 * hidden, removed or unverified, which are not expected to sync. last_sync_at only moves on a success, so repeated failures
 * leave it standing still.
 */
export function connectionProblem(site: Site, now = Date.now()): { kind: 'revoked' | 'stale'; days: number | null } | null {
	if (site.hidden || ['siteUnverifiedUser', 'none'].includes(site.permission)) return null;
	const acc = db().prepare('SELECT status, is_demo FROM accounts WHERE id = ?').get(site.account_id) as { status: string; is_demo: number } | undefined;
	if (!acc || acc.is_demo) return null;
	const days = site.last_sync_at ? Math.floor((now - site.last_sync_at) / 86_400_000) : null;
	if (acc.status === 'revoked') return { kind: 'revoked', days };
	if (site.last_sync_at && now - site.last_sync_at > STALE_AFTER_MS) return { kind: 'stale', days };
	return null;
}

/** Every finding for one site, unranked state-free. Cheap enough to run on demand; see actionsFor for the cached, ranked form. */
export function buildActions(site: Site, days = 28): ActionItem[] {
	const out: ActionItem[] = [];
	const id = site.id;
	const base = `/sites/${id}`;
	const add = (a: Omit<ActionItem, 'siteId'>) => void out.push({ ...a, siteId: id });
	const p = periodFor(site, days);
	const cmp = comparability(site, p);
	const total = summary(id, p.start, p.end).clicks;
	const prevTotal = cmp.comparable ? summary(id, p.prevStart, p.prevEnd).clicks : 0;
	const nowPages = new Map(pageTotals(id, p.start, p.end).map((r) => [r.page, r]));
	const prevPages = new Map(cmp.comparable ? pageTotals(id, p.prevStart, p.prevEnd).map((r) => [r.page, r]) : []);
	const clicksOf = (u: string) => Math.max(nowPages.get(u)?.clicks ?? 0, prevPages.get(u)?.clicks ?? 0);
	const share = (c: number) => (total > 0 ? c / total : 0);
	// Listed before everything else only when it is a real share of the site's clicks AND more than a click or two: on a small site one click
	// is already 2%, and a single job ad that earned 1 click is not what should top the list.
	const blocks = (c: number) => c >= MIN_BLOCKING_CLICKS && share(c) >= 0.02;
	const upd = updatesBetween(addDays(p.start, -7), p.end).filter((u) => u.kind === 'core' || u.kind === 'spam');

	// ── 0. the data itself: if it has stopped arriving, everything below is old ──────────────────────────────
	try {
		const cp = connectionProblem(site);
		if (cp) {
			const last = site.last_sync_at ? new Date(site.last_sync_at).toISOString().slice(0, 10) : null;
			if (cp.kind === 'revoked') {
				add({ key: 'connection:revoked', type: 'connection', title: 'Google access was withdrawn, so this site is no longer updating', why: `Google refused the stored permission (the password was changed, access was removed in the Google account, or the permission expired).${last ? ` Nothing has been downloaded since ${last}.` : ''} Every number here is getting older, and the checks built from them with it.`, how: 'Open Accounts and reconnect the Google account. The missing days are downloaded again afterwards.', impact: null, confidence: 'high', effort: 'low', blocking: true, href: '/accounts', evidence: [] });
			} else {
				add({ key: 'connection:stale', type: 'connection', title: `Search Console data has not updated for ${cp.days} days`, why: `The last successful download was ${last}. The app tries every 6 hours, so something keeps failing: Google refusing the request, the property losing access, or this server not reaching Google. Every number here is getting older, and the checks built from them with it.`, how: 'Open the site page: the sync message there says what failed. Press Sync, and if it fails again reconnect the account on the Accounts page or check the property in Search Console.', impact: null, confidence: 'high', effort: 'low', blocking: true, href: base, evidence: [] });
			}
		}
	} catch {
		/* a missing source must not stop the queue */
	}

	// ── 1. measurement ────────────────────────────────────────────────────────
	try {
		const h = trackingHealth(site, days);
		const how: Record<string, string> = {
			'gtm-unpublished': 'Open the container in Tag Manager, review the workspace and publish a version. Until then none of its tags run.',
			'gtm-tag-id-malformed': 'In Tag Manager open the Google tag, put only the measurement ID (G-…) in the Tag ID field, then Save, Submit and Publish. The Tag Manager tab shows which tag and what it holds now.',
			'ga4-id-mismatch': 'Make the GA4 tag use the measurement ID of the property you report on, or link the right property on the Connect page.',
			'ga4-no-organic': 'Check the GA4 tag fires on the site (Tag Assistant, GA4 Realtime), that the data stream URL is right and that consent settings are not blocking it.',
			'ga4-gap': 'Check the GA4 tag fires on every template, and consent or ad-blocker losses; compare with Search Console over a longer window.',
			'gtm-no-ga4-tag': 'If GA4 should load through Tag Manager, add the Google tag; if it loads another way, ignore this.',
			'gtm-ua': 'Delete the Universal Analytics tags; they do nothing.',
			'gtm-paused': 'Un-pause the tags that should run, or delete the ones that should not.',
			'clarity-script-missing': 'Add Clarity’s tracking code to every page: in the site’s <head>, or with one click through Tag Manager on the Clarity tab.',
			'clarity-gtm-not-firing': 'In Tag Manager, give the Clarity tag the All Pages trigger (or un-pause it) and publish, or install it again from the Clarity tab.',
			'clarity-two-projects': 'Remove all but one Clarity snippet, in the site code and in Tag Manager.'
		};
		for (const f of h.findings.filter((x) => x.severity !== 'info')) {
			add({ key: `tracking:${f.id}`, type: 'tracking', title: f.title, why: f.detail, how: how[f.id] ?? 'Open the Tag Manager tab for details.', impact: null, confidence: 'high', effort: f.severity === 'critical' ? 'medium' : 'low', blocking: f.severity === 'critical', href: f.id.startsWith('clarity-') ? `${base}/clarity` : `${base}/tags`, evidence: [] });
		}
	} catch {
		/* a missing source must not stop the queue */
	}

	// ── 2. pages blocked from indexing ────────────────────────────────────────
	// Only recent evidence raises a blocking alarm: a page fixed since its last check must not stay "blocked" for ever (a check from
	// a maintenance window, or from before a noindex was lifted). Older blocks are re-checked by the scheduler (staleNoindexPages).
	const blocked = new Set<string>();
	const freshSince = Date.now() - BLOCK_EVIDENCE_MAX_AGE_MS;
	for (const r of db().prepare('SELECT url, result FROM url_inspections WHERE site_id = ? AND fetched_at >= ?').all(id, freshSince) as { url: string; result: string }[]) {
		const s = (JSON.parse(r.result) as { indexStatusResult?: { robotsTxtState?: string; indexingState?: string } }).indexStatusResult;
		if (s?.robotsTxtState === 'DISALLOWED' || /^BLOCKED/.test(s?.indexingState ?? '')) blocked.add(r.url);
	}
	for (const c of storedChecks(id)) if (c.checkedAt >= freshSince && (c.issues ?? []).some((i) => i.id === 'noindex')) blocked.add(c.url);

	// ── 2b. robots.txt, read daily: today's rules, not the last inspection ───
	// Pages the live file blocks get their own item (it names the rule), and are left out of the item above so nothing counts twice.
	const robotsBlocked = new Set<string>();
	try {
		const candidates = [...new Set([...nowPages.keys(), ...prevPages.keys()])].map((page) => ({ page, clicks: clicksOf(page) }));
		const rb = robotsBlockedPages(id, candidates);
		if (rb.length) {
			const impact = rb.reduce((a, x) => a + x.clicks, 0);
			const rules = [...new Set(rb.map((x) => x.rule))];
			add({ key: `robots:${keyHash(rb.map((x) => x.url))}`, type: 'robots', title: `robots.txt blocks Googlebot from ${rb.length} page${rb.length === 1 ? '' : 's'} that earn${rb.length === 1 ? 's' : ''} clicks`, why: `The robots.txt read today disallows ${rb.length === 1 ? 'it' : 'them'} (${rules.slice(0, 3).join('; ')}${rules.length > 3 ? '; …' : ''}), yet ${rb.length === 1 ? 'it' : 'they'} earned up to ${fmtCount(impact, 'click')} in a recent ${days}-day period. Google stops crawling blocked pages, and they fade from search.`, how: 'If these pages should rank, remove or narrow the rule (an Allow line for the section works too) and check the result in Search Console\'s robots.txt report. If the block is intended, take them out of your sitemap and internal links.', impact, confidence: 'high', effort: 'low', blocking: true, href: `${base}/sitemaps#robots`, evidence: rb.slice(0, 5).map((x) => `${pathOf(x.url)} (${fmtCount(x.clicks, 'click')}) · ${x.rule}`) });
			for (const x of rb) robotsBlocked.add(x.url);
		}
		for (const h of robotsHosts(id).filter((x) => x.state === 'error' && x.failStreak >= ERROR_STREAK)) {
			add({ key: `robots-error:${h.origin}`, type: 'robots', title: `robots.txt on ${h.origin.replace(/^https?:\/\//, '')} has failed ${h.failStreak} daily reads in a row`, why: `It answered ${h.status ? `HTTP ${h.status}` : 'nothing'} (${h.error ?? 'error'}). Google's documentation says a server error on robots.txt can make it stop crawling the whole host until the file answers again (verify the details there).`, how: 'Make /robots.txt answer 200 with the file, or 404 if you want no rules at all; never a 5xx or 429. Check the server, CDN and firewall rules for that path.', impact: null, confidence: 'medium', effort: 'low', blocking: true, href: `${base}/sitemaps#robots`, evidence: [] });
		}
		const since = Date.now() - CHANGE_REVIEW_DAYS * 86_400_000;
		// The same edit on the same day on several hosts (example.com and www.example.com usually serve one file) is one item naming them all.
		const sameEdit = new Map<string, { c: ReturnType<typeof robotsChanges>[number]; hosts: string[] }>();
		for (const c of robotsChanges(id, 10).filter((x) => x.at >= since).sort((a, b) => a.id - b.id)) {
			const k = JSON.stringify([new Date(c.at).toISOString().slice(0, 10), c.beforeState, c.afterState, c.added, c.removed]);
			const host = c.origin.replace(/^https?:\/\//, '');
			const have = sameEdit.get(k);
			if (have) have.hosts.push(host);
			else sameEdit.set(k, { c, hosts: [host] });
		}
		for (const { c, hosts } of sameEdit.values()) {
			add({ key: `robots-changed:${c.id}`, type: 'robots', title: `robots.txt changed on ${new Date(c.at).toISOString().slice(0, 10)} (${hosts.join(', ')})`, why: c.afterState === 'missing' ? 'The file now answers “not found”, so every rule it had is gone and Googlebot may crawl everything.' : c.beforeState === 'missing' ? 'A robots.txt appeared where there was none.' : `${c.added.length} rule line${c.added.length === 1 ? '' : 's'} added and ${c.removed.length} removed. Nothing that earns clicks is blocked by it now (that would be a separate, blocking item), but check it was intended.`, how: 'Read the change on the Sitemaps tab. If it was not intended, restore the previous file (kept there) and find out what rewrote it (a deploy, a CMS plugin, a staging config).', impact: null, confidence: 'high', effort: 'low', blocking: false, href: `${base}/sitemaps#robots`, evidence: [...c.removed.map((l) => `− ${l}`), ...c.added.map((l) => `+ ${l}`)].slice(0, 6) });
		}
	} catch {
		/* a missing source must not stop the queue */
	}
	for (const u of robotsBlocked) blocked.delete(u);
	const blockedWithClicks = [...blocked].filter((u) => clicksOf(u) > 0).sort((a, b) => clicksOf(b) - clicksOf(a));
	for (const u of robotsBlocked) blocked.add(u); // still excluded from "dropped" and "not indexed" below
	if (blockedWithClicks.length) {
		const impact = blockedWithClicks.reduce((a, u) => a + clicksOf(u), 0);
		add({ key: `blocked:${keyHash(blockedWithClicks)}`, type: 'blocked', title: `${blockedWithClicks.length} page${blockedWithClicks.length === 1 ? '' : 's'} that earn clicks are blocked from indexing`, why: `robots.txt, a noindex tag or an HTTP header tells Google not to index them, yet they earned up to ${fmtCount(impact, 'click')} in a recent ${days}-day period (the higher of the last two). Those clicks will go.`, how: 'If these pages should rank, remove the robots.txt rule or the noindex tag and request indexing. If the block is intentional, take them out of your sitemap and internal links.', impact, confidence: 'high', effort: 'low', blocking: true, href: `${base}/indexing`, evidence: blockedWithClicks.slice(0, 5).map((u) => `${pathOf(u)} (${nClicks(clicksOf(u))})`) });
	}

	// ── 3. pages Google dropped from its index ────────────────────────────────
	const cutoff = Date.now() - 14 * 86_400_000;
	const droppedAll = [...new Set(recentEvents(id, 300).filter((e) => e.kind === 'deindexed' && e.at >= cutoff).map((e) => e.url))];
	const cameBack = backInIndex(id, droppedAll);
	// A page that now redirects, returns a 404 or carries noindex left because it asked to (a redirect's target is indexed in its place; the
	// "returns a 404" and "blocked" items name the others if they still earn clicks), so it is not listed here as a loss with no known cause.
	const asTold = droppedAsTold(id, droppedAll);
	const dropped = droppedAll.filter((u) => clicksOf(u) > 0 && !blocked.has(u) && !cameBack.has(u) && !asTold.has(u)).sort((a, b) => clicksOf(b) - clicksOf(a));
	if (dropped.length) {
		const impact = dropped.reduce((a, u) => a + clicksOf(u), 0);
		add({ key: `deindexed:${keyHash(dropped)}`, type: 'deindexed', title: `Google dropped ${dropped.length} page${dropped.length === 1 ? '' : 's'} from its index`, why: `The indexing monitor saw ${dropped.length === 1 ? 'it' : 'them'} go from indexed to not indexed in the last two weeks; ${dropped.length === 1 ? 'it' : 'they'} earned ${fmtCount(impact, 'click')}.`, how: 'Inspect each URL and read Google\'s reason (crawled but not indexed, duplicate, soft 404, blocked). Fix the cause (content, canonical, server errors), then request indexing.', impact, confidence: 'high', effort: 'medium', blocking: blocks(impact), href: `${base}/indexing`, evidence: dropped.slice(0, 5).map((u) => `${pathOf(u)} (${nClicks(clicksOf(u))})`) });
	}

	// ── 4. the site as a whole ────────────────────────────────────────────────
	if (cmp.comparable && prevTotal >= 100) {
		const change = pctChange(total, prevTotal) ?? 0;
		// The same noise test as the Diagnose tab this links to and the clicks alert: a fall within day-to-day variation is not a to-do.
		if (change <= -0.15 && countChangeReal(total, prevTotal)) {
			const why = upd.length ? `Clicks fell ${pct(change)} (${n0(prevTotal)} → ${n0(total)}), and Google's ${upd.map((u) => u.name).join(' and ')} overlapped this period.` : `Clicks fell ${pct(change)} (${n0(prevTotal)} → ${n0(total)}) against the previous ${days} days.`;
			const how = upd.length
				? `This lines up with a Google update. Do not make sweeping changes while it rolls out; let it finish and give it about two weeks, then compare. Meanwhile make sure tracking, indexing and the blocking items above are clean. Look at which sections lost most on the Groups tab.`
				: 'The Diagnose tab runs these checks in order. Rule out the mechanical causes first: tracking (above), indexing events, a recent site change (the change log), seasonality (same weeks last year on the Trends tab). Then see which sections lost most on the Groups tab.';
			add({ key: 'sitewide', type: 'sitewide', title: `Site-wide traffic is down ${Math.abs(Math.round(change * 100))}%`, why, how, impact: prevTotal - total, confidence: 'medium', effort: 'high', blocking: change <= -0.25, href: `${base}/diagnose`, evidence: upd.map((u) => `${u.name} (${u.begin}${u.end ? ' to ' + u.end : ', rolling out'})`) });
		}
	}
	try {
		const series = dailySeries(id, addDays(p.end, -(days + 90)), p.end).map((d) => ({ date: d.date, value: d.clicks }));
		for (const a of detectAnomalies(series).filter((x) => x.direction === 'drop' && x.date > addDays(p.end, -8))) {
			add({ key: `anomaly:${a.date}`, type: 'anomaly', title: `Clicks dropped ${Math.abs(Math.round(a.deltaPct * 100))}% on ${a.date}`, why: `${fmtCount(a.value, 'click')} against about ${n0(a.expected)} expected for that weekday.`, how: 'Open the Diagnose tab. Check tracking and indexing events first, then whether a Google update started that day (Updates page). A one-day dip that recovers is usually noise or an outage.', impact: null /* one day's loss is not a 28-day figure */, confidence: 'medium', effort: 'low', blocking: a.deltaPct <= -0.4 && a.date >= addDays(p.end, -3), href: `${base}/diagnose`, evidence: [] });
		}
	} catch {
		/* not enough history */
	}

	// ── 5. pages that vanished or are not indexed ─────────────────────────────
	const u = urlClassesReport(site, days);
	/** pages with a "gone", "blocked" or "dropped" finding: a decay finding on the same page would tell you to refresh what is not there */
	const settledElsewhere = new Set([...u.rows.filter((x) => x.cls === 'dead').map((x) => x.page), ...blocked, ...dropped].map(normalizeUrl));
	for (const r of u.rows.filter((x) => x.cls === 'dead' && x.prevClicks > 0).slice(0, 5)) {
		add({ key: `dead:${normalizeUrl(r.page)}`, type: 'dead', title: r.impressions > 0 ? `${pathOf(r.page)} returns a 404 to Google` : `${pathOf(r.page)} is gone from search`, why: r.impressions > 0 ? `Google got a 404 for it when it last checked, though it still earned ${fmtCount(r.clicks, 'click')} and ${n0(r.impressions)} impressions in the last ${days} days (${fmtCount(r.prevClicks, 'click')} before).` : `It earned ${fmtCount(r.prevClicks, 'click')} in the previous ${days} days and now gets no impressions${r.fetchState === 'NOT_FOUND' ? '; Google gets a 404 for it' : ''}.`, how: 'Restore it, or 301-redirect it to the closest equivalent page, and remove it from the sitemap and internal links.', impact: r.prevClicks, confidence: r.fetchState === 'NOT_FOUND' ? 'high' : 'medium', effort: 'low', blocking: false, href: `${base}/indexing`, evidence: [] });
	}
	const notIdx = u.rows.filter((x) => x.cls === 'not-indexed' && !blocked.has(x.page) && !dropped.includes(x.page) && x.clicks + x.prevClicks > 0).sort((a, b) => b.prevClicks + b.clicks - (a.prevClicks + a.clicks));
	if (notIdx.length) {
		const impact = notIdx.reduce((a, x) => a + Math.max(x.clicks, x.prevClicks), 0);
		add({ key: `not-indexed:${keyHash(notIdx.map((x) => x.page))}`, type: 'not-indexed', title: `${notIdx.length} page${notIdx.length === 1 ? '' : 's'} with traffic ${notIdx.length === 1 ? 'is' : 'are'} not in Google's index`, why: 'Google reports them as not indexed, yet Search Console still shows them earning clicks, so they are at risk.', how: 'Read Google\'s stated reason on the Indexing tab and fix it (thin or duplicate content, canonical pointing elsewhere, server error); then request indexing.', impact, confidence: 'medium', effort: 'medium', blocking: blocks(impact), href: `${base}/indexing`, evidence: notIdx.slice(0, 5).map((x) => `${pathOf(x.page)} (${nClicks(Math.max(x.clicks, x.prevClicks))})`) });
	}

	// ── 5b. pages that are down, noindex or "temporarily unavailable" right now ──
	// The daily page check fetches the home page and the two biggest pages. Search Console shows nothing of this until Google recrawls,
	// so a site whose pages say "temporarily unavailable" (with a noindex) can sit like that for hours unnoticed.
	try {
		const scan = storedClarityScan(id);
		// a page that answers 410 Gone was removed on purpose (an expired job): not down, nothing to fix
		const home = homeUrl(site.site_url);
		const bad = scan && Date.now() - scan.checkedAt < 3 * 86_400_000 ? scan.pages.filter((x) => x.problem && !removedOnPurpose(x, home)) : [];
		if (bad.length) {
			add({
				key: `unavailable:${keyHash(bad.map((x) => x.url))}`,
				type: 'blocked',
				title: `${bad.length} of the ${scan!.pages.length} pages checked ${bad.length === 1 ? 'is' : 'are'} down, noindex or “temporarily unavailable”`,
				why: `The page check read these just now and found a problem a visitor or Google would hit. If it stays, Google drops pages it keeps finding noindex or failing.`,
				how: 'Open the page and fix what serves it (a database that is reconnecting, a failed deploy, maintenance mode left on). Read the check again from the On-page tab when it is back.',
				impact: null,
				confidence: 'high',
				effort: 'medium',
				blocking: true,
				href: `${base}/onpage`,
				evidence: bad.slice(0, 5).map((x) => `${pathOf(x.url)} · ${x.problem}`)
			});
		}
	} catch {
		/* a missing source must not stop the queue */
	}

	// ── 6. ranking opportunities, from the site's own CTR curve ──────────────
	const terms = brandTerms(site);
	const qp = queryPageRows(id, p.start, p.end);
	const curve = fittedCurve(qp, terms);
	const scale = days / 28;
	const nonBrandQp = qp.filter((r) => !isBranded(r.query, terms));
	const checks = new Map(storedChecks(id).map((c) => [c.url, c]));
	// Only "pages close in position": where one page already dominates, the Cannibalization tab calls it settled, so it is no task here.
	for (const g of computeCannibalization(nonBrandQp, curve, { minQueryImpressions: Math.max(20, r0(scale * 40)) }).filter((x) => x.severity === 'high').slice(0, 8)) {
		add({ key: `cannibal:${g.query}`, type: 'cannibalization', title: `${g.pages.length} pages compete for “${g.query}”`, why: `They split ${n0(g.totalImpressions)} impressions between them (positions ${g.pages.map((x) => x.position.toFixed(1)).join(', ')}), and one page at the best position would earn about ${n0(g.potentialClicks)} more clicks.`, how: `Keep ${pathOf(g.winner)} as the winner. Merge or sharply differentiate the others, point internal links and the anchor text at the winner, and 301 or canonical the weakest.`, impact: g.potentialClicks, confidence: 'medium', effort: 'medium', blocking: false, href: `${base}/cannibalization`, evidence: g.pages.slice(0, 4).map((x) => `${pathOf(x.page)} (pos ${x.position.toFixed(1)}, ${nClicks(x.clicks)})`) });
	}
	for (const r of computeCtrGaps(nonBrandQp, curve, { minImpressions: Math.max(50, r0(scale * 90)), limit: 8 })) {
		const c = checks.get(r.page);
		const cov = c?.queries?.find((q) => q.query === r.query);
		const note = cov && cov.title === 'none' ? ' The page title does not contain the query.' : cov && cov.title === 'some-words' ? ' The page title only partly matches the query.' : '';
		add({ key: `ctr:${r.query}|${normalizeUrl(r.page)}`, type: 'ctr-gap', title: `“${r.query}” ranks ${r.position.toFixed(1)} but gets ${r.ctr < r.expectedCtr * 0.5 ? 'under half' : `${Math.round((r.ctr / r.expectedCtr) * 100)}%`} of the clicks it should`, why: `${(r.ctr * 100).toFixed(1)}% CTR against about ${(r.expectedCtr * 100).toFixed(1)}% that this position normally earns on your site; about ${fmtCount(r.missedClicks, 'click')} missed.${note}`, how: 'Rewrite the title and meta description to match what the searcher wants, lead with the query, and look at the live result for what competitors show (rich results, dates, prices).', impact: r.missedClicks, confidence: 'medium', effort: 'low', blocking: false, href: `${base}/onpage?url=${encodeURIComponent(r.page)}`, evidence: [pathOf(r.page)] });
	}
	for (const r of computeStriking(strikingQueries(id, p.start, p.end).filter((x) => !isBranded(x.query, terms)), curve, { minImpressions: Math.max(10, r0(scale * 30)), limit: 5 })) {
		add({ key: `striking:${r.query}`, type: 'striking', title: `“${r.query}” is at position ${r.position.toFixed(1)}: within reach of the top 3`, why: `${n0(r.impressions)} impressions at position ${r.position.toFixed(1)}. On your own CTR curve, reaching position 3 would be worth about ${n0(r.expectedGain)} more clicks. That is an estimate of the prize, not a forecast of getting it.`, how: `Strengthen the page that ranks${r.topPage ? ` (${pathOf(r.topPage)})` : ''}: put the query in the title and H1, add the depth the top results have, link to it from related pages with descriptive anchors, and refresh it.`, impact: r.expectedGain, confidence: r.position <= 8 ? 'medium' : 'low', effort: 'medium', blocking: false, href: `${base}/opportunities`, evidence: r.topPage ? [pathOf(r.topPage)] : [] });
	}
	if (cmp.comparable) {
		const siteDelta = pctChange(total, prevTotal) ?? 0;
		for (const r of computeDecay([...nowPages.values()], [...prevPages.values()], siteDelta, null, { limit: 8, minPrevClicks: Math.max(10, r0(scale * 20)) }).filter((x) => x.scope === 'page-specific' && !settledElsewhere.has(normalizeUrl(x.page)))) {
			add({ key: `decay:${normalizeUrl(r.page)}`, type: 'decay', title: `${pathOf(r.page)} lost ${fmtCount(r.lostClicks, 'click')} (${pct(r.deltaPct)})`, why: `Down from ${n0(r.prevClicks)} to ${n0(r.clicks)} while the site as a whole moved ${pct(siteDelta)}; average position ${r.positionPrev.toFixed(1)} → ${r.positionNow ? r.positionNow.toFixed(1) : 'not shown'}. The drop is specific to this page.`, how: 'Check it is still indexed and returns 200; look at the queries it lost on the Pages tab; refresh the content and links; check for a newer page now outranking it (cannibalization).', impact: r.lostClicks, confidence: 'medium', effort: 'medium', blocking: false, href: `${base}/decay`, evidence: [] });
		}
	}

	// ── 6b. hidden opportunities: more than one source or period to see ──────
	try {
		const h = hiddenReport(site, days);
		const q = (s: string) => `“${s}”`;
		const sum = (xs: (number | null)[]) => xs.reduce<number>((a, x) => a + (x ?? 0), 0);
		const top = <T,>(xs: T[], f: (x: T) => string, n = 5) => xs.slice(0, n).map(f);
		const pc = (x: number) => `${(x * 100).toFixed(0)}%`;

		const lostSum = sum(h.lost.map((x) => x.lostClicks));
		if (h.lost.length && lostSum >= Math.max(10, r0(scale * 20))) {
			add({ key: 'hidden:lost', type: 'lost-query', title: `${h.lost.length} search${h.lost.length === 1 ? '' : 'es'} that used to bring clicks ${h.lost.length === 1 ? 'has' : 'have'} nearly stopped`, why: `Together they earned ${fmtCount(sum(h.lost.map((x) => x.prevClicks)), 'click')} in the previous ${days} days and ${n0(sum(h.lost.map((x) => x.clicks)))} now. Some may be seasonal or may have dropped out of the data Google shares (rare searches are hidden); the rest are rankings you lost.`, how: 'Search each one yourself: see who ranks now and what their page has that yours lacks, check your page still returns 200 and is indexed, then refresh it. Compare the same weeks last year on the Trends tab to rule out seasonality.', impact: lostSum, confidence: 'medium', effort: 'medium', blocking: false, href: `${base}/queries`, evidence: top(h.lost, (x) => `${q(x.query)} (${n0(x.prevClicks)} → ${fmtCount(x.clicks, 'click')}${x.positionNow == null ? ', no longer shown' : `, position ${x.positionPrev.toFixed(1)} → ${x.positionNow.toFixed(1)}`})`) });
		}
		const risingSum = sum(h.rising.map((x) => x.gain));
		if (h.rising.length && risingSum >= 3) {
			add({ key: 'hidden:rising', type: 'rising', title: `${h.rising.length} search${h.rising.length === 1 ? ' is' : 'es are'} growing fast and you do not rank in the top five`, why: `Their impressions at least doubled against the previous ${days} days, and you rank at position ${Math.min(...h.rising.map((x) => x.position)).toFixed(0)} or lower. Reaching position 5 would be worth about ${fmtCount(risingSum, 'click')}; that is an estimate of the prize, not a forecast.`, how: 'Look at the page that shows for each one. If none of your pages is really about it, write one; otherwise put the search in its title, headings and an answer section, and link to it from related pages with descriptive anchors.', impact: risingSum, confidence: 'low', effort: 'medium', blocking: false, href: `${base}/opportunities`, evidence: top(h.rising, (x) => `${q(x.query)} (${x.isNew ? 'new, ' : ''}${n0(x.impressions)} impressions${x.isNew ? '' : ` from ${n0(x.prevImpressions)}`}, position ${x.position.toFixed(1)})`) });
		}
		for (const e of h.pageEdge.filter((x) => x.gain >= 3).slice(0, 2)) {
			add({ key: `hidden:edge:${normalizeUrl(e.page)}`, type: 'page-edge', title: `${pathOf(e.page)} sits just below the top for ${e.queries} searches`, why: `${n0(e.impressions)} impressions across ${e.queries} searches at positions 4 to 20. Lifting all of them to position 5 would be worth about ${fmtCount(e.gain, 'click')}. That assumes every search gets there at once, so treat it as a ceiling, not a forecast.`, how: 'Update this one page: strengthen the sections that match each search, add what the top results have that it lacks, refresh dates and facts, and link to it from your strongest related pages.', impact: e.gain, confidence: 'low', effort: 'medium', blocking: false, href: `${base}/pages`, evidence: e.top.map((t) => `${q(t.query)} (position ${t.position.toFixed(1)}, ${n0(t.impressions)} impressions)`) });
		}
		for (const g of h.gems.slice(0, 3)) {
			add({ key: `hidden:gem:${normalizeUrl(g.url)}`, type: 'gem', title: `${pathOf(g.page)} converts better than average but ranks ${g.position.toFixed(1)}`, why: `${n0(g.sessions)} organic sessions, ${pc(g.engagementRate)} engaged and ${(g.keyEventRate * 100).toFixed(1)} key events per 100 sessions, against a site average that is lower. Google shows it ${n0(g.impressions)} times at position ${g.position.toFixed(1)}; reaching position 3 would be worth about ${fmtCount(g.gain, 'click')}.`, how: 'This page attracts the right audience, so push it: add internal links to it from related pages, strengthen it where the top results are deeper, and earn a few links to it.', impact: g.gain, confidence: 'medium', effort: 'medium', blocking: false, href: `${base}/analytics`, evidence: [pathOf(g.page)] });
		}
		const qSum = sum(h.questions.map((x) => x.gain));
		if (h.questions.length && qSum >= 3) {
			add({ key: 'hidden:questions', type: 'questions', title: `${h.questions.length} question${h.questions.length === 1 ? '' : 's'} people ask where you rank below the top seven`, why: `You already show for them (${n0(sum(h.questions.map((x) => x.impressions)))} impressions) but rank low. Answering them directly could be worth about ${fmtCount(qSum, 'click')} if you reached position 5.`, how: 'Add a short, direct answer (two or three sentences) under a heading phrased like the question on the page that already ranks, then expand below it. A FAQ section works when several questions share a page.', impact: qSum, confidence: 'low', effort: 'low', blocking: false, href: `${base}/queries`, evidence: top(h.questions, (x) => `${q(x.query)} (position ${x.position.toFixed(1)}, ${n0(x.impressions)} impressions)`) });
		}
		if (h.bingGaps.length) {
			const g = sum(h.bingGaps.map((x) => x.gain));
			add({ key: 'hidden:bing-gaps', type: 'bing', title: `${h.bingGaps.length} search${h.bingGaps.length === 1 ? '' : 'es'} where Bing ranks you in the top five and Google does not`, why: `Bing already judges the page relevant for ${h.bingGaps.length === 1 ? 'it' : 'them'}. Google ranks the same ${h.bingGaps.length === 1 ? 'search' : 'searches'} at position 11 or lower, or shows you nowhere${g > 0 ? `; reaching position 5 on the ones Google shows would be worth about ${fmtCount(g, 'click')}` : ''}.`, how: 'The content is probably right for the topic; what Google lacks is authority or a clearer match. Add internal and external links to the page, put the search in its headings, and check in URL Inspection that Google has indexed it.', impact: g > 0 ? g : null, confidence: 'low', effort: 'medium', blocking: false, href: `${base}/bing`, evidence: top(h.bingGaps, (x) => `${q(x.query)} (Bing ${x.bingPosition.toFixed(1)}, Google ${x.googlePosition == null ? 'not shown' : x.googlePosition.toFixed(1)})`) });
		}
		if (h.notInBing.length >= 3) {
			add({ key: 'hidden:not-in-bing', type: 'bing', title: `${h.notInBing.length} pages that earn Google clicks show nothing in Bing`, why: `Bing lists no impressions for them, so they are probably not indexed there. Bing sends a smaller share of visits than Google, but it is free traffic and a second source of data.`, how: 'Send the URLs with IndexNow (the IndexNow tab) or submit them in Bing Webmaster Tools, and check your sitemap is submitted to Bing as well.', impact: null, confidence: 'low', effort: 'low', blocking: false, href: `${base}/indexnow`, evidence: top(h.notInBing, (x) => `${pathOf(x.page)} (${nClicks(x.clicks, 'Google clicks')})`) });
		}
		const devSum = sum(h.device.map((x) => x.gain));
		if (h.device.length && devSum >= 3) {
			add({ key: 'hidden:device', type: 'device', title: `${h.device.length} search${h.device.length === 1 ? '' : 'es'} rank at least 3 places worse on phones than on desktop`, why: `Closing the gap would be worth about ${fmtCount(devSum, 'click')} (estimated from your own click curve). Google ranks the phone version of your pages, so the cause is often on the phone page, though search results can also simply differ by device.`, how: 'Open the page on a phone: check the layout, hidden or collapsed content, pop-ups that cover the text, and speed (Web vitals tab).', impact: devSum, confidence: 'low', effort: 'medium', blocking: false, href: `${base}/vitals`, evidence: top(h.device, (x) => `${q(x.query)} (phone ${x.mobilePosition.toFixed(1)}, desktop ${x.desktopPosition.toFixed(1)})`) });
		}
		if (h.engagement.length) {
			const lost = sum(h.engagement.map((x) => x.lostEngagedSessions));
			add({ key: 'hidden:engagement', type: 'engagement', title: `${h.engagement.length} Google landing page${h.engagement.length === 1 ? '' : 's'} lose${h.engagement.length === 1 ? 's' : ''} visitors faster than the rest of your site`, why: `Their visits engage at ${pc(Math.min(...h.engagement.map((x) => x.engagementRate)))} to ${pc(Math.max(...h.engagement.map((x) => x.engagementRate)))}, against ${pc(h.engagement[0].siteRate)} across the site (GA4, Google organic). About ${n0(lost)} more visits would have engaged at the site rate.`, how: 'Open each page the way a searcher would, after typing its main search: does the top of the page answer it? Fix the mismatch (headline, first paragraph, phone speed, pop-ups), then compare in GA4 after a few weeks.', impact: null, confidence: 'medium', effort: 'medium', blocking: false, href: `${base}/analytics`, evidence: top(h.engagement, (x) => `${pathOf(x.page)} (${n0(x.sessions)} sessions, ${pc(x.engagementRate)} engaged)`) });
		}
		if (h.conversions.length) {
			add({ key: 'hidden:conversions', type: 'engagement', title: `${h.conversions.length} busy landing page${h.conversions.length === 1 ? '' : 's'} produced no key events`, why: `They brought ${n0(sum(h.conversions.map((x) => x.sessions)))} Google visits between them. At your site's average they would have produced about ${n0(sum(h.conversions.map((x) => x.expectedKeyEvents)))} key events. The cause may be the page, or the key event not being tracked there.`, how: 'First check in Tag Manager preview that the key event can fire on that page. If it can, give the page a clear next step above the fold and match it to what the visitor searched for.', impact: null, confidence: 'low', effort: 'medium', blocking: false, href: `${base}/analytics`, evidence: top(h.conversions, (x) => `${pathOf(x.page)} (${n0(x.sessions)} sessions, 0 key events)`) });
		}
		if (h.friction.length) {
			add({ key: 'hidden:friction', type: 'friction', title: `${h.friction.length} landing page${h.friction.length === 1 ? ' has' : 's have'} visitors rage-clicking or hitting dead clicks`, why: `Microsoft Clarity recorded many such sessions on pages Google sends visitors to (last day only, so treat it as a lead, not a verdict).`, how: 'Open the Clarity recordings filtered for rage or dead clicks on the page, and fix the element people expect to be clickable or the layout that shifts under their finger.', impact: null, confidence: 'low', effort: 'low', blocking: false, href: `${base}/clarity`, evidence: top(h.friction, (x) => `${pathOf(x.page)} (${pc(x.rate)} of ${n0(x.sessions)} sessions)`) });
		}
	} catch {
		/* a source that is missing must not stop the queue */
	}

	// ── internal links: pages that mention a near-ranking page's searches without linking to it (needs a crawl) ──
	try {
		const lr = linkReport(site, days);
		for (const g of groupByTarget(lr.suggestions).slice(0, 3)) {
			const top = g.rows[0];
			add({ key: `links:${normalizeUrl(g.target)}`, type: 'internal-link', title: `Link to ${pathOf(g.target)} from ${g.rows.length} page${g.rows.length === 1 ? ' that already mentions' : 's that already mention'} its searches`, why: `It ranks ${top.position.toFixed(1)} for “${top.query}”, and reaching position 3 would be worth about ${n0(g.prize)} more clicks on your own CTR curve. ${g.rows.length === 1 ? 'A crawled page mentions it in its text but does not link to it.' : `${g.rows.length} crawled pages mention it in their text but do not link to it.`} A link is one push, not a guarantee of the prize.`, how: 'Turn the words shown into a link to the page, in the sentence where they already appear. The Internal links tab has each sentence and a copy button.', impact: g.prize, confidence: 'low', effort: 'low', blocking: false, href: `${base}/links`, evidence: g.rows.slice(0, 5).map((r) => `${pathOf(r.source)}: “${r.anchor}”`) });
		}
	} catch {
		/* no crawl yet */
	}

	// ── what was published: sections of the sitemap that Google shows almost none of ──
	try {
		const pub = publishingFor(site, 90);
		// While the history is still downloading, "not shown" only means "not downloaded yet".
		for (const sec of pub.historyComplete ? pub.sections.filter((x) => x.verdict === 'stalled').slice(0, 2) : []) {
			const idx = sec.inspected ? ` Of ${n0(sec.inspected)} checked with Google, ${n0(sec.indexed)} are indexed${sec.noindex ? ` and ${n0(sec.noindex)} are excluded by a noindex tag` : ''}.` : '';
			add({
				key: `publishing:${sec.folder}`, type: 'publishing',
				title: `${n0(sec.shown)} of ${n0(sec.urls)} pages in ${sec.folder} ${sec.shown === 1 ? 'has' : 'have'} been shown in Search in 90 days`,
				why: `${Math.round(sec.shownShare * 100)}% of this section's sitemap pages had at least one impression.${idx} Search Console's query data leaves out rare and anonymised searches, so treat this as a list to inspect, not proof of non-indexing.${sec.ageUnknown ? ' Page age could not be judged, so some of these may simply be new.' : ''}`,
				how: sec.advice, impact: null, confidence: sec.ageUnknown ? 'low' : 'medium', effort: 'high', blocking: false, href: `${base}/health#publishing`,
				evidence: sec.reasons.slice(0, 3).map((r) => `${r.reason}: ${fmtCount(r.count, 'page')}`)
			});
		}
	} catch {
		/* no sitemap read yet */
	}

	// ── pages other sites link to that no longer work, from Bing's link data ──
	try {
		const bl = bingLinksFor(site)?.report;
		const dead = bl?.dead ?? [];
		if (dead.length) {
			const links = dead.reduce((a, d) => a + d.inLinks, 0);
			add({
				key: `reclaim:${keyHash(dead.map((d) => d.url))}`, type: 'reclaim',
				title: `${n0(dead.length)} page${dead.length === 1 ? '' : 's'} with ${n0(links)} inbound link${links === 1 ? '' : 's'} no longer work${dead.length === 1 ? 's' : ''}`,
				why: 'Bing found these addresses failing while links from other pages still point at them, so those links pass nothing to your site.',
				how: 'Redirect each missing page to its closest live page (a permanent 301) and fix any server error. The Bing tab lists them with a suggested target.',
				impact: null, confidence: 'medium', effort: 'low', blocking: false, href: `${base}/bing?section=links#links`,
				evidence: dead.slice(0, 5).map((d) => `${pathOf(d.url)} (${d.httpCode}), ${n0(d.inLinks)} link${d.inLinks === 1 ? '' : 's'}${d.redirectTo ? ` → ${pathOf(d.redirectTo)}` : ''}`)
			});
		}
	} catch {
		/* no Bing link data yet */
	}

	// ── broken internal links, from the crawl and the checked link targets ──
	try {
		const lh = linkHealthFor(site);
		if (lh.broken.length) {
			add({
				key: `brokenlinks:${keyHash(lh.broken.map((b) => b.target))}`, type: 'broken-links',
				title: `${n0(lh.broken.length)} broken internal link target${lh.broken.length === 1 ? '' : 's'} found`,
				why: `${lh.broken.length === 1 ? 'An address' : 'Addresses'} on your own site that pages link to ${lh.broken.length === 1 ? 'answers' : 'answer'} with an error. ${n0(lh.checked)} of ${n0(lh.targets)} link targets were checked${lh.unchecked.length ? `; the other ${n0(lh.unchecked.length)} have not been, so there may be more` : ''}.`,
				how: 'Update or remove each link, or redirect the old address to the closest live page. The Content health tab lists every broken target with the pages that link to it.',
				impact: null, confidence: 'high', effort: 'low', blocking: false, href: `${base}/health#links`,
				evidence: lh.broken.slice(0, 5).map((b) => `${pathOf(b.target)} (${b.status || 'no answer'}), linked from ${n0(b.sources.length)} page${b.sources.length === 1 ? '' : 's'}`)
			});
		}
	} catch {
		/* no crawl yet */
	}

	// ── 7. hygiene found by the on-page check, sitemaps and field data ───────
	const issueHow: Record<string, [string, string, 'low' | 'medium', string]> = {
		'no-title': ['have no <title>', 'Add a unique, descriptive title that leads with the main query.', 'medium', 'has no <title>'],
		'no-description': ['have no meta description', 'Write a description that sells the click; Google will write its own otherwise.', 'low', 'has no meta description'],
		'no-h1': ['have no <h1>', 'Add one H1 stating the page topic in the words searchers use.', 'low', 'has no <h1>'],
		'top-query-missing': ['do not mention their top query in the title or H1', 'Work the query people already find the page with into the title and H1 naturally.', 'medium', 'does not mention its top query in the title or H1'],
		'canonical-elsewhere': ['declare a different page as canonical', 'Check that is intended; if not, point the canonical at the page itself.', 'medium', 'declares a different page as canonical'],
		'no-viewport': ['have no viewport meta tag', 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> to the <head> of the template.', 'low', 'has no viewport meta tag'],
		'bad-jsonld': ['have structured data that is not valid JSON', 'Fix the JSON syntax (a trailing comma or an unescaped quote is the usual cause) and check it with Google\'s Rich Results Test.', 'medium', 'has structured data that is not valid JSON']
	};
	for (const [issue, [phrases, how, conf, phrase1]] of Object.entries(issueHow)) {
		const pages = [...checks.values()].filter((c) => (c.issues ?? []).some((i) => i.id === issue)).sort((a, b) => clicksOf(b.url) - clicksOf(a.url));
		if (!pages.length) continue;
		add({ key: `onpage:${issue}`, type: 'onpage', title: `${pages.length} checked page${pages.length === 1 ? ` ${phrase1}` : `s ${phrases}`}`, why: `Found by the on-page check; biggest first by clicks.${pages.length >= 3 ? '' : ' Run the check on more pages to see the full picture.'}`, how, impact: null, confidence: conf, effort: 'low', blocking: false, href: `${base}/onpage`, evidence: pages.slice(0, 5).map((c) => `${pathOf(c.url)} (${nClicks(clicksOf(c.url))})`) });
	}
	try {
		const cov = sitemapCoverage(site);
		if (cov.synced && cov.window.complete && cov.neverShown.count >= 3) {
			add({ key: 'sitemap:never-shown', type: 'sitemap', title: `${cov.neverShown.count} sitemap URLs have never been shown in Search`, why: `No impression in ${cov.window.days} days in the stored query data (${cov.shown} of ${cov.totalUrls} sitemap URLs were shown${cov.neverShown.tooNew ? `; ${cov.neverShown.tooNew} more not shown yet are too new to judge` : ''}). That data leaves out anonymised queries and very rare ones, so a page that is only ever shown for those can appear here wrongly. Either Google has not indexed them or it indexed them and found nothing worth showing.`, how: 'The indexing monitor checks these first. Fix the not-indexed ones (noindex, canonical, thin or duplicate content), link to the rest from strong pages, and remove from the sitemap anything that should not rank.', impact: null, confidence: 'low', effort: 'medium', blocking: false, href: `${base}/indexing`, evidence: cov.neverShown.sample.slice(0, 5).map((s) => `${pathOf(s.url)} (${s.index})`) });
		}
		if (cov.synced && cov.notInSitemap.count >= 3) {
			add({ key: 'sitemap:missing', type: 'sitemap', title: `${cov.notInSitemap.count} pages that earn clicks are missing from your sitemaps`, why: `They earned ${fmtCount(cov.notInSitemap.clicks, 'click')} but no submitted sitemap lists them (some may be parameter variants).`, how: 'Add the real pages to the sitemap so Google keeps rediscovering them; ignore parameter or duplicate variants.', impact: null, confidence: 'low', effort: 'low', blocking: false, href: `${base}/indexing`, evidence: cov.notInSitemap.sample.slice(0, 5).map((s) => `${pathOf(s.url)} (${nClicks(s.clicks)})`) });
		}
	} catch {
		/* no sitemap data */
	}
	// ── OpenSEO's site audit, on the pages that earn clicks ───────────────────
	try {
		const snap = linksFor(id).openseo ? storedAudit(id) : null;
		if (snap && !snap.error) {
			const clicksByPage = new Map<string, number>();
			for (const u of new Set([...nowPages.keys(), ...prevPages.keys()])) clicksByPage.set(normalizeUrl(u), clicksOf(u));
			for (const f of auditFindings(snap, clicksByPage).slice(0, 6)) {
				add({ key: `audit:${f.issueType}:${keyHash(f.pages.map((p) => p.url))}`, type: 'audit', title: `OpenSEO audit: ${f.title} on ${f.pages.length} page${f.pages.length === 1 ? ' that earns' : 's that earn'} clicks`, why: `OpenSEO's latest site audit rates it ${f.severity}${f.total > f.pages.length ? ` (${n0(f.total)} pages in all)` : ''}; these pages earned up to ${fmtCount(f.clicks, 'click')} in a recent ${days}-day period, so they are the ones to fix first.`, how: f.howToFix ?? 'Open the audit in OpenSEO for the details of each page.', impact: null, confidence: f.severity === 'critical' ? 'high' : 'medium', effort: 'low', blocking: false, href: `${base}/onpage#openseo`, evidence: f.pages.slice(0, 5).map((p) => `${pathOf(p.url)} (${nClicks(p.clicks)})`) });
			}
		}
	} catch {
		/* a missing source must not stop the queue */
	}

	// ── indexing: what the Request and Submit tabs know ──────────────────────
	try {
		const q = requestQueue(id);
		if (q.pending.length) {
			add({ key: 'request:list', type: 'request', title: `${q.pending.length} page${q.pending.length === 1 ? '' : 's'} worth asking Google about`, why: "Search Console's Request Indexing button is the one fast, official way to ask Google to look at a page soon, and no tool can press it for you. These are the pages it is most worth using it on.", how: `Open the Request tab, follow the Search Console link for each, press Request indexing there and mark it done. ${q.budget.left} slot${q.budget.left === 1 ? '' : 's'} left today.`, impact: null, confidence: 'medium', effort: 'low', blocking: false, href: `${base}/request`, evidence: q.pending.slice(0, 5).map((i) => `${pathOf(i.url)} · ${i.reason}`) });
		}
		if (q.problems.length) {
			add({ key: 'request:problems', type: 'request', title: `${q.problems.length} page${q.problems.length === 1 ? '' : 's'} cannot be indexed until something is fixed`, why: 'Blocked by robots.txt or noindex, not fetchable, or Google chose another page as the canonical. Asking Google about them would not help.', how: 'Fix the cause shown for each page, then rebuild the Request list.', impact: null, confidence: 'high', effort: 'medium', blocking: false, href: `${base}/request`, evidence: q.problems.slice(0, 5).map((i) => `${pathOf(i.url)} · ${i.reason}`) });
		}
	} catch {
		/* no request list */
	}
	try {
		const all = submissionStatus(id, 200).filter((r) => r.verdict === 'still_not_indexed');
		// Pages Google says it will not index as they are (noindex, blocked, a 404, a redirect, another page is the canonical) need the
		// cause fixed or need to stop being sent; "improve the content" is the wrong advice for them.
		const CANNOT = /noindex|robots\.txt|not found|404|redirect|alternate|duplicate/i;
		const cannot = all.filter((r) => CANNOT.test(r.google?.coverage ?? ''));
		const stuck = all.filter((r) => !CANNOT.test(r.google?.coverage ?? ''));
		if (cannot.length) {
			add({ key: `submitted-blocked:${keyHash(cannot.map((x) => x.url))}`, type: 'submitted', title: `${cannot.length} URL${cannot.length === 1 ? '' : 's'} you sent cannot be indexed as ${cannot.length === 1 ? 'it is' : 'they are'}`, why: 'Google says each carries a noindex, is blocked, returns a 404, redirects or names another page as the canonical. Sending it again, or improving its content, will not change that.', how: 'If a page should rank, fix the cause shown (remove the noindex, the robots.txt rule or the redirect). If it should not, take it out of the sitemap so it is not sent again.', impact: null, confidence: 'high', effort: 'low', blocking: false, href: `${base}/submit`, evidence: cannot.slice(0, 5).map((r) => `${pathOf(r.url)} · ${r.google?.coverage}`) });
		}
		if (stuck.length) {
			add({ key: `submitted:${keyHash(stuck.map((x) => x.url))}`, type: 'submitted', title: `${stuck.length} URL${stuck.length === 1 ? '' : 's'} you sent ${stuck.length === 1 ? 'is' : 'are'} still not indexed after 5 days`, why: 'Each was sent to the search engines, then Google was asked about it again at day 1, 3 and 5 and still says it is not indexed. Sending it again will not change that.', how: 'Open the Submit tab: the coverage text says why. "Crawled – currently not indexed" usually means improve the content and link to the page from busy pages; "Discovered – currently not indexed" means Google knows the address but has not crawled it yet: internal links and a correct sitemap date help.', impact: null, confidence: 'medium', effort: 'medium', blocking: false, href: `${base}/submit`, evidence: stuck.slice(0, 5).map((r) => `${pathOf(r.url)} · ${r.google?.coverage ?? 'not indexed'}`) });
		}
	} catch {
		/* nothing submitted */
	}
	try {
		const lm = lastmodReport(site);
		if (lm.verdict === 'bad' || lm.verdict === 'warn') {
			const [first, ...rest] = lm.findings.filter((f) => f.level === 'bad' || f.level === 'warn');
			add({ key: `lastmod:${lm.verdict}`, type: 'lastmod', title: 'Google may be ignoring the dates in your sitemap', why: first.text, how: "Set each URL's <lastmod> to when its content last changed in a meaningful way (not the build or deploy date), as YYYY-MM-DD, never in the future. Then read the sitemaps again on the Indexing tab.", impact: null, confidence: 'medium', effort: 'medium', blocking: false, href: `${base}/sitemaps`, evidence: rest.slice(0, 3).map((f) => f.text) });
		}
	} catch {
		/* no sitemap read */
	}
	try {
		const phone = cruxLatest(id).latest.get('PHONE');
		if (phone) {
			const adv: Record<string, string> = { lcp: 'Optimise the largest above-the-fold image or text: compress and preload it, remove render-blocking scripts, cut server response time.', inp: 'Break up long JavaScript tasks, defer non-essential scripts and third-party tags.', cls: 'Reserve space for images, embeds and ads, and avoid inserting content above existing content.' };
			for (const v of VITALS.filter((x) => x.core)) {
				const val = phone[v.key];
				if (rate(v.key, val) === 'poor') add({ key: `vitals:${v.key}`, type: 'vitals', title: `${v.name} is poor on phones (${fmtVital(v.key, val)})`, why: `${v.long}: real-user 75th percentile from the Chrome UX Report. A poor Core Web Vital is a (small) ranking factor and a real cost to visitors.`, how: adv[v.key], impact: null, confidence: 'low', effort: 'high', blocking: false, href: `${base}/vitals`, evidence: [] });
			}
		}
	} catch {
		/* no field data */
	}

	// ── 8. tests that have reached a conclusion ───────────────────────────────
	for (const t of listTests(id)) {
		try {
			const o = evaluateTestCached(site, t);
			const r = mainResult(o);
			const v = r.verdict;
			const what = o.metric === 'ai_sessions' ? ' in AI-assistant sessions' : '';
			const kv = o.conversions.status === 'ok' ? o.conversions.keyEvents?.verdict : undefined;
			if (v === 'positive' && kv === 'negative' && o.postDays >= 21) {
				add({ key: `test:${t.id}:conflict`, type: 'test', title: `“${t.name}”: more clicks, fewer conversions`, why: `Clicks are up ${pct(o.clicks.lift ?? 0)} against the control, but GA4 key events from Google organic are down ${pct(o.conversions.keyEvents?.lift ?? 0)}. The change is probably attracting a different, less valuable audience.`, how: 'Do not roll it out on clicks alone. Look at what the new queries and landing pages promise versus what the page delivers, and tighten the title and content to the intent that converts.', impact: null, confidence: 'medium', effort: 'medium', blocking: false, href: `${base}/tests`, evidence: [] });
			} else if ((v === 'positive' || v === 'negative') && o.postDays >= 21) {
				add({ key: `test:${t.id}:${v}`, type: 'test', title: v === 'positive' ? `Roll out “${t.name}”: it likely worked (${pct(r.lift ?? 0)} vs control${what})` : `Revert or rework “${t.name}”: it likely hurt (${pct(r.lift ?? 0)} vs control${what})`, why: `After ${o.postDays} days, ${o.treatmentPages} changed pages against ${o.controlPages} control pages${r.ciLow != null ? ` (95% range ${pct(r.ciLow)} to ${pct(r.ciHigh ?? 0)})` : ''}. Observational, not randomised.`, how: v === 'positive' ? 'Apply the same change to similar pages and log it, then test the rollout.' : 'Undo the change on the affected pages, or understand what went wrong before repeating it.', impact: null, confidence: o.updates.some((x) => x.window !== 'before' && (x.kind === 'core' || x.kind === 'spam')) ? 'low' : 'high', effort: 'medium', blocking: false, href: `${base}/tests`, evidence: [] });
			} else if (v === 'inconclusive' && o.postDays >= 28 && o.postDays < 84 && (r.calibration.detectable ?? 0) > 0.25) {
				add({ key: `test:${t.id}:extend`, type: 'test', title: `“${t.name}” cannot tell yet: let it run or widen it`, why: `No clear effect, but this test could only have seen a change bigger than about ${Math.round((r.calibration.detectable ?? 0) * 100)}%, so the answer is weak evidence either way.`, how: 'Let it run longer, include more pages, or test a bigger change.', impact: null, confidence: 'medium', effort: 'low', blocking: false, href: `${base}/tests`, evidence: [] });
			}
		} catch {
			/* a broken test is shown on the Tests tab */
		}
	}
	return out;
}

// ── caching, ranking and "done / snooze" state ───────────────────────────────
function cacheKey(site: Site, days: number): string {
	const d = db();
	const one = (sql: string, ...a: unknown[]) => JSON.stringify(d.prepare(sql).get(...a));
	return JSON.stringify([
		VERSION, days, site.synced_through, site.last_sync_at, site.index_checked_on,
		// revoked access or a stalled sync changes the answer with no sync to trigger a recompute (the days count moves once a day)
		connectionProblem(site),
		one('SELECT MAX(fetched_at) m, COUNT(*) n FROM url_inspections WHERE site_id = ?', site.id),
		one('SELECT MAX(at) m, COUNT(*) n FROM index_events WHERE site_id = ?', site.id),
		one('SELECT MAX(checked_at) m, COUNT(*) n FROM onpage_checks WHERE site_id = ?', site.id),
		one('SELECT MAX(fetched_at) m, COUNT(*) n FROM link_pages WHERE site_id = ?', site.id),
		one('SELECT MAX(at) m, COUNT(*) n FROM link_done WHERE site_id = ?', site.id),
		one('SELECT fetched_at f FROM sitemap_sync WHERE site_id = ?', site.id),
		one('SELECT fetched_at f, error_at e FROM bing_links WHERE site_id = ?', site.id),
		one("SELECT GROUP_CONCAT(origin || ' ' || fingerprint || ' ' || state || ' ' || fail_streak, '|') f FROM robots_checks WHERE site_id = ?", site.id),
		one('SELECT MAX(id) m FROM robots_changes WHERE site_id = ?', site.id),
		one('SELECT fetched_at f FROM oseo_audits WHERE site_id = ?', site.id),
		// the daily page check (a page that is down, noindex or "unavailable"), and whether it has gone stale: a new scan, or none for 3 days, changes the answer
		(() => {
			const r = d.prepare('SELECT checked_at c FROM clarity_scans WHERE site_id = ?').get(site.id) as { c: number } | undefined;
			return JSON.stringify([r?.c ?? null, r ? Date.now() - r.c > 3 * 86_400_000 : null]);
		})(),
		one("SELECT MAX(built_at) b, COUNT(*) n, SUM(status = 'pending') p, SUM(status = 'requested') r FROM index_requests WHERE site_id = ?", site.id),
		one('SELECT MAX(at) m, COUNT(*) n FROM index_submissions WHERE site_id = ?', site.id),
		one('SELECT COUNT(*) n, MAX(due_at) m FROM index_rechecks WHERE site_id = ?', site.id),
		one('SELECT MAX(updated_at) m, COUNT(*) n FROM google_updates'),
		one('SELECT COUNT(*) n, MAX(id) m FROM seo_tests WHERE site_id = ?', site.id),
		one('SELECT MAX(computed_at) m FROM seo_test_results r JOIN seo_tests t ON t.id = r.test_id WHERE t.site_id = ?', site.id),
		one('SELECT SUM(COALESCE(last_sync_at, 0)) s FROM site_links WHERE site_id = ?', site.id),
		one('SELECT MAX(date) m, COUNT(*) n FROM bing_terms WHERE site_id = ?', site.id),
		one('SELECT MAX(pulled_on) m, COUNT(*) n FROM ga4_landing WHERE site_id = ? AND days = ?', site.id, days),
		one('SELECT MAX(fetched_at) m, COUNT(*) n FROM clarity_snapshots WHERE site_id = ?', site.id),
		site.crux_pulled_on,
		// settings that change what is found, and the day (the 14-day de-index window slides)
		site.brand_terms, site.permission, Math.floor(Date.now() / 86_400_000)
	]);
}

/** All findings for a site, ranked, recomputed only when something they read has changed. */
export function actionsFor(site: Site, days = 28): ActionItem[] {
	const d = db();
	const key = cacheKey(site, days);
	const hit = d.prepare('SELECT cache_key, payload FROM action_cache WHERE site_id = ? AND days = ?').get(site.id, days) as { cache_key: string; payload: string } | undefined;
	if (hit && hit.cache_key === key) return JSON.parse(hit.payload) as ActionItem[];
	const items = rankActions(buildActions(site, days));
	d.prepare('INSERT OR REPLACE INTO action_cache (site_id, days, cache_key, payload, computed_at) VALUES (?,?,?,?,?)').run(site.id, days, key, JSON.stringify(items), Date.now());
	return items;
}

export interface StoredState { state: string; until: number }
/** Keys currently done or snoozed on a site (not yet expired), for findings pages that show Done and Snooze on their rows. */
export function hiddenStates(siteId: number): Map<string, 'done' | 'snoozed'> {
	const out = new Map<string, 'done' | 'snoozed'>();
	for (const [k, st] of actionStates(siteId)) {
		const s = statusOf(st);
		if (s !== 'open') out.set(k, s as 'done' | 'snoozed');
	}
	return out;
}
/**
 * Blocking findings still open per site, read from the stored action lists only (never recomputed, so the dashboard stays fast): a
 * site whose list was not computed yet counts as none until someone opens its Actions or the agent runs.
 */
export function cachedBlocking(days = 28): Map<number, { n: number; top: string | null }> {
	const out = new Map<number, { n: number; top: string | null }>();
	for (const r of db().prepare('SELECT site_id, payload FROM action_cache WHERE days = ?').all(days) as { site_id: number; payload: string }[]) {
		let items: ActionItem[];
		try {
			items = JSON.parse(r.payload) as ActionItem[];
		} catch {
			continue;
		}
		const states = actionStates(r.site_id);
		const open = items.filter((a) => a.blocking && statusOf(states.get(a.key)) === 'open');
		if (open.length) out.set(r.site_id, { n: open.length, top: open[0].title });
	}
	return out;
}
export const actionStates = (siteId: number) => new Map((db().prepare('SELECT key, state, until FROM action_state WHERE site_id = ?').all(siteId) as { key: string; state: string; until: number }[]).map((r) => [r.key, { state: r.state, until: r.until }]));

/**
 * `label`: the finding's title as the page that marked it shows it, used for the outcome and the change log when the
 * finding is not in the current Actions list (a findings page can list more than the queue keeps), instead of the raw key.
 */
/** What a bulk change reads once for all its items, instead of once per item: the sites, and each site's queue. */
export interface StateContext { sites?: Map<number, Site>; items?: Map<number, ActionItem[]> }

export function setActionState(siteId: number, key: string, state: 'done' | 'snoozed' | 'open', label?: string | null, ctx?: StateContext) {
	if (state !== 'done') forgetPending(siteId, key);
	if (state === 'open') return void db().prepare('DELETE FROM action_state WHERE site_id = ? AND key = ?').run(siteId, key);
	const until = Date.now() + (state === 'done' ? DONE_DAYS : SNOOZE_DAYS) * 86_400_000;
	db().prepare('INSERT OR REPLACE INTO action_state (site_id, key, state, until, updated_at) VALUES (?,?,?,?,?)').run(siteId, key, state, until, Date.now());
	// Done: keep the baseline, so the outcome can be measured 28 days on (src/lib/server/outcomes.ts). A failure must not stop the mark.
	if (state === 'done') {
		try {
			const site = ctx?.sites ? ctx.sites.get(siteId) : allSites({ includeHidden: true }).find((s) => s.id === siteId);
			let list = site ? ctx?.items?.get(site.id) : undefined;
			if (site && !list) {
				list = actionsFor(site);
				ctx?.items?.set(site.id, list);
			}
			const found = list?.find((a) => a.key === key);
			const name = label?.trim().slice(0, 300) || null;
			const item = found ?? (name ? { type: typeOfKey(key) as ActionItem['type'], title: name, impact: null, confidence: null } : undefined);
			if (site) recordDone(site, key, item, Date.now(), !!found);
			if (site) testFromDone(site, key, item?.title);
		} catch {
			/* the outcome and the test are a bonus; the mark itself has been saved */
		}
	}
}

/** Note fixable findings fixed without Done, and measure the done findings whose 28 days after are now in the data, for every site (the scheduler, a few times a day). */
export function evaluateAllOutcomes(): number {
	let n = 0;
	for (const s of allSites()) {
		try {
			const list = actionsFor(s);
			const marked = new Set([...actionStates(s.id)].filter(([, st]) => st.state === 'done' || st.state === 'snoozed').map(([k]) => k));
			// an empty list is more likely missing data than every finding fixed at once: nothing is counted as resolved then
			if (list.length) trackResolved(s, list, marked);
			n += evaluateOutcomes(s, new Set(list.map((a) => a.key)));
		} catch {
			/* one site's failure must not stop the others */
		}
	}
	return n;
}

export interface QueueView { open: ActionItem[]; hidden: (ActionItem & { status: ActionStatus; until: number })[] }

/** The queue as a person sees it: open items in rank order, and separately what is done or snoozed (restorable). */
export function queueFor(site: Site, days = 28): QueueView {
	const states = actionStates(site.id);
	const weights = learnedWeights();
	const open: ActionItem[] = [];
	const hidden: QueueView['hidden'] = [];
	for (const a of actionsFor(site, days)) {
		const st = states.get(a.key);
		const status = statusOf(st);
		if (status === 'open') open.push(a);
		else hidden.push({ ...a, status, until: st!.until });
	}
	return { open: Object.keys(weights).length ? rankActions(open, weights) : open, hidden };
}

/** Across every visible site: blocking first, then by score; each item carries its site's name. */
/** `sites` limits the queue to those sites (an API key's scope): the limit is applied after the filter, never before it. */
export function portfolioQueue(limit = 40, days = 28, sites: Site[] = allSites()) {
	return portfolioView(limit, days, sites).open;
}

/** The cross-site queue and, from the same pass, what is done or snoozed on every site (newest first), each with its site's name. */
export function portfolioView(limit = 40, days = 28, sites: Site[] = allSites()) {
	const items: (ActionItem & { site: string })[] = [];
	const hidden: (QueueView['hidden'][number] & { site: string })[] = [];
	for (const s of sites.filter((x) => !['siteUnverifiedUser', 'none'].includes(x.permission))) {
		try {
			const q = queueFor(s, days);
			for (const a of q.open) items.push({ ...a, site: displayName(s.site_url) });
			for (const a of q.hidden) hidden.push({ ...a, site: displayName(s.site_url) });
		} catch {
			/* one broken site must not hide the others */
		}
	}
	return { open: rankActions(items, learnedWeights()).slice(0, limit), hidden: hidden.sort((a, b) => b.until - a.until) };
}

/** The most findings one bulk request may change. */
export const BULK_MAX = 200;
/** "siteId:key" pairs from a bulk form (a key may itself contain colons); anything malformed is dropped. */
export function parsePicked(values: unknown[]): { siteId: number; key: string }[] {
	const out: { siteId: number; key: string }[] = [];
	for (const v of values.slice(0, BULK_MAX)) {
		const m = /^(\d+):(.+)$/s.exec(String(v));
		if (m) out.push({ siteId: Number(m[1]), key: m[2] });
	}
	return out;
}
/**
 * Mark several findings at once (the Actions pages' bulk bar), each exactly as its own Done, Snooze or Restore button would. Items on
 * a site that does not exist or is outside `siteIds` (a person limited to some sites) are skipped. Returns how many were set.
 */
export function setActionStates(items: { siteId: number; key: string }[], state: 'done' | 'snoozed' | 'open', siteIds: number[] | null = null): number {
	const sites = new Map(allSites({ includeHidden: true }).map((s) => [s.id, s as Site]));
	const ctx: StateContext = { sites, items: new Map() };
	let n = 0;
	for (const it of items.slice(0, BULK_MAX)) {
		if (!sites.has(it.siteId) || (siteIds && !siteIds.includes(it.siteId))) continue;
		setActionState(it.siteId, it.key, state, null, ctx);
		n++;
	}
	return n;
}
