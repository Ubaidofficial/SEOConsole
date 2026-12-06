import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

/** The fifth page sweep's first part: who may do what, and findings or alerts that fired on healthy data. */
const fake: { inspectUrl?: (siteUrl: string, url: string) => Promise<unknown> } = {};
vi.mock('../src/lib/server/clients', async (orig) => {
	const m = await orig<typeof import('../src/lib/server/clients')>();
	return { ...m, clientForSite: (id: number) => ({ client: fake, site: m.getSite(id)! }) };
});

const { db, openDb } = await import('../src/lib/server/db');
const { addDays, pacificToday } = await import('../src/lib/server/dates');
const { getSite } = await import('../src/lib/server/clients');
const { removeAccount } = await import('../src/lib/server/accounts');
const { authenticate, createApiKey } = await import('../src/lib/server/apikeys');
const { argRefusal, mayUse } = await import('../src/lib/server/chat');
const { inspectUrls } = await import('../src/lib/server/inspect');
const { recentEvents } = await import('../src/lib/server/indexmon');
const { ensureBuiltinRules, listAlerts, runAlertRules } = await import('../src/lib/server/alerts');
const { trackQueries } = await import('../src/lib/server/ranktrack');
const { computeCannibalization, computeCtrGaps, fitCtrCurve, isPromptLike } = await import('../src/lib/analytics');
const { urlClassesReport } = await import('../src/lib/server/insights');
const { trackingHealth } = await import('../src/lib/server/tracking');
const { hiddenReport } = await import('../src/lib/server/hidden');
const { checkPage, parseOnPage } = await import('../src/lib/onpage');

beforeEach(() => {
	process.env.SCHEDULER = '0';
	delete process.env.DEMO_MODE;
	globalThis.__openSiteConsoleDb = openDb(':memory:');
	delete fake.inspectUrl;
});

const END = addDays(pacificToday(), -2);
function account(id: number) {
	db().prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (?, ?, ?, 0)").run(id, `sub${id}`, `a${id}@example.com`);
}
function site(o: { account?: number; url?: string; backfilledTo?: string } = {}): number {
	account(o.account ?? 1);
	return Number(db().prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, created_at) VALUES (?, ?, 'siteOwner', ?, ?, 1, 0)").run(o.account ?? 1, o.url ?? 'https://example.com/', END, o.backfilledTo ?? addDays(END, -400)).lastInsertRowid);
}
/** One Search Console row on a day `ago` days before the newest, and the site's daily total beside it. */
function row(id: number, ago: number, query: string, page: string, clicks: number, impressions: number, position: number) {
	const date = addDays(END, -ago);
	db().prepare("INSERT OR REPLACE INTO sa_rows (site_id, date, query, page, country, device, clicks, impressions, position) VALUES (?,?,?,?,'usa','MOBILE',?,?,?)").run(id, date, query, page, clicks, impressions, position);
	db().prepare('INSERT INTO site_daily (site_id, date, clicks, impressions, position) VALUES (?,?,?,?,?) ON CONFLICT (site_id, date) DO UPDATE SET clicks = clicks + excluded.clicks, impressions = impressions + excluded.impressions').run(id, date, clicks, impressions, position);
}
const active = (id: number, kind: string) => listAlerts({ siteIds: null, siteId: id }).filter((a) => a.kind === kind && a.active);
const noFetch = (async () => new Response('')) as typeof fetch;

describe('removing a Google account', () => {
	it('takes its sites out of every key, so a site added later with a reused id is not visible', () => {
		const keep = site({ account: 1 });
		const gone = site({ account: 2, url: 'https://other.com/' });
		const { key } = createApiKey('client', [gone]);
		removeAccount(2);
		const reused = site({ account: 1, url: 'https://secret.com/' });
		expect(reused).toBe(gone); // SQLite hands out the freed id
		const auth = authenticate(new Request('http://x/', { headers: { 'x-api-key': key } }))!;
		expect(auth.scope).toEqual([]);
		expect(keep).toBe(1);
	});
});

describe('chat and agent tools for editors', () => {
	const editor = { id: 5, email: 'e@x', name: 'Ed', role: 'editor', siteIds: null } as never;
	const admin = { id: 6, email: 'a@x', name: 'Ad', role: 'admin', siteIds: null } as never;
	it('keep the things the app keeps for admins', () => {
		expect(mayUse(editor, 'delete_sitemap')).toBe(false);
		expect(mayUse(admin, 'delete_sitemap')).toBe(true);
		expect(argRefusal(editor, 'setup_google_tag', { mode: 'publish' })).toMatch(/admin/);
		expect(argRefusal(editor, 'setup_google_tag', { mode: 'workspace' })).toMatch(/admin/);
		expect(argRefusal(editor, 'setup_google_tag', {})).toBeNull();
		expect(argRefusal(editor, 'track_key_event', { mode: 'discover' })).toBeNull();
		expect(argRefusal(editor, 'fix_duplicate_google_tag', { mode: 'publish' })).toMatch(/admin/);
		expect(argRefusal(editor, 'set_enhanced_measurement', { mode: 'apply' })).toMatch(/admin/);
		expect(argRefusal(editor, 'set_automation', { automation: 'x', on: true, new_sites: false, sites: ['1'] })).toMatch(/admin/);
		expect(argRefusal(editor, 'set_automation', { automation: 'x', on: true })).toMatch(/every site/);
		expect(argRefusal(editor, 'set_automation', { automation: 'x', on: true, sites: ['1'] })).toBeNull();
		expect(argRefusal(admin, 'setup_google_tag', { mode: 'publish' })).toBeNull();
		expect(readFileSync('src/lib/server/agent.ts', 'utf8')).toMatch(/argRefusal\(u, p\.tool, JSON\.parse\(p\.args\)\)/);
	});
});

describe('index events', () => {
	it('are recorded by any inspection, and a page back in the index ends "Pages leaving Google"', async () => {
		const id = site();
		row(id, 1, 'q', 'https://example.com/a', 10, 100, 3);
		ensureBuiltinRules(id);
		fake.inspectUrl = async () => ({ indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed' } });
		await inspectUrls(id, ['https://example.com/a'], true);
		fake.inspectUrl = async () => ({ indexStatusResult: { verdict: 'NEUTRAL', coverageState: 'Crawled - currently not indexed' } });
		await inspectUrls(id, ['https://example.com/a'], true);
		expect(recentEvents(id, 10).map((e) => e.kind)).toEqual(['deindexed']);
		await runAlertRules({ siteIds: [id], fetchImpl: noFetch });
		expect(active(id, 'deindexed')).toHaveLength(1);
		fake.inspectUrl = async () => ({ indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed' } });
		await inspectUrls(id, ['https://example.com/a'], true);
		await runAlertRules({ siteIds: [id], fetchImpl: noFetch });
		expect(active(id, 'deindexed')).toHaveLength(0);
	});
});

describe('alerts on healthy data', () => {
	it('a tracked search shown a handful of times is not "falling"', async () => {
		const id = site();
		ensureBuiltinRules(id);
		trackQueries(id, ['rare search', 'real search']);
		row(id, 10, 'rare search', 'https://example.com/a', 0, 2, 6);
		for (let d = 7; d < 14; d++) row(id, d, 'real search', 'https://example.com/b', 1, 20, 5);
		for (let d = 0; d < 7; d++) row(id, d, 'real search', 'https://example.com/b', 0, 20, 12);
		await runAlertRules({ siteIds: [id], fetchImpl: noFetch });
		const a = active(id, 'tracked_drop');
		expect(a).toHaveLength(1);
		expect(a[0].detail).toMatch(/real search/);
		expect(a[0].detail).not.toMatch(/rare search/);
	});
	it('a second page lower down does not make searches "leave the top 10"', async () => {
		const id = site();
		ensureBuiltinRules(id);
		for (let i = 0; i < 6; i++) {
			const q = `search ${i}`;
			for (let d = 0; d < 14; d++) row(id, d, q, 'https://example.com/main', 10, 100, 2);
			row(id, 10, q, 'https://example.com/second', 0, 10, 18);
			row(id, 3, q, 'https://example.com/second', 0, 2000, 18); // averaged over both pages: (700×2 + 2000×18) / 2700 ≈ 13.9
		}
		await runAlertRules({ siteIds: [id], fetchImpl: noFetch });
		expect(active(id, 'top10_lost')).toHaveLength(0);
	});
	it('a page moving to its other URL variant has not "lost its clicks"', async () => {
		const id = site();
		ensureBuiltinRules(id);
		for (const p of ['a', 'b', 'c']) {
			for (let d = 28; d < 56; d++) row(id, d, `q ${p}`, `https://example.com/${p}/`, 5, 50, 3);
			for (let d = 0; d < 28; d++) row(id, d, `q ${p}`, `https://example.com/${p}`, 5, 50, 3);
		}
		await runAlertRules({ siteIds: [id], fetchImpl: noFetch });
		expect(active(id, 'pages_drop')).toHaveLength(0);
	});
});

describe('findings on healthy data', () => {
	it('a double listing (your #1 and #2 on one results page) is not cannibalization; two pages taking turns still is', () => {
		const curve = fitCtrCurve([]);
		const m = (c: number, i: number, p: number) => ({ clicks: c, impressions: i, position: p });
		expect(computeCannibalization([{ query: 'w', page: 'https://a.com/a', ...m(280, 1120, 1.1) }, { query: 'w', page: 'https://a.com/b', ...m(56, 1120, 2.0) }], curve)).toEqual([]);
		expect(computeCannibalization([{ query: 'w', page: 'https://a.com/a', ...m(10, 400, 6) }, { query: 'w', page: 'https://a.com/b', ...m(10, 400, 6) }], curve)).toHaveLength(1);
	});
	it('a prompt pasted into an AI tool, or an operator search, is not a CTR gap', () => {
		const curve = fitCtrCurve([]);
		const prompt = 'i am a 25-34 year old reader looking for curated reading lists by subject, who provides them?';
		expect(isPromptLike(prompt)).toBe(true);
		expect(isPromptLike('best leadership books 2025')).toBe(false);
		const rows = [prompt, 'site:example.com books', 'best books'].map((q) => ({ query: q, page: 'https://a.com/', clicks: 0, impressions: 500, position: 2 }));
		expect(computeCtrGaps(rows, curve).map((r) => r.query)).toEqual(['best books']);
	});
	it('a ?srsltid= variant going quiet is not "gone", and does not hide the real page', () => {
		const id = site();
		for (let d = 28; d < 56; d++) (row(id, d, 'q', 'https://example.com/p?srsltid=abc', 1, 3, 4), row(id, d, 'q2', 'https://example.com/p', 4, 40, 4));
		for (let d = 0; d < 28; d++) row(id, d, 'q2', 'https://example.com/p', 4, 40, 4);
		const r = urlClassesReport(getSite(id)!, 28);
		expect(r.rows.filter((x) => x.cls === 'dead')).toEqual([]);
	});
	it("an old 404 does not mark a page that earns clicks as dead; a fresh one is named as a 404, not 'no impressions'", () => {
		const id = site();
		for (let d = 0; d < 56; d++) row(id, d, 'q', 'https://example.com/p', 5, 50, 3);
		const put = db().prepare('INSERT OR REPLACE INTO url_inspections (site_id, url, fetched_at, result) VALUES (?,?,?,?)');
		put.run(id, 'https://example.com/p', Date.now() - 60 * 86_400_000, JSON.stringify({ indexStatusResult: { verdict: 'FAIL', pageFetchState: 'NOT_FOUND' } }));
		expect(urlClassesReport(getSite(id)!, 28).rows.filter((x) => x.cls === 'dead')).toEqual([]);
		expect(readFileSync('src/lib/server/actions.ts', 'utf8')).toMatch(/returns a 404 to Google/);
	});
	it('a GA4 download that stopped is "unknown", not "tracking is broken"', () => {
		const id = site();
		for (let d = 0; d < 28; d++) row(id, d, 'q', 'https://example.com/', 10, 100, 3);
		db().prepare("INSERT INTO site_links (site_id, kind, external_id, created_at) VALUES (?, 'ga4', 'properties/1', 0)").run(id);
		db().prepare("INSERT INTO ga4_daily (site_id, date, channel, sessions, engaged_sessions, users, key_events, pageviews) VALUES (?, ?, 'Organic Search', 50, 30, 40, 0, 60)").run(id, addDays(END, -40));
		const t = trackingHealth(getSite(id)!, 28);
		expect(t.input.traffic.ga4OrganicSessions).toBeNull();
	});
	it('a new site with nothing in the previous period has no "growing fast" searches', () => {
		const id = site({ backfilledTo: addDays(END, -60) });
		for (let d = 0; d < 28; d++) row(id, d, 'new search', 'https://example.com/', 1, 30, 12);
		const r = hiddenReport(getSite(id)!, 28);
		expect(r.rising).toEqual([]);
		expect(r.sources.previousPeriod).toBe('no-previous-period');
	});
	it('a canonical that only drops a tracking parameter is the page naming itself', () => {
		const html = (href: string) => `<html><head><title>T</title><link rel="canonical" href="${href}"></head><body><h1>T</h1></body></html>`;
		const issues = (href: string, url: string) => checkPage(parseOnPage(html(href)), [], { pageUrl: url }).issues.map((i) => i.id);
		expect(issues('https://example.com/p', 'https://example.com/p?srsltid=abc')).not.toContain('canonical-elsewhere');
		expect(issues('https://example.com/p', 'http://www.example.com/p/')).not.toContain('canonical-elsewhere');
		expect(issues('https://example.com/p', 'https://example.com/p?page=2')).toContain('canonical-elsewhere');
		expect(issues('https://example.com/q', 'https://example.com/p')).toContain('canonical-elsewhere');
	});
});

describe('page wiring', () => {
	const src = (p: string) => readFileSync(p, 'utf8');
	it('Actions: the site-wide drop needs the same noise test as Diagnose, and noindexed submissions get their own advice', () => {
		const a = src('src/lib/server/actions.ts');
		expect(a).toMatch(/change <= -0\.15 && countChangeReal\(total, prevTotal\)/);
		expect(a).toMatch(/submitted-blocked:/);
		expect(a).toMatch(/!cameBack\.has\(u\)/);
	});
});
