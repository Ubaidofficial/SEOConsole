import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/** The fifth page sweep's third part: numbers that counted the wrong days, the wrong rows or too small a base, and lists that said too little. */
const { db, openDb } = await import('../src/lib/server/db');
const { addDays, pacificToday } = await import('../src/lib/server/dates');
const { getSite } = await import('../src/lib/server/clients');
const { setLink } = await import('../src/lib/server/links');
const { keyEventsReport, trafficSourcesReport, trendsReport } = await import('../src/lib/server/insights');
const { ga4WindowEnd, pullGa4Periods } = await import('../src/lib/server/channels');
const { hiddenReport } = await import('../src/lib/server/hidden');
const { siteCards } = await import('../src/lib/server/queries');
const { portfolioStriking } = await import('../src/lib/server/portfolio');
const { hiddenGems } = await import('../src/lib/hidden');
const { fitCtrCurve } = await import('../src/lib/analytics');
const { deliverAlerts } = await import('../src/lib/server/alerts');
const { droppedAsTold } = await import('../src/lib/server/inspect');
const { mergePages } = await import('../src/lib/pageinsights');
const { POST: waitlist } = await import('../src/routes/api/waitlist/+server');

beforeEach(() => {
	process.env.SCHEDULER = '0';
	delete process.env.DEMO_MODE;
	globalThis.__openSiteConsoleDb = openDb(':memory:');
});

const TODAY = pacificToday();
const END = addDays(TODAY, -2);
function site(url = 'https://example.com/', permission = 'siteOwner'): number {
	db().prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (1, 'sub', 'a@example.com', 0)").run();
	return Number(db().prepare('INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, created_at) VALUES (1, ?, ?, ?, ?, 1, 0)').run(url, permission, END, addDays(END, -400)).lastInsertRowid);
}
function row(id: number, ago: number, query: string, page: string, clicks: number, impressions: number, position: number) {
	const date = addDays(END, -ago);
	db().prepare("INSERT OR REPLACE INTO sa_rows (site_id, date, query, page, country, device, clicks, impressions, position) VALUES (?,?,?,?,'usa','MOBILE',?,?,?)").run(id, date, query, page, clicks, impressions, position);
	db().prepare('INSERT INTO site_daily (site_id, date, clicks, impressions, position) VALUES (?,?,?,?,?) ON CONFLICT (site_id, date) DO UPDATE SET clicks = clicks + excluded.clicks, impressions = impressions + excluded.impressions').run(id, date, clicks, impressions, position);
}
const ga4 = (id: number) => setLink(id, 'ga4', { accountId: 1, externalId: 'properties/1', label: 'p' });

describe('GA4 windows', () => {
	it('whole-window reports end on the newest complete day, not on today', async () => {
		const id = site();
		const asked: [string, string][] = [];
		const src = { usersByChannel: async (_p: string, s: string, e: string) => (asked.push([s, e]), []), landing: async () => [], aiTraffic: async () => [] };
		await pullGa4Periods(id, 'properties/1', src as never, TODAY);
		expect(asked.length).toBeGreaterThan(0);
		expect(asked.every(([, e]) => e === addDays(TODAY, -1))).toBe(true);
		// daily data a few days behind: the window ends where it does
		db().prepare("INSERT INTO ga4_daily VALUES (?, ?, 'Organic Search', 5, 3, 4, 0, 6)").run(id, addDays(TODAY, -4));
		expect(ga4WindowEnd(id, TODAY)).toBe(addDays(TODAY, -4));
		expect((db().prepare('SELECT ga4_periods_end e FROM sites WHERE id = ?').get(id) as { e: string }).e).toBe(addDays(TODAY, -1));
	});
	it('key events have no "before" when the window before is not stored, and no change below 10 events', () => {
		const id = site();
		ga4(id);
		const put = db().prepare('INSERT INTO ga4_event_daily VALUES (?, ?, ?, ?, ?)');
		for (let i = 1; i <= 7; i++) {
			db().prepare("INSERT INTO ga4_daily VALUES (?, ?, 'Organic Search', 5, 3, 4, 1, 6)").run(id, addDays(TODAY, -i));
			put.run(id, addDays(TODAY, -i), 'purchase', 3, 3);
		}
		// today, still being counted, is left out of the window
		db().prepare("INSERT INTO ga4_daily VALUES (?, ?, 'Organic Search', 1, 1, 1, 0, 1)").run(id, TODAY);
		const r = keyEventsReport(getSite(id)!, 7) as { status: string; window: { end: string }; events: { prevKeyEvents: number | null; keyEventsDelta: number | null }[] };
		expect(r.window.end).toBe(addDays(TODAY, -1));
		expect(r.events[0].prevKeyEvents).toBeNull();
		expect(r.events[0].keyEventsDelta).toBeNull();
		put.run(id, addDays(TODAY, -14), 'purchase', 4, 4); // a few events on the first day of the week before: stored, too few for a percentage
		const again = keyEventsReport(getSite(id)!, 7) as { events: { prevKeyEvents: number | null; keyEventsDelta: number | null }[] };
		expect(again.events[0].prevKeyEvents).toBe(4);
		expect(again.events[0].keyEventsDelta).toBeNull();
	});
	it('a traffic source with 2 sessions before shows no "+350%"', () => {
		const id = site();
		ga4(id);
		db().prepare('UPDATE sites SET ga4_sources_on = ? WHERE id = ?').run(TODAY, id);
		const win = db().prepare('INSERT INTO ga4_source_windows (site_id, days, which, start_date, end_date, rows) VALUES (?, 28, ?, ?, ?, 1)');
		win.run(id, 'now', addDays(END, -27), END);
		win.run(id, 'prev', addDays(END, -55), addDays(END, -28));
		const put = db().prepare("INSERT INTO ga4_sources VALUES (?, 28, ?, 'blog.example.org', 'referral', 'Referral', ?, 0, 0)");
		put.run(id, 'now', 9);
		put.run(id, 'prev', 2);
		const r = trafficSourcesReport(getSite(id)!, 28) as { rows: { prevSessions: number | null; sessionsDelta: number | null }[] };
		expect(r.rows[0].prevSessions).toBe(2);
		expect(r.rows[0].sessionsDelta).toBeNull();
	});
});

describe('which sites are counted', () => {
	it('an unverified Domain property does not hide the URL-prefix property under it', () => {
		const domain = site('sc-domain:example.com', 'siteUnverifiedUser');
		const prefix = site('https://example.com/');
		const cards = siteCards(28);
		expect(cards.find((c) => c.site.id === prefix)!.coveredBy).toBeNull();
		expect(cards.find((c) => c.site.id === domain)).toBeTruthy();
	});
	it('a key limited to the URL-prefix property still gets its striking searches', () => {
		site('sc-domain:example.com');
		const prefix = site('https://example.com/');
		for (let d = 0; d < 28; d++) row(prefix, d, 'blue widgets', 'https://example.com/w', 1, 60, 8);
		expect(portfolioStriking(28).some((r) => r.siteId === prefix)).toBe(false); // covered when the Domain property is counted
		expect(portfolioStriking(28, [prefix]).some((r) => r.siteId === prefix)).toBe(true);
	});
});

describe('Opportunities sources', () => {
	it('GA4 connected but not read for this period length says so, instead of "connect GA4"', () => {
		const id = site();
		ga4(id);
		expect(hiddenReport(getSite(id)!, 14).sources.ga4).toBe('not-for-period');
		expect(hiddenReport(getSite(id)!, 28).sources.ga4).toBe('no-data');
	});
});

describe('Trends', () => {
	it('counts every new query and mover, not just the rows it lists', () => {
		const id = site();
		for (let i = 0; i < 60; i++) for (let d = 0; d < 28; d++) row(id, d, `new query ${i}`, 'https://example.com/', d % 7 === 0 ? 1 : 0, 20, 9);
		for (let d = 28; d < 56; d++) row(id, d, 'old', 'https://example.com/', 1, 20, 9);
		const t = trendsReport(getSite(id)!, 28, 10);
		expect(t.newQueries).toHaveLength(10);
		expect(t.totals.added.n).toBe(60);
	});
});

describe('hidden gems', () => {
	it('carry the Google URL, so Done and the outcome match the page', () => {
		const ga = [{ page: '/gem', sessions: 200, engagedSessions: 180, keyEvents: 30 }, { page: '/other', sessions: 400, engagedSessions: 100, keyEvents: 4 }];
		const google = [{ url: 'https://www.example.com/gem', clicks: 10, impressions: 2000, position: 8 }];
		const curve = fitCtrCurve([]);
		const [g] = hiddenGems(ga, google, curve);
		expect(g.page).toBe('/gem');
		expect(g.url).toBe('https://www.example.com/gem');
	});
});

describe('alert delivery', () => {
	it('two runs at once post an alert once', async () => {
		const id = site();
		db().prepare("UPDATE sites SET alert_webhook = 'https://hooks.slack.com/services/T/B/x' WHERE id = ?").run(id);
		db().prepare("INSERT INTO alert_events (site_id, kind, title, opened_at, updated_at) VALUES (?, 'clicks_drop', 'Clicks falling', ?, ?)").run(id, Date.now(), Date.now());
		let posts = 0;
		const slow = (async () => {
			posts++;
			await new Promise((r) => setTimeout(r, 20));
			return new Response('ok');
		}) as typeof fetch;
		await Promise.all([deliverAlerts(slow), deliverAlerts(slow)]);
		expect(posts).toBe(1);
		expect((db().prepare('SELECT delivery d FROM alert_events').get() as { d: string }).d).toBe('sent');
	});
});

describe('pages Google dropped as told', () => {
	it('a 404 or a noindex is recognised; a soft 404 is not', () => {
		const id = site();
		const put = db().prepare('INSERT INTO url_inspections (site_id, url, fetched_at, result) VALUES (?,?,?,?)');
		put.run(id, 'https://example.com/gone', Date.now(), JSON.stringify({ indexStatusResult: { verdict: 'FAIL', coverageState: 'Not found (404)', pageFetchState: 'NOT_FOUND' } }));
		put.run(id, 'https://example.com/hidden', Date.now(), JSON.stringify({ indexStatusResult: { verdict: 'FAIL', coverageState: "Excluded by 'noindex' tag", indexingState: 'BLOCKED_BY_META_TAG' } }));
		put.run(id, 'https://example.com/thin', Date.now(), JSON.stringify({ indexStatusResult: { verdict: 'FAIL', coverageState: 'Soft 404', pageFetchState: 'SOFT_404' } }));
		const m = droppedAsTold(id, ['https://example.com/gone', 'https://example.com/hidden', 'https://example.com/thin']);
		expect([...m]).toEqual([
			['https://example.com/gone', '404'],
			['https://example.com/hidden', 'noindex']
		]);
	});
});

describe('Pages tab changes', () => {
	it('need a real base: 2 sessions becoming 9 is not "+350%", and 3 impressions becoming 30 is not "+900%"', () => {
		const [r] = mergePages(
			{
				google: [{ url: 'https://example.com/a', clicks: 1, impressions: 30, position: 9 }],
				googlePrev: [{ url: 'https://example.com/a', clicks: 0, impressions: 3, position: 20 }],
				bing: null,
				bingPrev: null,
				ga4: [{ page: '/a', sessions: 9, engagedSessions: 5, keyEvents: 1 }],
				ga4Prev: [{ page: '/a', sessions: 2, engagedSessions: 1, keyEvents: 0 }],
				ai: null,
				aiPrev: null,
				clarity: null
			},
			(p) => `https://example.com${p}`
		);
		expect(r.gImprD).toBeNull();
		expect(r.aSessionsD).toBeNull();
	});
});

describe('waitlist', () => {
	it('a broken Referer does not turn a signup into a server error', async () => {
		const res = await waitlist({ request: new Request('http://x/api/waitlist', { method: 'POST', headers: { 'content-type': 'application/json', referer: 'not a url' }, body: JSON.stringify({ email: 'new@example.com' }) }), getClientAddress: () => '203.0.113.9' } as never);
		expect(res.status).toBe(200);
	});
	it('a forged X-Forwarded-For does not reset the rate limit', async () => {
		const send = (n: number) => waitlist({ request: new Request('http://x/api/waitlist', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${n}` }, body: JSON.stringify({ email: `p${n}@example.com` }) }), getClientAddress: () => '203.0.113.50' } as never);
		const codes: number[] = [];
		for (let n = 0; n < 30; n++) codes.push((await send(n)).status);
		expect(codes).toContain(429);
	});
});

describe('page wiring', () => {
	const src = (p: string) => readFileSync(p, 'utf8');
	it('links keep the period and the list they came from', () => {
		expect(src('src/routes/sites/[id]/queries/+page.svelte')).toMatch(/&period=\$\{data\.days\}/);
		expect(src('src/routes/sites/[id]/queries/+page.svelte')).toMatch(/href="rank\?\{periodQuery\(page\.url, data\.days\)\}"/);
		expect(src('src/lib/server/quickwins.ts')).toMatch(/tabQuery: 'qf=questions'/);
		expect(src('src/routes/sites/[id]/trends/+page.svelte')).toMatch(/\/pages\?\{periodQuery\(page\.url, data\.days\)\}&q=/);
	});
	it('messages say what really happened', () => {
		expect(src('src/routes/connect/+page.server.ts')).toMatch(/A sync for this is already running/);
		expect(src('src/routes/sites/[id]/queries/+page.svelte')).toMatch(/No search had 5 or more clicks in the period before/);
		expect(src('src/routes/sites/[id]/pages/+page.svelte')).toMatch(/No page had enough Google clicks in the period before/);
	});
});
