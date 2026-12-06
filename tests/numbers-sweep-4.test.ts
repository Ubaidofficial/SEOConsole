import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { db, openDb } from '../src/lib/server/db';
import { addDays, pacificToday } from '../src/lib/server/dates';
import { getSite } from '../src/lib/server/clients';
import { portfolioTotals, siteCards, siteEnd, strikingQueries } from '../src/lib/server/queries';
import { filteredQueries } from '../src/lib/server/queryfilter';
import { computeDecay } from '../src/lib/analytics';
import { groupPages } from '../src/lib/groups';
import { mergePages } from '../src/lib/pageinsights';
import { mayOverlap, pagesListed } from '../src/lib/sitemapcount';
import { indexingApiUsed } from '../src/lib/server/indexingapi';
import { evaluateOutcomes, recordDone, typeOfKey } from '../src/lib/server/outcomes';
import { requestQueue } from '../src/lib/server/requestindex';
import { load as compareLoad } from '../src/routes/portfolio/compare/+page.server';

/** The fourth page sweep's number fixes: full days only, one row per search, one row per page, and counts that mean what they say. */
beforeEach(() => {
	process.env.SCHEDULER = '0';
	globalThis.__openSiteConsoleDb = openDb(':memory:');
});

const END = '2026-11-15';
function site(opts: { host?: string; url?: string; through?: string; permission?: string } = {}): number {
	const d = db();
	d.prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (1, 'sub', 'a@example.com', 0)").run();
	return Number(d.prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, brand_terms, created_at) VALUES (1, ?, ?, ?, ?, 1, 'acme', 0)").run(opts.url ?? `https://${opts.host ?? 'example.com'}/`, opts.permission ?? 'siteOwner', opts.through ?? END, addDays(opts.through ?? END, -119)).lastInsertRowid);
}
/** [query, page, clicks per day, impressions per day, position] on each day from `from` to `to` days before `end`. */
function rows(id: number, list: [string, string, number, number, number][], from: number, to: number, end = END) {
	const ins = db().prepare("INSERT OR REPLACE INTO sa_rows (site_id, date, query, page, country, device, clicks, impressions, position) VALUES (?,?,?,?,'usa','MOBILE',?,?,?)");
	const day = db().prepare('INSERT OR REPLACE INTO site_daily (site_id, date, clicks, impressions, position) VALUES (?,?,?,?,5)');
	for (let i = from; i <= to; i++) {
		let c = 0;
		for (const [q, p, n, imp, pos] of list) (ins.run(id, addDays(end, -i), q, p, n, imp, pos), (c += n));
		day.run(id, addDays(end, -i), c, c * 10);
	}
}

describe('periods end on a whole day', () => {
	it('never on today, which Search Console is still counting', () => {
		const today = pacificToday();
		expect(siteEnd({ id: 1, synced_through: today })).toBe(addDays(today, -1));
		expect(siteEnd({ id: 1, synced_through: addDays(today, -3) })).toBe(addDays(today, -3));
	});
});

describe('striking distance', () => {
	it('reads a search from the page that ranks for it, not from every page added up', () => {
		const id = site();
		rows(id, [['garden shears', 'https://example.com/shears', 3, 100, 2], ['garden shears', 'https://example.com/blog/tools', 0, 100, 18], ['pruning saw', 'https://example.com/saw', 1, 80, 9]], 0, 27);
		const s = strikingQueries(id, addDays(END, -27), END);
		const shears = s.find((r) => r.query === 'garden shears')!;
		expect(shears).toMatchObject({ topPage: 'https://example.com/shears', impressions: 2800, clicks: 84 });
		expect(shears.position).toBeCloseTo(2);
		expect(s.find((r) => r.query === 'pruning saw')).toMatchObject({ topPage: 'https://example.com/saw' });
	});
});

describe('decay', () => {
	it('adds up the URL variants of one page before calling it a loss', () => {
		const prev = [{ page: 'https://example.com/shoes', clicks: 200, impressions: 2000, position: 4 }];
		const now = [
			{ page: 'https://example.com/shoes', clicks: 190, impressions: 1900, position: 4 },
			{ page: 'https://example.com/shoes?srsltid=abc', clicks: 3, impressions: 30, position: 4 }
		];
		expect(computeDecay(now, prev, 0, null)).toEqual([]);
		expect(computeDecay([now[1]], prev, 0, null).map((r) => r.lostClicks)).toEqual([197]);
	});
});

describe('sitemaps', () => {
	it('count pages only, and say when an index may count them twice', () => {
		expect(pagesListed({ contents: [{ type: 'web', submitted: '100' }, { type: 'image', submitted: '300' }] })).toBe(100);
		expect(mayOverlap([{ isSitemapsIndex: true }, { isSitemapsIndex: false }])).toBe(true);
		expect(mayOverlap([{ isSitemapsIndex: true }])).toBe(false);
	});
});

describe('Queries', () => {
	const ev = (id: number, q: string) => new URL(`http://x/sites/${id}/queries${q}`);
	it("keeps the Overview's impressions floor, and names searches that fell to zero", () => {
		const id = site();
		rows(id, [['big', 'https://example.com/', 10, 100, 2], ['tiny', 'https://example.com/t', 0, 1, 2]], 0, 27);
		rows(id, [['big', 'https://example.com/', 10, 100, 2], ['vanished', 'https://example.com/v', 2, 20, 3]], 28, 55);
		const s = getSite(id)!;
		expect(filteredQueries(s, ev(id, '?pos=top3'), 28).all.map((r) => r.query).sort()).toEqual(['big', 'tiny']);
		expect(filteredQueries(s, ev(id, '?pos=top3&minimp=100'), 28).all.map((r) => r.query)).toEqual(['big']);
		expect(filteredQueries(s, ev(id, ''), 28).gone).toEqual([{ query: 'vanished', prevClicks: 56, branded: false }]);
		expect(filteredQueries(s, ev(id, '?re=big'), 28).gone).toEqual([]);
	});
});

describe('Pages and groups', () => {
	it('a page gone from Google is a fall to zero, and a change needs 5 clicks before', () => {
		const vol = (url: string, clicks: number) => ({ url, clicks, impressions: clicks * 10, position: 5 });
		const out = mergePages({ google: [vol('https://example.com/a', 1)], googlePrev: [vol('https://example.com/a', 2), vol('https://example.com/gone', 40)], bing: null, bingPrev: null, ga4: null, ga4Prev: null, ai: null, aiPrev: null, clarity: null, all: null, allPrev: null, views: null, viewsPrev: null, titles: null }, (p) => 'https://example.com' + p);
		expect(out.find((r) => r.path === '/a')).toMatchObject({ gClicks: 1, gClicksD: null, gPrevClicks: 2 });
		expect(out.find((r) => r.path === '/gone')).toMatchObject({ gClicks: 0, gClicksD: -1, gPrevClicks: 40 });
	});
	it('a folder with a handful of clicks shows no change', () => {
		const p = (page: string, clicks: number) => ({ page, clicks, impressions: clicks * 10, position: 5 });
		const g = groupPages([p('https://example.com/blog/a', 1), p('https://example.com/shop/a', 600)], [p('https://example.com/blog/a', 2), p('https://example.com/shop/a', 1000)]);
		expect(Object.fromEntries(g.map((x) => [x.key, x.deltaPct]))).toEqual({ '/blog/': null, '/shop/': -0.4 });
	});
});

describe('Compare sites', () => {
	it('uses the days every chosen site has, and weekly averages for the change', async () => {
		const a = site({ through: END }), b = site({ host: 'b.example', through: addDays(END, -2) });
		rows(a, [['x', 'https://example.com/', 10, 100, 3]], 0, 40);
		rows(b, [['y', 'https://b.example/', 10, 100, 3]], 0, 40, addDays(END, -2));
		const r = (await compareLoad({ url: new URL(`http://x/portfolio/compare?s=${a}&s=${b}&days=28&mode=actual&smooth=0`) } as never)) as { chart: { xs: string[]; series: { total: number; change: number | null }[] } };
		expect(r.chart.xs.at(-1)).toBe(addDays(END, -2));
		expect(r.chart.series.map((s) => s.total)).toEqual([280, 280]);
		expect(r.chart.series.map((s) => s.change)).toEqual([0, 0]);
	});
});

describe('quotas and counts', () => {
	it('the Indexing API quota is shared by every site, on the Pacific day', () => {
		const now = Date.now();
		db().prepare('INSERT INTO kv (key, value) VALUES (?, ?)').run(`indexingapi:project:${pacificToday(new Date(now))}`, '7');
		expect(indexingApiUsed(1, now)).toBe(7);
		expect(indexingApiUsed(2, now)).toBe(7);
	});
	it("Request's recent list holds the last 14 days only", () => {
		const id = site();
		const now = Date.now();
		const ins = db().prepare("INSERT INTO index_requests (site_id, url, status, tier, reason, built_at, acted_at) VALUES (?, ?, 'requested', 0, 'x', ?, ?)");
		ins.run(id, 'https://example.com/new', now, now - 86_400_000);
		ins.run(id, 'https://example.com/old', now, now - 30 * 86_400_000);
		expect(requestQueue(id, now).recent.map((r) => r.url)).toEqual(['https://example.com/new']);
	});
	it('overlapping and unverified properties are counted apart', () => {
		site({ url: 'sc-domain:example.com' });
		site({ url: 'https://example.com/' });
		site({ url: 'https://new.example/', permission: 'siteUnverifiedUser' });
		const t = portfolioTotals(siteCards(28));
		expect(t).toMatchObject({ sites: 3, duplicates: 1, unverified: 1, counted: 1 });
	});
});

describe('outcomes of findings marked done on their own pages', () => {
	it('are stored under the real type, and not called resolved by a queue that never held them', () => {
		expect(['ctr:a|b', 'cannibal:a', 'links:x', 'hidden:edge:x', 'hidden:gem:x', 'robots-error:x', 'decay:x'].map(typeOfKey)).toEqual(['ctr-gap', 'cannibalization', 'internal-link', 'page-edge', 'gem', 'robots', 'decay']);
		const id = site({ through: END });
		rows(id, [['x', 'https://example.com/p', 5, 50, 3]], 0, 60);
		recordDone({ id, synced_through: addDays(END, -40) }, 'decay:example.com/p', undefined, Date.now(), false);
		evaluateOutcomes({ id, synced_through: END }, new Set());
		expect(db().prepare('SELECT type, still_detected FROM action_outcomes').get()).toEqual({ type: 'decay', still_detected: null });
	});
});

describe('page wiring', () => {
	const src = (p: string) => readFileSync(p, 'utf8');
	it('the All-sites chart ends on the day every site has', () => {
		expect(src('src/routes/+page.server.ts')).toMatch(/const fresh = sites\.filter/);
	});
	it('the digest adds up each site once', () => {
		expect(src('src/lib/server/digest.ts')).toMatch(/buildDigest\(sites: SiteRow\[\] = digestSites\(\)/);
	});
	it('Bing and GA4 tabs use their own newest days and print them', () => {
		expect(src('src/routes/sites/[id]/bing/+page.server.ts')).toMatch(/bingPeriod\(site, days, range\.b\)/);
		expect(src('src/routes/sites/[id]/analytics/+page.server.ts')).toMatch(/makePeriod\(newest, days\)/);
		expect(src('src/routes/sites/[id]/bing/+page.server.ts')).toMatch(/click_pos \* clicks/);
	});
	it("Overview's plan is the Actions tab's queue", () => {
		const o = src('src/routes/sites/[id]/+page.server.ts');
		expect(o).toMatch(/const queue = queueFor\(site\);/);
		expect(o).toMatch(/plan: planFrom\(queue\)/);
	});
	it('headline counts leave out done rows', () => {
		expect(src('src/routes/sites/[id]/links/+page.server.ts')).toMatch(/suggestions: groups\.reduce/);
		expect(src('src/routes/sites/[id]/opportunities/+page.svelte')).toMatch(/\{fmtInt\(t\.open\)\} <span class="text-xs font-normal text-muted-foreground">open/);
	});
});
