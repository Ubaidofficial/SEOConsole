import { beforeAll, describe, expect, it } from 'vitest';
import { db, openDb } from '../src/lib/server/db';
import { ensureDemoAccounts } from '../src/lib/server/accounts';
import { syncSite } from '../src/lib/server/sync';
import { DemoClient } from '../src/lib/server/demo';
import { getSite } from '../src/lib/server/clients';
import { connectOpenSeo } from '../src/lib/server/connect';
import { actionsComputedAt, actionsFor, buildActions, planStale, PLAN_REFRESH_MS } from '../src/lib/server/actions';
import { runVolumeAuto, volumeAutoDue, VOLUME_AUTO_MS, VOLUME_AUTO_RETRY_MS, type OseoApi } from '../src/lib/server/openseolink';
import { quickWins } from '../src/lib/server/quickwins';
import { fruitScore, kdAdjust, kdBand } from '../src/lib/kd';
import { pickVaried, planFrom } from '../src/lib/plan';
import type { ActionItem } from '../src/lib/actions';

const site = () => getSite(1)!;

beforeAll(async () => {
	process.env.DEMO_MODE = '1';
	process.env.SCHEDULER = '0';
	globalThis.__openSiteConsoleDb = openDb(':memory:');
	await ensureDemoAccounts();
	const client = new DemoClient('demo-a');
	let guard = 0;
	await syncSite(1, { client, backfillChunkDays: 120 });
	while (!getSite(1)!.backfill_done && guard++ < 12) await syncSite(1, { client, backfillChunkDays: 120 });
	await connectOpenSeo('https://openseo.example', 'demo');
}, 180_000);

describe('keyword difficulty', () => {
	it('30 or under is easy, 70 or over is hard, and it moves confidence one step at most', () => {
		expect([kdBand(0), kdBand(30), kdBand(31), kdBand(69), kdBand(70), kdBand(100)]).toEqual(['easy', 'easy', 'medium', 'medium', 'hard', 'hard']);
		expect(kdAdjust('low', 10).confidence).toBe('medium');
		expect(kdAdjust('medium', 10).confidence).toBe('high');
		expect(kdAdjust('high', 10).confidence).toBe('high');
		expect(kdAdjust('medium', 85).confidence).toBe('low');
		expect(kdAdjust('low', 85).confidence).toBe('low');
		expect(kdAdjust('medium', 50).confidence).toBe('medium');
		expect(kdAdjust('medium', null)).toEqual({ confidence: 'medium', label: '' });
	});
	it('the fruit score prefers the easier keyword for the same prize, and never goes negative', () => {
		expect(fruitScore(100, 10)).toBeGreaterThan(fruitScore(100, 40));
		expect(fruitScore(100, 0)).toBe(100);
		expect(fruitScore(100, 120)).toBe(0);
		expect(fruitScore(-5, 10)).toBe(0);
	});
});

let n = 0;
const item = (o: Partial<ActionItem>): ActionItem => ({ key: `v${n++}`, type: 'ctr-gap', siteId: 1, title: 't', why: 'w', how: 'h.', impact: 10, confidence: 'medium', effort: 'low', blocking: false, href: '/x', evidence: [], ...o });

describe('a varied plan', () => {
	it('takes at most two of a kind while other kinds wait, keeping queue order', () => {
		const list = [item({ key: 'a1' }), item({ key: 'a2' }), item({ key: 'a3' }), item({ key: 'a4' }), item({ key: 'b1', type: 'internal-link' }), item({ key: 'c1', type: 'questions' })];
		expect(pickVaried(list, 4).map((x) => x.key)).toEqual(['a1', 'a2', 'b1', 'c1']);
	});
	it('fills up with more of the same kind when nothing else is waiting', () => {
		const list = [item({ key: 'a1' }), item({ key: 'a2' }), item({ key: 'a3' }), item({ key: 'b1', type: 'request' })];
		expect(pickVaried(list, 4).map((x) => x.key)).toEqual(['a1', 'a2', 'a3', 'b1']);
		expect(planFrom({ open: list, hidden: [] }).quick.map((x) => x.key)).toEqual(['a1', 'a2', 'a3', 'b1']);
	});
});

describe('plan freshness', () => {
	it('a plan from an earlier half-day slot is stale; one from this slot is not', () => {
		const slot = Math.floor(Date.UTC(2026, 10, 29, 13) / PLAN_REFRESH_MS) * PLAN_REFRESH_MS; // 12:00 UTC
		expect(planStale(null, slot + 1000)).toBe(true);
		expect(planStale(slot + 60_000, slot + 3600_000)).toBe(false);
		expect(planStale(slot - 60_000, slot + 60_000)).toBe(true);
	});
	it('working the plan out records when, and the result is reused within the slot', () => {
		const a = actionsFor(site());
		const at = actionsComputedAt(1);
		expect(at).not.toBeNull();
		expect(planStale(at)).toBe(false);
		expect(actionsFor(site())).toEqual(a);
	});
});

describe('keyword difficulty in the findings and in Quick SEO wins', () => {
	it('stored KD shows on a striking-distance finding and moves its confidence', () => {
		const before = buildActions(site()).find((a) => a.type === 'striking');
		expect(before, 'the demo site has a striking-distance search').toBeDefined();
		const query = before!.key.slice('striking:'.length).toLowerCase();
		db().prepare('INSERT OR REPLACE INTO oseo_volumes (site_id, keyword, volume, kd, cpc, intent, fetched_at) VALUES (1, ?, 900, 12, NULL, NULL, ?)').run(query, Date.now());
		const after = buildActions(site()).find((a) => a.key === before!.key)!;
		expect(after.why).toMatch(/Keyword difficulty 12\/100 from OpenSEO \(easy\), about 900 searches a month/);
		expect(after.confidence).toBe(kdAdjust(before!.confidence, 12).confidence);
	});
	it('the low-competition group lists only searches with KD 30 or under at positions 4 to 20', () => {
		const g = quickWins(site(), 28).groups.find((x) => x.key === 'easy');
		expect(g, 'the KD stored above makes the group appear').toBeDefined();
		for (const r of g!.rows) {
			expect(Number(/KD (\d+)/.exec(r.detail)![1])).toBeLessThanOrEqual(30);
			const pos = Number(/position ([\d.]+)/.exec(r.detail)![1]);
			expect(pos).toBeGreaterThanOrEqual(4);
			expect(pos).toBeLessThanOrEqual(20);
		}
	});
});

describe('the monthly volume and difficulty refresh', () => {
	it('is off until switched on, runs once, and waits 30 days (a day after a failure)', async () => {
		expect(volumeAutoDue(site())).toBe(false);
		db().prepare('UPDATE sites SET oseo_volume_auto = 1 WHERE id = 1').run();
		expect(volumeAutoDue(site())).toBe(true);
		const calls: Record<string, unknown>[] = [];
		const ok: OseoApi = { async callTool(_name, args) { calls.push(args); return { keywords: (args.keywords as string[]).map((k) => ({ keyword: k, search_volume: 50, keyword_difficulty: 20 })) }; } };
		const now = Date.now();
		const r = await runVolumeAuto(1, 5, { api: ok, now });
		expect(r?.asked).toBeLessThanOrEqual(5);
		expect((calls[0].keywords as string[]).length).toBeLessThanOrEqual(5);
		expect(volumeAutoDue(site(), now + VOLUME_AUTO_MS - 1000)).toBe(false);
		expect(volumeAutoDue(site(), now + VOLUME_AUTO_MS + 1000)).toBe(true);
		const bad: OseoApi = { async callTool() { throw new Error('out of credits'); } };
		expect(await runVolumeAuto(1, 5, { api: bad, now })).toBeNull();
		expect(volumeAutoDue(site(), now + VOLUME_AUTO_RETRY_MS - 1000)).toBe(false);
		expect(volumeAutoDue(site(), now + VOLUME_AUTO_RETRY_MS + 1000)).toBe(true);
	});
	it('does nothing for a site not linked to OpenSEO', () => {
		db().prepare('UPDATE sites SET oseo_volume_auto = 1 WHERE id = 2').run();
		expect(volumeAutoDue(getSite(2)!)).toBe(false);
	});
});
