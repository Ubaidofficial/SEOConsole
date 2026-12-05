import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

/** The fourth page sweep's second part: findings that contradict each other, dead ends, and screens that stay stale. */
const fake: { inspectUrl?: (siteUrl: string, url: string) => Promise<unknown>; listSitemaps?: (siteUrl: string) => Promise<{ path: string; errors?: number }[]> } = {};
vi.mock('../src/lib/server/clients', async (orig) => {
	const m = await orig<typeof import('../src/lib/server/clients')>();
	return { ...m, clientForSite: (id: number) => ({ client: fake, site: m.getSite(id)! }) };
});

const { db, openDb } = await import('../src/lib/server/db');
const { addDays, pacificToday } = await import('../src/lib/server/dates');
const { getSite } = await import('../src/lib/server/clients');
const { GoogleApiError } = await import('../src/lib/server/google');
const { inspectUrls } = await import('../src/lib/server/inspect');
const { decayReport } = await import('../src/lib/server/decay');
const { pickOpenFirst } = await import('../src/lib/server/quickwins');
const { monitorDue } = await import('../src/lib/server/indexmon');
const { refreshSitemapReport } = await import('../src/lib/server/gscnotices');
const { ensureBuiltinRules, listAlerts, runAlertRules } = await import('../src/lib/server/alerts');
const { enqueue } = await import('../src/lib/server/jobs');
const { actions: settingsActions } = await import('../src/routes/sites/[id]/settings/+page.server');
const { periodQuery } = await import('../src/lib/periodlink');

beforeEach(() => {
	process.env.SCHEDULER = '0';
	delete process.env.DEMO_MODE;
	globalThis.__openSiteConsoleDb = openDb(':memory:');
	delete fake.inspectUrl;
	delete fake.listSitemaps;
});

const END = addDays(pacificToday(), -2);
function site(o: { backfillDone?: boolean; backfilledTo?: string } = {}): number {
	const d = db();
	d.prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (1, 'sub', 'a@example.com', 0)").run();
	return Number(d.prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, created_at) VALUES (1, 'https://example.com/', 'siteOwner', ?, ?, ?, 0)").run(END, o.backfilledTo ?? addDays(END, -400), o.backfillDone === false ? 0 : 1).lastInsertRowid);
}
function clicks(id: number, page: string, perDay: number, from: number, to: number) {
	const ins = db().prepare("INSERT OR REPLACE INTO sa_rows (site_id, date, query, page, country, device, clicks, impressions, position) VALUES (?,?,'q','" + page + "','usa','MOBILE',?,?,3)");
	const day = db().prepare('INSERT OR REPLACE INTO site_daily (site_id, date, clicks, impressions, position) VALUES (?,?,?,?,3)');
	for (let i = from; i <= to; i++) (ins.run(id, addDays(END, -i), perDay, perDay * 10), day.run(id, addDays(END, -i), perDay, perDay * 10));
}

describe('Decay', () => {
	it("says it can't measure when the period before is not stored, instead of a green all-clear", () => {
		const id = site({ backfillDone: false, backfilledTo: addDays(END, -27) });
		clicks(id, 'https://example.com/a', 10, 0, 27);
		const r = decayReport(getSite(id)!, 28, 'period');
		expect(r.comparable).toBe(false);
		expect(r.reason).toMatch(/still being downloaded/);
		expect(r.rows).toEqual([]);
	});
});

describe('Quick wins', () => {
	it('shows the next open rows once the top ones are done', () => {
		const rows = Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, label: `r${i}`, detail: '', gain: 12 - i }));
		const hidden = new Map(Array.from({ length: 8 }, (_, i) => [`k${i}`, 'done' as const]));
		const r = pickOpenFirst(rows, hidden);
		expect(r.rows.filter((x) => !x.state).map((x) => x.label)).toEqual(['r8', 'r9', 'r10', 'r11']);
		expect(r).toMatchObject({ open: 4, hidden: 8 });
	});
});

describe('Inspect', () => {
	it('stops at the quota instead of sending every URL, and never reuses a stored error', async () => {
		const id = site();
		let calls = 0;
		fake.inspectUrl = async () => {
			calls++;
			throw new GoogleApiError('Quota exceeded', 429);
		};
		const urls = Array.from({ length: 20 }, (_, i) => `https://example.com/p${i}`);
		const r = await inspectUrls(id, urls, false);
		expect(calls).toBeLessThanOrEqual(3);
		expect(r.stopped).toMatch(/quota/);
		expect(r.failed + r.skipped).toBe(20);
		expect(r.live).toBe(0);
		fake.inspectUrl = async () => ({ indexStatusResult: { verdict: 'PASS' } });
		const again = await inspectUrls(id, ['https://example.com/p0'], false);
		expect(again).toMatchObject({ live: 1, cached: 0 });
	});
});

describe('Indexing "Check now"', () => {
	it('knows when every page was checked in the last 20 hours', () => {
		const id = site();
		clicks(id, 'https://example.com/a', 10, 0, 60);
		const now = Date.now();
		expect(monitorDue(id, now).due).toBe(1);
		db().prepare("INSERT INTO url_inspections (site_id, url, fetched_at, result) VALUES (?, 'https://example.com/a', ?, '{}')").run(id, now - 3_600_000);
		const d = monitorDue(id, now);
		expect(d).toMatchObject({ due: 0, total: 1 });
		expect(d.nextAt).toBe(now - 3_600_000 + 20 * 3_600_000);
	});
});

describe('Sitemaps', () => {
	it('a removed sitemap leaves the stored report and its alert at once', async () => {
		const id = site();
		clicks(id, 'https://example.com/a', 10, 0, 60);
		ensureBuiltinRules(id);
		db().prepare("INSERT INTO gsc_sitemaps (site_id, path, errors, warnings, is_pending) VALUES (?, 'https://example.com/old.xml', 5, 0, 0)").run(id);
		db().prepare('UPDATE sites SET gsc_sitemaps_at = ? WHERE id = ?').run(Date.now(), id);
		await runAlertRules({ siteIds: [id], fetchImpl: (async () => new Response('')) as typeof fetch });
		expect(listAlerts({ siteIds: null, siteId: id }).filter((a) => a.kind === 'sitemap_errors' && a.active)).toHaveLength(1);
		await refreshSitemapReport({ listSitemaps: async () => [] } as never, id, 'https://example.com/', 'https://example.com/old.xml');
		expect(db().prepare('SELECT COUNT(*) n FROM gsc_sitemaps WHERE site_id = ?').get(id)).toEqual({ n: 0 });
		expect(listAlerts({ siteIds: null, siteId: id }).filter((a) => a.kind === 'sitemap_errors' && a.active)).toHaveLength(0);
	});
});

describe('Reset and re-pull', () => {
	it('is refused while a sync is running, so no days go missing', async () => {
		const id = site();
		let release = () => {};
		enqueue(`site:${id}`, () => new Promise<void>((r) => (release = r)));
		const r = (await settingsActions.resync({ params: { id: String(id) } } as never)) as { status?: number; data?: { error: string } };
		expect(r.status).toBe(409);
		expect(getSite(id)!.synced_through).toBe(END);
		release();
	});
});

describe('links keep the chosen period', () => {
	it('a start date stays a start date', () => {
		expect(periodQuery(new URL('http://x/?from=2026-01-01'), 300)).toBe('from=2026-01-01');
		expect(periodQuery(new URL('http://x/?days=90'), 90)).toBe('days=90');
		expect(periodQuery(new URL('http://x/?from=bad'), 28)).toBe('days=28');
	});
});

describe('page wiring', () => {
	const src = (p: string) => readFileSync(p, 'utf8');
	it('Actions does not list a decay on a page that is gone, blocked or dropped, nor settled cannibalization', () => {
		const s = src('src/lib/server/actions.ts');
		expect(s).toMatch(/x\.scope === 'page-specific' && !settledElsewhere\.has/);
		expect(s).toMatch(/\.filter\(\(x\) => x\.severity === 'high'\)\.slice\(0, 8\)/);
	});
	it('Decay names pages robots.txt blocks', () => {
		expect(src('src/routes/sites/[id]/decay/+page.server.ts')).toMatch(/robotsBlockedPages\(site\.id/);
	});
	it('Done on a finding reloads the page', () => {
		expect(src('src/lib/components/FindingButtons.svelte')).toMatch(/sent = v;[\s\S]*await invalidateAll\(\);\n\t\t\t\t\t\};/);
	});
	it('Indexing lists the pages that are not indexed', () => {
		expect(src('src/routes/sites/[id]/indexing/+page.svelte')).toMatch(/data\.summary\.notIndexed/);
	});
	it('filters survive Back', () => {
		for (const p of ['src/routes/+page.svelte', 'src/routes/actions/+page.svelte', 'src/routes/sites/[id]/actions/+page.svelte']) expect(src(p)).toMatch(/export const snapshot: Snapshot/);
	});
	it('Pages gives the real reason there is no comparison', () => {
		expect(src('src/lib/server/pageinsights.ts')).toMatch(/why: googleComparable \? null : previousGapWhy/);
	});
	it('Submit names requests made by hand in Search Console', () => {
		expect(src('src/routes/sites/[id]/submit/+page.svelte')).toMatch(/search_console: 'Requested in Search Console'/);
	});
});
