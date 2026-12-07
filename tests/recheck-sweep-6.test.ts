import { beforeEach, describe, expect, it } from 'vitest';

/** The sixth sweep: what production showed that it should not have. */
const { db, openDb } = await import('../src/lib/server/db');
const { addDays, pacificToday } = await import('../src/lib/server/dates');
const { getSite } = await import('../src/lib/server/clients');
const { judge, updateImpacts } = await import('../src/lib/server/updateimpact');

beforeEach(() => {
	process.env.SCHEDULER = '0';
	delete process.env.DEMO_MODE;
	globalThis.__openSiteConsoleDb = openDb(':memory:');
});

const END = addDays(pacificToday(), -2);
function site(backDays = 400): number {
	db().prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (1, 'sub', 'a@example.com', 0)").run();
	return Number(db().prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, created_at) VALUES (1, 'https://example.com/', 'siteOwner', ?, ?, 1, 0)").run(END, addDays(END, -backDays)).lastInsertRowid);
}
const update = (id: string, name: string, begin: string, end: string | null) =>
	db().prepare("INSERT INTO google_updates (id, name, kind, begin_date, end_date, source, updated_at) VALUES (?,?,'core',?,?,'manual',0)").run(id, name, begin, end);

describe('Google update impact names only the checks it could make', () => {
	it('says the season was not ruled out when there is no year-ago data, and leaves out a trend it could not measure', () => {
		const w = judge({ before: 1000, after: 1300, days: 28, trend: null, lastYear: null }).why;
		expect(w).not.toMatch(/last year’s pattern/);
		expect(w).not.toMatch(/trend before/);
		expect(w).toMatch(/beyond normal variation \(the history does not reach back a year, so the season was not ruled out\)/);
		expect(judge({ before: 1000, after: 1300, days: 28, trend: 0.8, lastYear: null }).why).toMatch(/beyond normal variation and the trend before \(/);
		expect(judge({ before: 1000, after: 700, days: 28, trend: 0, lastYear: 0 }).why).toBe('Clicks fell beyond normal variation, the trend before and last year’s pattern.');
	});

	it('says when another update was rolling out in the weeks after, instead of crediting this one alone', () => {
		const id = site(120);
		const put = db().prepare('INSERT INTO site_daily (site_id, date, clicks, impressions, position) VALUES (?,?,?,?,10)');
		for (let i = 0; i < 120; i++) put.run(id, addDays(END, -i), i < 20 ? 25 : 1, 500);
		update('m:1', 'Earlier core update', addDays(END, -40), addDays(END, -20));
		update('m:2', 'Later core update', addDays(END, -21), null);
		const u = updateImpacts(getSite(id)!).find((x) => x.name === 'Earlier core update')!;
		expect(u.verdict).toBe('helped');
		expect(u.overlaps).toEqual(['Later core update']);
		expect(u.why).toMatch(/“Later core update” was also rolling out in those weeks, so the change cannot be put down to this update alone/);
	});
});

const { extractPage, findMention, suggestLinks } = await import('../src/lib/linking');

describe('internal link suggestions', () => {
	const target = { page: 'https://bookmentions.net/lists/most-recommended-books', prize: 3, queries: [{ query: 'book recommendations', position: 6.8, impressions: 500, clicks: 5, prize: 3 }] };
	const html = '<html><body><p>Money Mustache recommends 7 books on this list. <a href="/people/money-mustache">See all book recommendations by Money Mustache</a></p></body></html>';

	it('does not offer words that are already inside another link', () => {
		const page = extractPage(html, 'https://bookmentions.net/lists/best-personal-finance-books');
		const anchors = new Set(page.links.map((l) => l.anchor.toLowerCase()));
		expect(findMention(page.text, 'book recommendations', anchors)).toBeNull();
		// the same words outside a link are still found
		expect(findMention('We collect book recommendations from podcasts.', 'book recommendations', anchors)?.anchor).toBe('book recommendations');
	});

	it('lists a page crawled under www and without it once', () => {
		const text = 'We collect book recommendations from podcasts.';
		const mk = (url: string) => ({ url, finalUrl: url, text, links: [], clicks: 0, impressions: 0 });
		const out = suggestLinks([target], [mk('https://bookmentions.net/lists/history'), mk('https://www.bookmentions.net/lists/history')]);
		expect(out).toHaveLength(1);
	});
});

const { isOperatorQuery } = await import('../src/lib/analytics');
const { topicClusters } = await import('../src/lib/groups');

describe('operator searches are not topics', () => {
	it('a query made only of negated operators is an operator search', () => {
		expect(isOperatorQuery('"claude.ai/referral" -site:instagram.com -site:facebook.com')).toBe(true);
		expect(isOperatorQuery('ga4 alternatives')).toBe(false);
		expect(isOperatorQuery('pre-site: planning')).toBe(false);
	});
	it('topic clusters leave operator searches and pasted prompts out', () => {
		const m = (query: string) => ({ query, clicks: 0, impressions: 50, ctr: 0, position: 20 });
		const rows = [
			...['triplewhale.com pricing -site:reddit.com', 'export.com -site:x.com', 'foo.com -site:t.me', 'bar.com -site:imdb.com'].map(m),
			...['roas calculator', 'break even roas calculator', 'cac calculator'].map(m)
		];
		const topics = topicClusters(rows).clusters.map((c) => c.topic);
		expect(topics).not.toContain('com');
		expect(topics).toContain('calculator');
	});
});

