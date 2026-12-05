import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { db, openDb } from '../src/lib/server/db';
import { addDays } from '../src/lib/server/dates';
import { getSite } from '../src/lib/server/clients';
import { setActionState, hiddenStates } from '../src/lib/server/actions';
import { decayReport } from '../src/lib/server/decay';
import { filteredQueries } from '../src/lib/server/queryfilter';
import { saveGroup } from '../src/lib/server/groups';
import { csvCell, toCsv } from '../src/lib/csv';
import { GET as history } from '../src/routes/sites/[id]/history/+server';
import { GET as exportCsv } from '../src/routes/sites/[id]/export/+server';
import { load as queriesLoad } from '../src/routes/sites/[id]/queries/+page.server';

/** The third page sweep's second part: Done that can be undone and is respected everywhere, and context that survives a click. */
beforeEach(() => {
	process.env.SCHEDULER = '0';
	globalThis.__openSiteConsoleDb = openDb(':memory:');
});

const END = '2026-11-15';
function site(): number {
	const d = db();
	d.prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (1, 'sub', 'a@example.com', 0)").run();
	return Number(d.prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, brand_terms, created_at) VALUES (1, 'https://example.com/', 'siteOwner', ?, ?, 1, 'acme', 0)").run(END, addDays(END, -119)).lastInsertRowid);
}
/** [query, page, clicks per day, impressions per day, position] on each day from `from` to `to` days before END. */
function rows(id: number, list: [string, string, number, number, number][], from: number, to: number) {
	const ins = db().prepare("INSERT OR REPLACE INTO sa_rows (site_id, date, query, page, country, device, clicks, impressions, position) VALUES (?,?,?,?,'usa','MOBILE',?,?,?)");
	for (let i = from; i <= to; i++) for (const [q, p, c, imp, pos] of list) ins.run(id, addDays(END, -i), q, p, c, imp, pos);
}

describe('Done from a findings page', () => {
	it('names the finding by the title the page sent, not its raw key, when the Actions list does not hold it', () => {
		const id = site();
		setActionState(id, 'decay:example.com/old-guide', 'done', '/old-guide lost 120 clicks');
		const o = db().prepare('SELECT title, type FROM action_outcomes WHERE site_id = ?').get(id) as { title: string; type: string };
		expect(o).toEqual({ title: '/old-guide lost 120 clicks', type: 'decay' });
		expect(hiddenStates(id).get('decay:example.com/old-guide')).toBe('done');
		setActionState(id, 'decay:example.com/old-guide', 'open');
		expect(hiddenStates(id).has('decay:example.com/old-guide')).toBe(false);
		expect(db().prepare('SELECT COUNT(*) n FROM action_outcomes WHERE site_id = ?').get(id)).toEqual({ n: 0 });
	});
});

describe("the searches a decaying page lost", () => {
	it('lists them between the two windows Decay compared, the biggest loss first', async () => {
		const id = site();
		rows(id, [['garden shears', 'https://example.com/shears', 10, 100, 3], ['best shears', 'https://example.com/shears', 4, 60, 5]], 28, 55);
		rows(id, [['garden shears', 'https://example.com/shears', 2, 80, 9], ['best shears', 'https://example.com/shears', 4, 60, 5]], 0, 27);
		const r = decayReport(getSite(id)!, 28, 'period');
		expect(r.window).toEqual({ start: addDays(END, -27), end: END, bStart: addDays(END, -55), bEnd: addDays(END, -28) });
		const q = new URLSearchParams({ kind: 'lost', value: 'https://example.com/shears', start: r.window.start, end: r.window.end, bstart: r.window.bStart, bend: r.window.bEnd });
		const res = await history({ params: { id: String(id) }, url: new URL(`http://x/sites/${id}/history?${q}`) } as never);
		const lost = (await res.json()) as { query: string; clicks: number; before: number; position: number; positionBefore: number }[];
		expect(lost.map((x) => [x.query, x.before, x.clicks])).toEqual([['garden shears', 280, 56]]);
		expect(lost[0].position).toBeCloseTo(9);
		expect(lost[0].positionBefore).toBeCloseTo(3);
		const bad = await history({ params: { id: String(id) }, url: new URL(`http://x/sites/${id}/history?kind=lost&value=x&start=nope`) } as never);
		expect(bad.status).toBe(400);
	});
});

describe('Export CSV holds what the filtered table holds', () => {
	const get = async (id: number, q: string) => (await (exportCsv({ params: { id: String(id) }, url: new URL(`http://x/sites/${id}/export?${q}`) } as never) as Response).text()).replace(/^﻿/, '').split('\r\n');
	it('applies the Queries filters and the start date', async () => {
		const id = site();
		rows(id, [['acme shoes', 'https://example.com/', 5, 50, 2], ['running shoes', 'https://example.com/run', 3, 90, 7], ['shoe repair', 'https://example.com/fix', 1, 20, 12]], 0, 60);
		const all = await get(id, 'dim=query&days=28');
		expect(all).toHaveLength(4);
		expect(all[0]).toBe('query,clicks,impressions,ctr,position,clicks_before,clicks_change,branded');
		const nonbrand = await get(id, 'dim=query&days=28&b=nonbrand&re=shoe');
		expect(nonbrand.slice(1).map((l) => l.split(',')[0])).toEqual(['running shoes', 'shoe repair']);
		// the same rows the Queries tab shows for the same address
		const url = new URL(`http://x/sites/${id}/queries?b=nonbrand&re=shoe`);
		const page = (await queriesLoad({ params: { id: String(id) }, parent: async () => ({ days: 28 }), url } as never)) as { rows: { query: string }[] };
		expect(page.rows.map((r) => r.query)).toEqual(filteredQueries(getSite(id)!, url, 28).all.map((r) => r.query));
		const since = await get(id, `dim=query&from=${addDays(END, -6)}`);
		expect(since[1].split(',').slice(0, 2)).toEqual(['acme shoes', '35']);
	});
	it("applies the Pages tab's page group", async () => {
		const id = site();
		rows(id, [['a', 'https://example.com/blog/one', 2, 20, 4], ['b', 'https://example.com/shop/two', 3, 20, 4]], 0, 27);
		const g = saveGroup(id, 'pages', 'Blog', { rules: [{ kind: 'contains', value: '/blog/' }] }) as { id: number };
		const lines = await get(id, `dim=page&days=28&group=${g.id}`);
		expect(lines.slice(1).map((l) => l.split(',')[0])).toEqual(['https://example.com/blog/one']);
	});
});

describe('CSV for lists that are not a table', () => {
	it('quotes what needs quoting and defuses formulas', () => {
		expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
		expect(csvCell(-3)).toBe('-3');
		expect(csvCell('say "hi", then go')).toBe('"say ""hi"", then go"');
		expect(toCsv(['a', 'b'], [[1, null]])).toBe('a,b\r\n1,');
	});
});

describe('page wiring', () => {
	const src = (p: string) => readFileSync(p, 'utf8');
	it('Done on a findings row can be undone there or from the toast, and says when saving failed', () => {
		const f = src('src/lib/components/FindingButtons.svelte');
		expect(f).toMatch(/label: 'Undo'/);
		expect(f).toMatch(/post\('open'\)/);
		expect(f).toMatch(/toast\.error/);
		expect(f).toMatch(/name="title"/);
	});
	it('headlines on Decay, Cannibalization and Opportunities leave out what is already done', () => {
		expect(src('src/routes/sites/[id]/decay/+page.svelte')).toMatch(/openRows = \$derived\(data\.rows\.filter\(\(r\) => !r\.state\)\)/);
		expect(src('src/routes/sites/[id]/cannibalization/+page.svelte')).toMatch(/severity === 'high' && !g\.state/);
		expect(src('src/routes/sites/[id]/opportunities/+page.svelte')).toMatch(/const live = \$derived/);
	});
	it("the Links tab hides a page marked done on Actions, with a way back", () => {
		const s = src('src/routes/sites/[id]/links/+page.server.ts');
		expect(s).toMatch(/links:\$\{normalizeUrl\(g\.target\)\}/);
		expect(s).toMatch(/onActions/);
	});
	it('the period picker is hidden where it changes nothing', () => {
		expect(src('src/routes/sites/[id]/+layout.svelte')).toMatch(/NO_PERIOD = \['\/actions', '\/ai', '\/alerts', '\/brief', '\/clarity', '\/health', '\/insights', '\/onpage', '\/research', '\/settings', '\/vitals'\]/);
	});
	it('the start date and the page settings survive the links that leave a page', () => {
		expect(src('src/lib/components/SavedViews.svelte')).toMatch(/\['days', 'from'\]/);
		expect(src('src/routes/sites/[id]/insights/+page.svelte')).toMatch(/get\('from'\) \?/);
		expect(src('src/routes/sites/[id]/diagnose/+page.svelte')).toMatch(/\{periodQ\}/);
		expect(src('src/routes/+page.svelte')).toMatch(/href=\{withParam\('cmp', 'year'\)\}/);
		expect(src('src/routes/digest/+page.svelte')).toMatch(/pick\('month', null\)/);
		expect(src('src/routes/chat/+page.svelte')).toMatch(/data\.ready \? data\.draft : data\.q \|\| data\.draft/);
	});
	it('On-page re-checks one page, and Actions re-checks the pages with the issue', () => {
		expect(src('src/routes/sites/[id]/onpage/+page.svelte')).toMatch(/Re-check this page/);
		expect(src('src/routes/sites/[id]/onpage/+page.server.ts')).toMatch(/key\.startsWith\('onpage:'\)/);
		expect(src('src/lib/components/ActionRow.svelte')).toMatch(/name="key" value=\{a\.key\}/);
	});
	it('Vitals and Clarity draw the history they keep, and four more lists download as CSV', () => {
		expect(src('src/routes/sites/[id]/vitals/+page.svelte')).toMatch(/<KpiSpark values=\{m\.trend\}/);
		expect(src('src/routes/sites/[id]/clarity/+page.svelte')).toMatch(/<DayBars days=\{data\.history/);
		for (const f of ['src/routes/sites/[id]/actions/+page.svelte', 'src/routes/actions/+page.svelte', 'src/routes/sites/[id]/links/+page.svelte', 'src/routes/sites/[id]/cannibalization/+page.svelte', 'src/routes/sites/[id]/onpage/+page.svelte']) expect(src(f)).toMatch(/<CsvButton /);
	});
});
