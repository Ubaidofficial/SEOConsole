import { beforeAll, describe, expect, it } from 'vitest';
import { db, openDb } from '../src/lib/server/db';
import { ensureDemoAccounts } from '../src/lib/server/accounts';
import { syncSite } from '../src/lib/server/sync';
import { DemoClient } from '../src/lib/server/demo';
import { getSite } from '../src/lib/server/clients';
import { closeOldGoodNews } from '../src/lib/server/alerts';
import { ONPAGE_RECHECK_MS, pagesToCheck, weeklyOnPagePages } from '../src/lib/server/onpage';
import { getVerificationToken, pendingVerifications, retryPendingVerifications, RETRY_FOR_MS, verificationRetryDue } from '../src/lib/server/siteverify';

beforeAll(async () => {
	process.env.DEMO_MODE = '1';
	process.env.SCHEDULER = '0';
	globalThis.__openSiteConsoleDb = openDb(':memory:');
	await ensureDemoAccounts();
	const client = new DemoClient('demo-a');
	let guard = 0;
	await syncSite(1, { client, backfillChunkDays: 120 });
	while (!getSite(1)!.backfill_done && guard++ < 12) await syncSite(1, { client, backfillChunkDays: 120 });
}, 180_000);

describe('good-news alerts close by themselves', () => {
	it('after a week; problems and fresh good news stay open', () => {
		const now = Date.UTC(2026, 11, 5);
		const ins = db().prepare("INSERT INTO alert_events (site_id, rule_id, kind, positive, title, detail, opened_at, updated_at) VALUES (1, NULL, 'clicks_up', ?, ?, '', ?, ?)");
		const day = 86_400_000;
		const oldGood = Number(ins.run(1, 'old good', now - 8 * day, now - 8 * day).lastInsertRowid);
		const newGood = Number(ins.run(1, 'new good', now - 2 * day, now - 2 * day).lastInsertRowid);
		const oldBad = Number(ins.run(0, 'old problem', now - 30 * day, now - 30 * day).lastInsertRowid);
		expect(closeOldGoodNews(now)).toBe(1);
		const st = (id: number) => db().prepare('SELECT status, closed_by FROM alert_events WHERE id = ?').get(id) as { status: string; closed_by: string | null };
		expect(st(oldGood)).toEqual({ status: 'resolved', closed_by: 'auto (good news, 7 days)' });
		expect(st(newGood).status).toBe('open');
		expect(st(oldBad).status).toBe('open');
		process.env.ALERT_GOOD_NEWS_DAYS = '0';
		expect(closeOldGoodNews(now + 30 * day)).toBe(0); // 0 keeps good news open
		delete process.env.ALERT_GOOD_NEWS_DAYS;
	});
});

describe('weekly on-page check', () => {
	it('picks the top pages never checked or checked over a week ago, and skips one checked by hand', () => {
		const top = pagesToCheck(1, 15);
		expect(top.length).toBeGreaterThan(2);
		const now = Date.now();
		expect(weeklyOnPagePages(1, 15, now)).toEqual(top);
		const put = db().prepare("INSERT OR REPLACE INTO onpage_checks (site_id, url, checked_at, payload) VALUES (1, ?, ?, '{}')");
		put.run(top[0], now - 86_400_000); // checked yesterday
		put.run(top[1], now - ONPAGE_RECHECK_MS - 1); // over a week ago
		const due = weeklyOnPagePages(1, 15, now);
		expect(due).not.toContain(top[0]);
		expect(due).toContain(top[1]);
	});
});

describe('site-ownership tokens are retried', () => {
	it('remembers a handed-out token, verifies it on the hourly retry, and forgets it once found', async () => {
		await getVerificationToken(1, 'https://new-site.example/', 'META');
		expect(pendingVerifications().map((p) => p.property)).toContain('https://new-site.example/');
		expect(verificationRetryDue()).toBe(true);
		const r = await retryPendingVerifications();
		expect(r.verified).toContain('https://new-site.example/');
		expect(pendingVerifications().some((p) => p.property === 'https://new-site.example/')).toBe(false);
	});

	it('records a failed try, waits an hour before the next, and drops tokens older than 48 hours', async () => {
		const now = Date.now();
		const ins = db().prepare('INSERT INTO pending_verifications (account_id, property, method, created_at) VALUES (1, ?, ?, ?)');
		ins.run('sc-domain:wrong-method.example', 'META', now); // a domain cannot use META: Google would refuse it the same way
		ins.run('sc-domain:stale.example', 'DNS_TXT', now - RETRY_FOR_MS - 1);
		const r = await retryPendingVerifications({ now });
		expect(r.verified).toEqual([]);
		const row = pendingVerifications(now).find((p) => p.property === 'sc-domain:wrong-method.example')!;
		expect(row.tries).toBe(1);
		expect(row.lastError).toMatch(/DNS/);
		expect(verificationRetryDue(now + 60_000)).toBe(false);
		expect(verificationRetryDue(now + 3600_001)).toBe(true);
		expect(db().prepare("SELECT 1 FROM pending_verifications WHERE property = 'sc-domain:stale.example'").get()).toBeUndefined();
	});
});
