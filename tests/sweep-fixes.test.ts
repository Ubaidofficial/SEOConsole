import { beforeEach, describe, expect, it } from 'vitest';
import { db, openDb } from '../src/lib/server/db';
import { addDays } from '../src/lib/server/dates';
import { hasWeekData, runWeeklyDigest } from '../src/lib/server/digest';
import { cachedBlocking, setActionState } from '../src/lib/server/actions';
import { groupByTarget } from '../src/lib/server/internallinks';
import { pageTopQueries } from '../src/lib/server/brief';
import type { Suggestion } from '../src/lib/linking';

/** Fixes from the second page-by-page sweep: each one guards a figure or a link that used to be wrong or missing. */
beforeEach(() => {
	process.env.SCHEDULER = '0';
	globalThis.__openSiteConsoleDb = openDb(':memory:');
});

const END = '2026-11-15';
function site(): number {
	const d = db();
	d.prepare("INSERT INTO accounts (google_sub, email, created_at) VALUES ('sub', 'a@example.com', 0)").run();
	return Number(d.prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, created_at) VALUES (1, 'https://example.com/', 'siteOwner', ?, ?, 1, 0)").run(END, addDays(END, -120)).lastInsertRowid);
}

describe('weekly digest with no data', () => {
	it('knows a week with no clicks and no impressions anywhere is empty', () => {
		const s = (clicks: number, impressions: number) => ({ clicks: { now: clicks }, impressions: { now: impressions } }) as never;
		expect(hasWeekData({ sites: [] })).toBe(false);
		expect(hasWeekData({ sites: [s(0, 0), s(0, 0)] })).toBe(false);
		expect(hasWeekData({ sites: [s(0, 0), s(0, 3)] })).toBe(true);
	});
	it('is not sent before the first sync, but can still be made by hand', async () => {
		site();
		const r = await runWeeklyDigest({ today: '2026-11-16' });
		expect(r).toMatchObject({ id: null, created: false });
		expect(r.message).toMatch(/no site has search data/i);
		expect((db().prepare("SELECT COUNT(*) n FROM digests WHERE kind = 'weekly'").get() as { n: number }).n).toBe(0);
		expect((await runWeeklyDigest({ force: true })).created).toBe(true);
	});
});

describe('dashboard blocking count', () => {
	it('reads blocking items from the stored action lists and leaves out the ones marked done or snoozed', () => {
		const id = site();
		const item = (key: string, blocking: boolean, title = key) => ({ key, title, blocking, type: 'blocked', impact: null, confidence: 'high', effort: 'low', href: '/', why: '', how: '', evidence: [] });
		db().prepare('INSERT INTO action_cache (site_id, days, cache_key, payload, computed_at) VALUES (?,?,?,?,?)').run(id, 28, 'k', JSON.stringify([item('a', true, 'Robots blocks the site'), item('b', true), item('c', false)]), Date.now());
		expect(cachedBlocking().get(id)).toEqual({ n: 2, top: 'Robots blocks the site' });
		setActionState(id, 'a', 'done');
		setActionState(id, 'b', 'snoozed');
		expect(cachedBlocking().has(id)).toBe(false);
		// another period's list is not read
		expect(cachedBlocking(90).size).toBe(0);
	});
});

describe('internal link suggestions', () => {
	it('lists the target pages with the most clicks at stake first', () => {
		const s = (target: string, prize: number) => ({ key: `${target}${prize}`, source: 's', target, query: 'q', anchor: 'a', prize }) as unknown as Suggestion;
		const g = groupByTarget([s('/small', 3), s('/big', 40), s('/small', 9), s('/mid', 20)]);
		expect(g.map((x) => [x.target, x.prize])).toEqual([['/big', 40], ['/mid', 20], ['/small', 9]]);
	});
});

describe('brief opened from a page', () => {
	it("offers the page's own top searches, matching the address loosely", () => {
		const id = site();
		const ins = db().prepare("INSERT INTO sa_rows (site_id, date, query, page, country, device, clicks, impressions, position) VALUES (?,?,?,?,'usa','DESKTOP',?,?,?)");
		for (let i = 0; i < 5; i++) {
			ins.run(id, addDays(END, -i), 'blue widgets', 'https://example.com/widgets/', 2, 50, 4);
			ins.run(id, addDays(END, -i), 'widget sizes', 'https://example.com/widgets', 1, 30, 6);
			ins.run(id, addDays(END, -i), 'red gadgets', 'https://example.com/gadgets', 9, 900, 2);
		}
		ins.run(id, addDays(END, -200), 'old search', 'https://example.com/widgets', 1, 5000, 3); // outside the 90-day window
		const q = pageTopQueries({ id, synced_through: END }, 'https://example.com/widgets');
		expect(q.map((x) => x.query)).toEqual(['blue widgets', 'widget sizes']);
		expect(q[0]).toMatchObject({ impressions: 250, clicks: 10 });
	});
});
