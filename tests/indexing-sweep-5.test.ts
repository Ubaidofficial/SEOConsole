import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

/** The fifth page sweep's second part: indexing checks and submissions that stalled, repeated or said the wrong thing. */
const fake: { inspectUrl?: (siteUrl: string, url: string) => Promise<unknown> } = {};
vi.mock('../src/lib/server/clients', async (orig) => {
	const m = await orig<typeof import('../src/lib/server/clients')>();
	return { ...m, clientForSite: (id: number) => ({ client: fake, site: m.getSite(id)! }) };
});

const { db, openDb } = await import('../src/lib/server/db');
const { addDays, pacificToday } = await import('../src/lib/server/dates');
const { getSite } = await import('../src/lib/server/clients');
const { GoogleApiError } = await import('../src/lib/server/google');
const { inspectUrls } = await import('../src/lib/server/inspect');
const { addWatch, indexSummary, monitorSite } = await import('../src/lib/server/indexmon');
const { buildQueue, judge } = await import('../src/lib/server/requestindex');
const { submissionStatus } = await import('../src/lib/server/submission');

beforeEach(() => {
	process.env.SCHEDULER = '0';
	delete process.env.DEMO_MODE;
	globalThis.__openSiteConsoleDb = openDb(':memory:');
	delete fake.inspectUrl;
});

const END = addDays(pacificToday(), -2);
function site(url = 'https://www.example.com/'): number {
	db().prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (1, 'sub', 'a@example.com', 0)").run();
	return Number(db().prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, created_at) VALUES (1, ?, 'siteOwner', ?, ?, 1, 0)").run(url, END, addDays(END, -400)).lastInsertRowid);
}
/** Google as it really answers: a 403 for anything outside the property, a verdict for the rest. */
function google(siteUrl: string, sent: string[]) {
	fake.inspectUrl = async (_s, url) => {
		sent.push(url);
		if (!url.startsWith(siteUrl)) throw new GoogleApiError('You do not own this site, or the inspected URL is not part of this property.', 403);
		return { indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed' } };
	};
}

describe('URLs outside the property', () => {
	it('are never sent to URL Inspection, so one of them cannot stop the list', async () => {
		const id = site();
		const sent: string[] = [];
		google('https://www.example.com/', sent);
		const urls = ['https://example.com/a', 'http://www.example.com/b', ...Array.from({ length: 5 }, (_, i) => `https://www.example.com/p${i}`)];
		const r = await inspectUrls(id, urls, true);
		expect(r).toMatchObject({ live: 5, outside: 2, stopped: null, failed: 0 });
		expect(sent.every((u) => u.startsWith('https://www.example.com/'))).toBe(true);
	});
	it('pinned on the watch list do not end every monitor run with "reconnect the account"', async () => {
		const id = site();
		const sent: string[] = [];
		google('https://www.example.com/', sent);
		addWatch(id, ['https://example.com/a', 'https://www.example.com/b']);
		const run = await monitorSite(id, { client: fake as never });
		expect(run.outcome).toBe('done');
		expect(sent).toEqual(['https://www.example.com/b']);
	});
});

describe('the Request list', () => {
	it('stops asking at the quota and lists nothing it could not ask about', async () => {
		const id = site();
		const ins = db().prepare("INSERT INTO sitemap_urls (site_id, url, norm, lastmod, sitemap) VALUES (?, ?, ?, ?, 'https://www.example.com/sitemap.xml')");
		for (let i = 0; i < 12; i++) ins.run(id, `https://www.example.com/n${i}`, `example.com/n${i}`, addDays(pacificToday(), -(i % 6))); // real edit dates (one date on all of them would be a build stamp)
		let calls = 0;
		fake.inspectUrl = async () => {
			calls++;
			throw new GoogleApiError('Quota exceeded', 429);
		};
		const r = await buildQueue(getSite(id)!, { liveFetch: false });
		expect(r.stopped).toMatch(/quota/);
		expect(r.listed).toBe(0);
		expect(calls).toBeLessThanOrEqual(3);
	});
	it('sets aside a page that names another page as its canonical', () => {
		const stored = { url: 'https://www.example.com/p?ref=x', at: Date.now(), r: { indexStatusResult: { verdict: 'NEUTRAL', coverageState: 'Alternate page with proper canonical tag', googleCanonical: 'https://www.example.com/other', userCanonical: 'https://www.example.com/other' } } };
		const v = judge({ url: 'https://www.example.com/p-print', tier: 2, lastmod: null } as never, stored as never, Date.now());
		expect(v.keep).toBe(false);
		expect(v.problem).toMatch(/canonical/);
	});
});

describe('stored answers', () => {
	it('the not-indexed count leaves out checks older than 30 days', () => {
		const id = site();
		const put = db().prepare('INSERT INTO url_inspections (site_id, url, fetched_at, result) VALUES (?,?,?,?)');
		put.run(id, 'https://www.example.com/deleted', Date.now() - 40 * 86_400_000, JSON.stringify({ indexStatusResult: { verdict: 'NEUTRAL' } }));
		put.run(id, 'https://www.example.com/live', Date.now() - 86_400_000, JSON.stringify({ indexStatusResult: { verdict: 'PASS' } }));
		const s = indexSummary(id);
		expect(s.counts).toEqual({ indexed: 1, not_indexed: 0, unknown: 0 });
		expect(s.notIndexed).toEqual([]);
	});
	it('a failed try after a submission that went through does not undo it', () => {
		const id = site();
		const log = db().prepare('INSERT INTO index_submissions (site_id, url, channel, at, ok, message, source) VALUES (?,?,?,?,?,?,?)');
		const u = 'https://www.example.com/a';
		log.run(id, u, 'bing', 1_000, 1, 'Bing accepted it.', 'app');
		log.run(id, u, 'indexnow', 2_000, 0, 'Dropped from the queue: 7 days after it was due it still had not been sent.', 'queue');
		const [row] = submissionStatus(id, 10, 10 * 86_400_000);
		expect(row.submittedAt).toBe(1_000);
		expect(row.channels).toEqual([{ channel: 'bing', ok: true, message: 'Bing accepted it.' }]);
	});
});

describe('page wiring', () => {
	const src = (p: string) => readFileSync(p, 'utf8');
	it('messages say what really happened', () => {
		expect(src('src/routes/sites/[id]/sitemaps/+page.server.ts')).toMatch(/Could not read robots\.txt on/);
		expect(src('src/lib/server/gtmwrite.ts')).toMatch(/Nothing was published\. SEOConsole had created the workspace/);
		expect(src('src/routes/sites/[id]/indexing/+page.server.ts')).toMatch(/more not added: at most \$\{WATCH_MAX\} at a time/);
		expect(src('src/lib/server/actions.ts')).toMatch(/more not shown yet are too new to judge/);
		expect(src('src/lib/server/mcp-extra.ts')).toMatch(/inProperty\(u, site\.site_url\)\);\n\t\t\tif \(!ok\.length\) throw new Error\(`Give full URLs inside the property/);
	});
});
