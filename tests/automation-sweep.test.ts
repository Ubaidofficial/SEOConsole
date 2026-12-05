import { beforeEach, describe, expect, it } from 'vitest';
import { db, openDb } from '../src/lib/server/db';
import { addDays, pacificToday } from '../src/lib/server/dates';
import { getSite } from '../src/lib/server/clients';
import { listAlerts, runAlertRules, unusualDays } from '../src/lib/server/alerts';
import { autoTrack, listTracked, trackSuggestions, AUTO_TRACK } from '../src/lib/server/ranktrack';
import { testFromDone, DONE_TESTS_PER_DAY } from '../src/lib/server/donetests';
import { listTests } from '../src/lib/server/seotests';
import { promptSuggestions, addPrompts } from '../src/lib/server/aivis';
import { cleanKey, removeChatKey, saveChatKey, storedChatKey, storedKeyFor } from '../src/lib/server/storedkeys';
import { chatSetupProblem, offeredProviders } from '../src/lib/server/chatconfig';
import { keyForm } from '../src/lib/server/chatkeyform';

/** The automation from the second page sweep: alerts, rank tracking, tests and prompts the app now starts by itself. */
beforeEach(() => {
	process.env.SCHEDULER = '0';
	globalThis.__openSiteConsoleDb = openDb(':memory:');
});

const END = '2026-11-15';
function makeSite(daily: (i: number) => number = () => 100, days = 120, host = 'greenleaf.example'): number {
	const d = db();
	d.prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (1, 'sub', 'a@example.com', 0)").run();
	const id = Number(d.prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, created_at) VALUES (1, ?, 'siteOwner', ?, ?, 1, 0)").run(`https://${host}/`, END, addDays(END, -(days - 1))).lastInsertRowid);
	const ins = d.prepare('INSERT OR REPLACE INTO site_daily (site_id, date, clicks, impressions, position) VALUES (?,?,?,?,?)');
	for (let i = 0; i < days; i++) ins.run(id, addDays(END, -i), daily(i), 20_000, 5);
	return id;
}
/** Search Analytics rows on each of the last `n` days: [query, page, clicks, impressions, position]. */
const rows = (id: number, list: [string, string, number, number, number][], n = 28) => {
	const ins = db().prepare("INSERT OR REPLACE INTO sa_rows (site_id, date, query, page, country, device, clicks, impressions, position) VALUES (?,?,?,?,'usa','DESKTOP',?,?,?)");
	for (let i = 0; i < n; i++) for (const [q, p, c, imp, pos] of list) ins.run(id, addDays(END, -i), q, p, c, imp, pos);
};

describe('unusual-day alert', () => {
	it('opens when one day falls far under what that weekday usually brings, even though the week as a whole is fine', async () => {
		const id = makeSite((i) => (i === 1 ? 20 : 100 + (i % 3)));
		expect(unusualDays(id, addDays(END, -6), END, 40)!.map((d) => d.date)).toEqual([addDays(END, -1)]);
		await runAlertRules({ siteIds: [id], now: Date.parse(END + 'T12:00:00Z') });
		const open = listAlerts({ siteIds: null, siteId: id, status: 'open' });
		expect(open.map((a) => a.kind)).toContain('unusual_day');
		expect(open.find((a) => a.kind === 'unusual_day')!.detail).toMatch(/20 clicks against about 10\d usual/);
		expect(open.map((a) => a.kind)).not.toContain('clicks_drop');
	});
	it('stays quiet on ordinary days, and says so when there is too little history for a baseline', () => {
		const id = makeSite((i) => 100 + (i % 5));
		expect(unusualDays(id, addDays(END, -6), END, 40)).toEqual([]);
		const young = makeSite(() => 100, 30, 'young.example');
		expect(unusualDays(young, addDays(END, -6), END, 40)).toBeNull();
	});
});

describe('rank tracking starts by itself', () => {
	it('suggests and auto-tracks the biggest non-brand searches at positions 3 to 20, once', () => {
		const id = makeSite();
		rows(id, [
			['greenleaf login', 'https://greenleaf.example/', 50, 900, 1.2], // brand: never suggested
			['garden shears', 'https://greenleaf.example/shears', 5, 800, 6],
			['best rakes', 'https://greenleaf.example/rakes', 9, 700, 1.5], // already at the top
			['lawn edging', 'https://greenleaf.example/edging', 1, 300, 14],
			['soil ph test', 'https://greenleaf.example/soil', 0, 200, 35] // page 4: too far down
		]);
		const site = getSite(id)!;
		expect(trackSuggestions(site).map((s) => s.query)).toEqual(['garden shears', 'best rakes', 'lawn edging']);
		expect(autoTrack(site)).toBe(2);
		expect(listTracked(id).map((t) => t.query).sort()).toEqual(['garden shears', 'lawn edging']);
		// removed by hand: never added back
		db().prepare('DELETE FROM tracked_queries WHERE site_id = ?').run(id);
		expect(autoTrack(site)).toBe(0);
		expect(listTracked(id)).toEqual([]);
		expect(AUTO_TRACK).toBeGreaterThan(0);
	});
	it('waits for data, and leaves a site that already tracks searches alone', () => {
		const id = makeSite();
		expect(autoTrack(getSite(id)!)).toBe(0); // no searches yet: tried again later
		rows(id, [['garden shears', 'https://greenleaf.example/shears', 5, 800, 6]]);
		db().prepare("INSERT INTO tracked_queries (site_id, query, added_at) VALUES (?, 'my own pick', 0)").run(id);
		expect(autoTrack(getSite(id)!)).toBe(0);
		expect(listTracked(id).map((t) => t.query)).toEqual(['my own pick']);
	});
});

describe('marking a page finding Done starts a test', () => {
	it('logs the change and starts one before/after test on that page, at most a few a day', () => {
		const id = makeSite();
		const pages = Array.from({ length: DONE_TESTS_PER_DAY + 2 }, (_, i) => `https://greenleaf.example/p${i}`);
		rows(id, pages.map((p, i) => [`q${i}`, p, 3, 100, 8] as [string, string, number, number, number]));
		const site = getSite(id)!;
		expect(testFromDone(site, 'striking:q0', 'A search')).toBeNull(); // about a search, not a page
		expect(testFromDone(site, `decay:${pages[0].replace('https://', '')}`, 'Refresh the page')).not.toBeNull();
		expect(testFromDone(site, `decay:${pages[0].replace('https://', '')}`, 'Refresh the page')).toBeNull(); // once per finding
		const t = listTests(id);
		expect(t).toHaveLength(1);
		expect(t[0]).toMatchObject({ name: 'Done: Refresh the page', kind: 'before_after', start_date: pacificToday() });
		expect(t[0].treatment).toMatchObject({ urls: [pages[0]] });
		expect((db().prepare("SELECT kind, page_prefix FROM annotations WHERE site_id = ?").get(id) as object)).toEqual({ kind: 'detected', page_prefix: pages[0] });
		for (const p of pages.slice(1)) testFromDone(site, `decay:${p.replace('https://', '')}`, 'x');
		expect(listTests(id)).toHaveLength(DONE_TESTS_PER_DAY);
	});
	it('needs enough clicks to judge, and respects the site switching automatic change-log entries off', () => {
		const id = makeSite();
		rows(id, [['q', 'https://greenleaf.example/quiet', 0, 50, 8]]);
		expect(testFromDone(getSite(id)!, 'decay:greenleaf.example/quiet', 'x')).toBeNull();
		rows(id, [['r', 'https://greenleaf.example/busy', 5, 50, 8]]);
		db().prepare('UPDATE sites SET changelog_auto = 0 WHERE id = ?').run(id);
		expect(testFromDone(getSite(id)!, 'decay:greenleaf.example/busy', 'x')).toBeNull();
		expect(listTests(id)).toEqual([]);
	});
});

describe('AI answers prompt suggestions', () => {
	it("offers the site's non-brand question searches that are not prompts yet", () => {
		const id = makeSite();
		rows(id, [
			['how to sharpen garden shears', 'https://greenleaf.example/shears', 1, 400, 6],
			['is greenleaf legit', 'https://greenleaf.example/', 1, 900, 1],
			['garden shears', 'https://greenleaf.example/shears', 1, 999, 6],
			['what is the best soil for roses', 'https://greenleaf.example/soil', 1, 300, 9]
		]);
		addPrompts(id, 'What is the best soil for roses');
		expect(promptSuggestions(getSite(id)!).map((p) => p.prompt)).toEqual(['how to sharpen garden shears']);
	});
});

describe('chat key pasted in the app', () => {
	it('is stored encrypted, used only when the environment has none, and can be removed', () => {
		const before = process.env.ANTHROPIC_API_KEY;
		delete process.env.ANTHROPIC_API_KEY;
		delete process.env.CHAT_PROVIDER;
		try {
			expect(chatSetupProblem()).not.toBeNull();
			expect(cleanKey('short')).toBeNull();
			expect(cleanKey(' "sk-ant-abcdefghijklmnop" ')).toBe('sk-ant-abcdefghijklmnop');
			expect(saveChatKey('anthropic', 'has spaces in it, not a key')).toHaveProperty('error');
			expect(saveChatKey('anthropic', 'sk-ant-abcdefghijklmnop')).toEqual({ ok: true });
			const raw = (db().prepare("SELECT value FROM kv WHERE key = 'chat_key_enc'").get() as { value: string }).value;
			expect(raw).not.toContain('sk-ant');
			expect(storedKeyFor('anthropic')).toBe('sk-ant-abcdefghijklmnop');
			expect(storedKeyFor('openai')).toBe('');
			expect(chatSetupProblem()).toBeNull();
			expect(offeredProviders()[0]).toMatchObject({ id: 'anthropic', apiKey: 'sk-ant-abcdefghijklmnop', keyName: 'the key saved in the app' });
			expect(keyForm('editor')).toBeNull();
			expect(keyForm('admin')).toMatchObject({ provider: { id: 'anthropic' }, saved: { savedAt: expect.any(Number) } });
			// a key in the environment wins
			process.env.ANTHROPIC_API_KEY = 'sk-ant-from-the-environment';
			expect(offeredProviders()[0].apiKey).toBe('sk-ant-from-the-environment');
			delete process.env.ANTHROPIC_API_KEY;
			removeChatKey();
			expect(storedChatKey()).toBeNull();
			expect(chatSetupProblem()).not.toBeNull();
		} finally {
			if (before === undefined) delete process.env.ANTHROPIC_API_KEY;
			else process.env.ANTHROPIC_API_KEY = before;
		}
	});
});
