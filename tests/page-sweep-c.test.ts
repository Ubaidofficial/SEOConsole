import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { db, openDb } from '../src/lib/server/db';
import { addDays } from '../src/lib/server/dates';
import { getSite } from '../src/lib/server/clients';
import { breakdown, periodFor, topQueries } from '../src/lib/server/queries';
import { countries, devices, newAndLost, periodQueries, queryTotals, weeklyQueryTotals } from '../src/lib/server/overview';
import { groupHistories, groupHistory, saveGroup } from '../src/lib/server/groups';
import { positionBuckets } from '../src/lib/plan';
import { GET as history } from '../src/routes/sites/[id]/history/+server';

/** The third PR of the second page sweep: row actions and details, phone layouts, the Overview's shared reads, and clearer names. */
beforeEach(() => {
	process.env.SCHEDULER = '0';
	globalThis.__openSiteConsoleDb = openDb(':memory:');
});

const END = '2026-11-15';
function site(days = 120): number {
	const d = db();
	d.prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (1, 'sub', 'a@example.com', 0)").run();
	return Number(d.prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, brand_terms, created_at) VALUES (1, 'https://example.com/', 'siteOwner', ?, ?, 1, 'acme', 0)").run(END, addDays(END, -(days - 1))).lastInsertRowid);
}
/** [query, page, clicks, impressions, position, country, device] on each day from `from` to `to` days before END. */
const rows = (id: number, list: [string, string, number, number, number, string, string][], from: number, to: number) => {
	const ins = db().prepare('INSERT OR REPLACE INTO sa_rows (site_id, date, query, page, country, device, clicks, impressions, position) VALUES (?,?,?,?,?,?,?,?,?)');
	for (let i = from; i <= to; i++) for (const [q, p, c, imp, pos, country, device] of list) ins.run(id, addDays(END, -i), q, p, country, device, c, imp, pos);
};
function seed(): number {
	const id = site();
	rows(id, [
		['acme shoes', 'https://example.com/', 4, 40, 1.5, 'usa', 'DESKTOP'],
		['running shoes', 'https://example.com/shoes', 2, 60, 8, 'gbr', 'MOBILE'],
		['shoe repair', 'https://example.com/repair', 1, 30, 14, 'usa', 'MOBILE']
	], 0, 100);
	rows(id, [['new search', 'https://example.com/new', 1, 9, 22, 'deu', 'TABLET']], 0, 10); // only this period
	rows(id, [['old search', 'https://example.com/old', 3, 50, 6, 'usa', 'DESKTOP']], 40, 100); // only before
	return id;
}

describe('Overview reads each period once', () => {
	it('gives the same position buckets, devices and countries as the separate reads did', () => {
		const id = seed();
		const s = getSite(id)!;
		const p = periodFor(s, 28);
		const q = periodQueries(s, p);
		expect(q.prev).not.toBeNull();
		expect(positionBuckets(q.now, 10)).toEqual(positionBuckets(topQueries(id, p.start, p.end, {}, 50_000), 10));
		expect(positionBuckets(q.prev!, 10)).toEqual(positionBuckets(topQueries(id, p.prevStart, p.prevEnd, {}, 50_000), 10));
		expect(q.now.find((r) => r.query === 'new search')).toMatchObject({ first: addDays(END, -10), last: END });
		expect(devices(s, p).map((d) => [d.device, d.clicks, d.impressions])).toEqual(breakdown(id, p.start, p.end, 'device').map((d) => [d.key, d.clicks, d.impressions]));
		expect(countries(s, p).map((c) => [c.country, c.clicks, c.prev])).toEqual([['usa', 140, 188], ['gbr', 56, 56], ['deu', 11, 0]]);
		const nl = newAndLost(s, p, 5, q)!;
		expect(nl).toEqual(newAndLost(s, p));
		expect(nl.added.top.map((r) => r.query)).toEqual(['new search']);
		expect(nl.lost.top.map((r) => r.query)).toEqual(['old search']);
	});
	it('reads twelve weeks of searches in one pass, week 0 the newest', () => {
		const id = seed();
		const w = weeklyQueryTotals(id, END, 12);
		for (let i = 0; i < 12; i++) {
			const e = addDays(END, -7 * i);
			expect(positionBuckets(w.get(i) ?? [], 3)).toEqual(positionBuckets(topQueries(id, addDays(e, -6), e, {}, 50_000), 3));
		}
		expect(queryTotals(id, addDays(END, -6), END).map((r) => r.query)).toEqual(topQueries(id, addDays(END, -6), END, {}, 50_000).map((r) => r.query));
	});
	it("reads every keyword bucket's daily line in one pass, the same as one at a time", () => {
		const id = seed();
		const s = getSite(id)!;
		const a = (saveGroup(id, 'bucket', 'Shoes', { rules: [{ kind: 'contains', value: 'shoe' }] }) as { id: number }).id;
		const b = (saveGroup(id, 'bucket', 'Searches', { rules: [{ kind: 'contains', value: 'search' }] }) as { id: number }).id;
		const all = groupHistories(s, 'bucket', [a, b], addDays(END, -27), END);
		expect(all.get(a)).toEqual(groupHistory(s, 'bucket', a, addDays(END, -27), END));
		expect(all.get(b)).toEqual(groupHistory(s, 'bucket', b, addDays(END, -27), END));
		expect(all.get(a)![0]).toMatchObject({ clicks: 7, impressions: 130 });
	});
});

describe("a page's searches for the Pages row detail", () => {
	it('lists the searches one page is shown for over the period, most impressions first', async () => {
		const id = seed();
		const res = await history({ params: { id: String(id) }, url: new URL(`http://x/sites/${id}/history?kind=queries&value=${encodeURIComponent('https://example.com/shoes')}&period=7`) } as never);
		expect(await res.json()).toEqual([{ query: 'running shoes', clicks: 14, impressions: 420, position: 8 }]);
	});
});

describe('page layout and names', () => {
	const src = (p: string) => readFileSync(p, 'utf8');
	it('shows the period only where the page reads it, and names each Indexing page once', () => {
		expect(src('src/routes/sites/[id]/+layout.svelte')).toMatch(/usesPeriod = \$derived\(\(!inHub \|\| isActive\('\/indexing'\)\) && !NO_PERIOD/);
		expect(src('src/lib/components/PageHeader.svelte')).toMatch(/inHub \? 'sr-only'/);
		expect(src('src/routes/sites/[id]/submit/+page.svelte')).not.toMatch(/<Explainer/);
	});
	it('keeps "Quick wins" for the tab only, and calls the digest panel what it is', () => {
		for (const f of ['src/routes/actions/+page.svelte', 'src/routes/sites/[id]/actions/+page.svelte', 'src/lib/actionfamily.ts', 'src/lib/components/PlanList.svelte']) expect(src(f)).not.toMatch(/Quick (wins|fix)|quick fix/);
		// the Overview's plan has a "Low effort" list and a link to the Quick wins tab, not a second thing called Quick wins
		expect(src('src/routes/sites/[id]/+page.svelte')).not.toMatch(/>Quick wins</);
		const d = src('src/routes/digest/+page.svelte');
		expect(d).toMatch(/Urgent announcements/);
		expect(d).toMatch(/href="\/alerts"/);
	});
	it('lets a table drop secondary columns on a phone', () => {
		const t = src('src/lib/components/DataTable.svelte');
		expect(t).toMatch(/phone\?: boolean/);
		expect(t).toMatch(/max-sm:hidden/);
	});
});
