import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Search Console reports jump links (page#section) as pages; Google answers "URL is unknown" for each, which must not make an indexed page "not indexed". */
const fake: { inspectUrl?: (siteUrl: string, url: string) => Promise<unknown> } = {};
vi.mock('../src/lib/server/clients', async (orig) => {
	const m = await orig<typeof import('../src/lib/server/clients')>();
	return { ...m, clientForSite: (id: number) => ({ client: fake, site: m.getSite(id)! }) };
});

const { db, openDb } = await import('../src/lib/server/db');
const { addDays, pacificToday } = await import('../src/lib/server/dates');
const { getSite } = await import('../src/lib/server/clients');
const { indexSummary, monitorSite } = await import('../src/lib/server/indexmon');
const { urlClassesReport } = await import('../src/lib/server/insights');
const { withoutFragment } = await import('../src/lib/indexing');

beforeEach(() => {
	process.env.SCHEDULER = '0';
	delete process.env.DEMO_MODE;
	globalThis.__openSiteConsoleDb = openDb(':memory:');
	delete fake.inspectUrl;
});

const END = addDays(pacificToday(), -2);
function site(): number {
	db().prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (1, 'sub', 'a@example.com', 0)").run();
	return Number(db().prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, created_at) VALUES (1, 'https://example.com/', 'siteOwner', ?, ?, 1, 0)").run(END, addDays(END, -400)).lastInsertRowid);
}
function row(id: number, ago: number, page: string, clicks: number, impressions: number) {
	const date = addDays(END, -ago);
	db().prepare("INSERT OR REPLACE INTO sa_rows (site_id, date, query, page, country, device, clicks, impressions, position) VALUES (?,?,'q',?,'usa','MOBILE',?,?,4)").run(id, date, page, clicks, impressions);
	db().prepare('INSERT INTO site_daily (site_id, date, clicks, impressions, position) VALUES (?,?,?,?,4) ON CONFLICT (site_id, date) DO UPDATE SET clicks = clicks + excluded.clicks, impressions = impressions + excluded.impressions').run(id, date, clicks, impressions);
}
const indexed = JSON.stringify({ indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed' } });
const unknown = JSON.stringify({ indexStatusResult: { verdict: 'NEUTRAL', coverageState: 'URL is unknown to Google' } });

describe('jump links (page#section)', () => {
	it('withoutFragment drops only the anchor', () => {
		expect(withoutFragment('https://example.com/p#topics-h')).toBe('https://example.com/p');
		expect(withoutFragment('https://example.com/p?x=1#a#b')).toBe('https://example.com/p?x=1');
		expect(withoutFragment('https://example.com/p')).toBe('https://example.com/p');
	});
	it('are inspected as their page, once', async () => {
		const id = site();
		for (let d = 0; d < 56; d++) (row(id, d, 'https://example.com/p', 2, 20), row(id, d, 'https://example.com/p#topics-h', 1, 10), row(id, d, 'https://example.com/p#books-h', 1, 10));
		const sent: string[] = [];
		fake.inspectUrl = async (_s, url) => (sent.push(url), JSON.parse(indexed));
		const run = await monitorSite(id, { client: fake as never });
		expect(run.outcome).toBe('done');
		expect(sent).toEqual(['https://example.com/p']);
	});
	it('a stored "unknown" for page#section does not make an indexed page "not indexed"', () => {
		const id = site();
		for (let d = 0; d < 56; d++) (row(id, d, 'https://example.com/p', 2, 20), row(id, d, 'https://example.com/p#topics-h', 1, 10));
		const put = db().prepare('INSERT OR REPLACE INTO url_inspections (site_id, url, fetched_at, result) VALUES (?,?,?,?)');
		put.run(id, 'https://example.com/p', Date.now() - 60_000, indexed);
		put.run(id, 'https://example.com/p#topics-h', Date.now(), unknown); // newer than the page's own answer
		expect(urlClassesReport(getSite(id)!, 28).rows.filter((x) => x.cls === 'not-indexed')).toEqual([]);
		const s = indexSummary(id);
		expect(s.counts).toMatchObject({ indexed: 1, not_indexed: 0 });
		expect(s.checked).toBe(1);
		expect(s.notIndexed).toEqual([]);
	});
});
