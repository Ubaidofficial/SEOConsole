import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { db, openDb } from '../src/lib/server/db';
import { addDays, pacificToday, retentionHorizon } from '../src/lib/server/dates';
import { getSite } from '../src/lib/server/clients';
import { historyCoversPrevious, portfolioTotals, previousGapWhy, siteCards } from '../src/lib/server/queries';
import { ga4 } from '../src/lib/server/dashboard';
import { load as queriesLoad } from '../src/routes/sites/[id]/queries/+page.server';
import { load as segmentsLoad } from '../src/routes/sites/[id]/segments/+page.server';

/** The third page sweep's number fixes: comparisons only against stored data, totals that add up, and honest small changes. */
beforeEach(() => {
	process.env.SCHEDULER = '0';
	globalThis.__openSiteConsoleDb = openDb(':memory:');
});

const END = '2026-11-15';
function site(opts: { from?: string; done?: number; permission?: string; host?: string } = {}): number {
	const d = db();
	d.prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (1, 'sub', 'a@example.com', 0)").run();
	return Number(d.prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, brand_terms, created_at) VALUES (1, ?, ?, ?, ?, ?, 'acme', 0)").run(`https://${opts.host ?? 'example.com'}/`, opts.permission ?? 'siteOwner', END, opts.from ?? addDays(END, -119), opts.done ?? 1).lastInsertRowid);
}
/** [query, clicks per day, device] on each of the days from `from` to `to` days before END. */
function rows(id: number, list: [string, number, string?][], from: number, to: number) {
	const ins = db().prepare("INSERT OR REPLACE INTO sa_rows (site_id, date, query, page, country, device, clicks, impressions, position) VALUES (?,?,?,'https://example.com/','usa',?,?,?,5)");
	const day = db().prepare('INSERT OR REPLACE INTO site_daily (site_id, date, clicks, impressions, position) VALUES (?,?,?,?,5)');
	for (let i = from; i <= to; i++) {
		let c = 0;
		for (const [q, n, dev] of list) (ins.run(id, addDays(END, -i), q, dev ?? 'MOBILE', n, n * 20), (c += n));
		day.run(id, addDays(END, -i), c + 2, (c + 2) * 20); // two clicks a day from searches Google keeps private
	}
}
const ev = (id: number, days: number, search = '') => ({ params: { id: String(id) }, parent: async () => ({ days }), url: new URL(`http://x/sites/${id}/queries${search}`) }) as never;

describe('the period before is compared only when it is really stored', () => {
	it('a finished download still does not reach past the 16 months Google keeps', () => {
		const horizon = retentionHorizon(pacificToday());
		const s = { backfill_done: 1, backfilled_to: horizon };
		expect(historyCoversPrevious(s, addDays(horizon, 30))).toBe(true);
		expect(historyCoversPrevious(s, addDays(horizon, -300))).toBe(false);
		expect(previousGapWhy(s, 480, addDays(horizon, -300))).toMatch(/16 months/);
		expect(previousGapWhy({ backfill_done: 0, backfilled_to: END }, 28, '2026-09-01')).toMatch(/still downloading/);
		expect(previousGapWhy({ backfill_done: 1, backfilled_to: END }, 28, addDays(END, -60))).toMatch(/no data/);
	});
	it('Queries shows no change, and no "new" searches, while the period before is missing', async () => {
		const id = site({ from: addDays(END, -27), done: 0 });
		rows(id, [['garden shears', 9]], 0, 27);
		const r = (await queriesLoad(ev(id, 28))) as { rows: { clicksDelta: number | null; prevClicks: number | null }[]; comparable: boolean; prevWhy: string };
		expect(r.comparable).toBe(false);
		expect(r.prevWhy).toMatch(/still downloading/);
		expect(r.rows[0]).toMatchObject({ clicksDelta: null, prevClicks: null });
		expect(((await queriesLoad(ev(id, 28, '?qf=new'))) as { rows: unknown[] }).rows).toEqual([]);
	});
	it('Queries needs 5 clicks before to call a search rising or falling, and filters every search before cutting the list', async () => {
		const id = site();
		rows(id, [['big search', 10], ['tiny search', 1]], 0, 27);
		rows(id, [['big search', 20]], 28, 55);
		rows(id, [['tiny search', 1]], 53, 55); // three clicks before: too few to call it rising
		const r = (await queriesLoad(ev(id, 28))) as { rows: { query: string; clicksDelta: number | null; prevClicks: number | null }[]; matched: number; anonShare: number | null };
		expect(r.rows.find((x) => x.query === 'big search')!.clicksDelta).toBeCloseTo(-0.5);
		expect(r.rows.find((x) => x.query === 'tiny search')).toMatchObject({ clicksDelta: null, prevClicks: 3 });
		expect(r.matched).toBe(2);
		expect(r.anonShare).toBeCloseTo(2 / 13, 2);
	});
	it('Segments names devices the same in its table as in its chart, and compares only from 10 clicks', async () => {
		const id = site({ from: addDays(END, -27), done: 0 });
		rows(id, [['a', 5, 'MOBILE'], ['b', 1, 'TABLET']], 0, 27);
		const r = (await segmentsLoad(ev(id, 28))) as { devices: { key: string; name: string; clicksDelta: number | null }[]; comparable: boolean };
		expect(r.devices.map((x) => [x.key, x.name])).toEqual([['MOBILE', 'Phone'], ['TABLET', 'Tablet']]);
		expect(r.comparable).toBe(false);
		expect(r.devices.every((x) => x.clicksDelta === null)).toBe(true);
	});
});

describe('GA4 on the Dashboard', () => {
	it("leaves out today's unfinished day", () => {
		const id = site();
		const today = pacificToday();
		const ins = db().prepare("INSERT INTO ga4_daily (site_id, date, channel, sessions, engaged_sessions, users, key_events, pageviews) VALUES (?, ?, 'Organic Search', ?, 0, 0, 0, 0)");
		for (let i = 0; i < 20; i++) ins.run(id, addDays(today, -i), i === 0 ? 3 : 100);
		const g = ga4(getSite(id)!, 7) as { window: { end: string }; sessions: number };
		expect(g.window.end).toBe(addDays(today, -1));
		expect(g.sessions).toBe(700);
	});
});

describe('portfolio totals', () => {
	it('a property Google has not verified yet does not hold back every comparison', () => {
		const a = site();
		rows(a, [['x', 5]], 0, 60);
		site({ permission: 'siteUnverifiedUser', from: '', done: 0, host: 'new.example' });
		db().prepare("UPDATE sites SET backfilled_to = NULL WHERE permission = 'siteUnverifiedUser'").run();
		const t = portfolioTotals(siteCards(28));
		expect(t.comparable).toBe(true);
		expect(t.loading).toBe(0);
	});
});

describe('page wiring', () => {
	const src = (p: string) => readFileSync(p, 'utf8');
	it('the cross-site Actions page counts every finding and every site', () => {
		const s = src('src/routes/actions/+page.server.ts');
		expect(s).toMatch(/portfolioView\(Infinity\)/);
		expect(s).toMatch(/sites: sites\.filter/);
	});
	it('Connect counts links only for the sites it lists', () => {
		expect(src('src/routes/connect/+page.server.ts')).toMatch(/shown\.has\(l\.site_id\)/);
	});
	it('a small change shows its real size instead of 0.0%', () => {
		expect(src('src/lib/components/Delta.svelte')).toMatch(/Math\.abs\(value\) < \(mode === 'pos' \? 0\.05 : 0\.0005\)/);
	});
	it('Clarity lists only pages with enough sessions, the most affected first', () => {
		const s = src('src/routes/sites/[id]/clarity/+page.server.ts');
		expect(s).toMatch(/>= CLARITY_MIN_SESSIONS/);
		expect(s).toMatch(/b\.affected - a\.affected/);
	});
});
