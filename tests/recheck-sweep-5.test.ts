import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/** The re-check after the fifth sweep's fixes went live: what production still showed that it should not have. */
const { db, openDb } = await import('../src/lib/server/db');
const { addDays, pacificToday } = await import('../src/lib/server/dates');
const { getSite } = await import('../src/lib/server/clients');
const { buildActions, MIN_BLOCKING_CLICKS } = await import('../src/lib/server/actions');
const { droppedAsTold } = await import('../src/lib/server/inspect');

beforeEach(() => {
	process.env.SCHEDULER = '0';
	delete process.env.DEMO_MODE;
	globalThis.__openSiteConsoleDb = openDb(':memory:');
});

const END = addDays(pacificToday(), -2);
function site(): number {
	db().prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (1, 'sub', 'a@example.com', 0)").run();
	return Number(db().prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, created_at) VALUES (1, 'https://example.com/', 'siteOwner', ?, ?, 1, 0)").run(END, addDays(END, -400)).lastInsertRowid);
}
function row(id: number, ago: number, query: string, page: string, clicks: number, impressions: number, position: number) {
	const date = addDays(END, -ago);
	db().prepare("INSERT OR REPLACE INTO sa_rows (site_id, date, query, page, country, device, clicks, impressions, position) VALUES (?,?,?,?,'usa','MOBILE',?,?,?)").run(id, date, query, page, clicks, impressions, position);
	db().prepare('INSERT INTO site_daily (site_id, date, clicks, impressions, position) VALUES (?,?,?,?,?) ON CONFLICT (site_id, date) DO UPDATE SET clicks = clicks + excluded.clicks, impressions = impressions + excluded.impressions').run(id, date, clicks, impressions, position);
}

describe('blocking items', () => {
	it('one click is not blocking, even when it is 2% of a small site', () => {
		const id = site();
		row(id, 3, 'remote rust jobs', 'https://example.com/job/rust', 1, 20, 8);
		for (let d = 0; d < 28; d += 2) row(id, d, 'jobs', 'https://example.com/', 1, 30, 6);
		db().prepare("INSERT INTO index_events (site_id, url, at, kind, detail) VALUES (?, 'https://example.com/job/rust', ?, 'deindexed', NULL)").run(id, Date.now() - 86_400_000);
		const item = buildActions(getSite(id)!).find((a) => a.type === 'deindexed');
		expect(item).toBeTruthy();
		expect(item!.blocking).toBe(false);
		expect(MIN_BLOCKING_CLICKS).toBeGreaterThan(1);
	});
});

describe('robots.txt changes', () => {
	it('the same edit on example.com and www.example.com is one item naming both', () => {
		const id = site();
		const put = db().prepare("INSERT INTO robots_changes (site_id, origin, at, before_state, after_state, added, removed) VALUES (?, ?, ?, 'ok', 'ok', '[]', ?)");
		const at = Date.now() - 86_400_000;
		put.run(id, 'https://example.com', at, JSON.stringify(['user-agent * · Disallow: /methodology']));
		put.run(id, 'https://www.example.com', at + 1000, JSON.stringify(['user-agent * · Disallow: /methodology']));
		put.run(id, 'https://shop.example.com', at, JSON.stringify(['user-agent * · Disallow: /cart']));
		const items = buildActions(getSite(id)!).filter((a) => a.key.startsWith('robots-changed:'));
		expect(items).toHaveLength(2);
		expect(items.find((a) => a.title.includes('www.example.com'))!.title).toMatch(/\(example\.com, www\.example\.com\)/);
	});
});

describe('pages that left the index', () => {
	it('a page that now redirects moved, it was not lost; a failed redirect still counts', () => {
		const id = site();
		const put = db().prepare('INSERT INTO url_inspections (site_id, url, fetched_at, result) VALUES (?,?,?,?)');
		put.run(id, 'https://example.com/old', Date.now(), JSON.stringify({ indexStatusResult: { verdict: 'NEUTRAL', coverageState: 'Page with redirect', pageFetchState: 'SUCCESSFUL' } }));
		put.run(id, 'https://example.com/loop', Date.now(), JSON.stringify({ indexStatusResult: { verdict: 'FAIL', coverageState: 'Redirect error', pageFetchState: 'REDIRECT_ERROR' } }));
		expect([...droppedAsTold(id, ['https://example.com/old', 'https://example.com/loop'])]).toEqual([['https://example.com/old', 'redirect']]);
	});
});

describe('the findings cache', () => {
	it('is recomputed after a deploy, not kept until the next sync or the next day', () => {
		expect(readFileSync('src/lib/server/actions.ts', 'utf8')).toMatch(/const VERSION = `[^`]*\$\{Date\.now\(\)\}`/);
	});
});
