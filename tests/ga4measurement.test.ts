import { beforeAll, describe, expect, it, vi } from 'vitest';
import { db, openDb } from '../src/lib/server/db';
import { ensureDemoAccounts, upsertGoogleAccount } from '../src/lib/server/accounts';
import { autoMatchGa4 } from '../src/lib/server/connect';
import { queueDepth } from '../src/lib/server/jobs';
import { linksFor } from '../src/lib/server/links';
import { checkSwitches, demoEm, enhancedMeasurement, realEmAdmin, type EmAdmin } from '../src/lib/server/ga4measurement';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const drain = async () => {
	const end = Date.now() + 30_000;
	while (Date.now() < end && queueDepth().active + queueDepth().waiting > 0) await new Promise((r) => setTimeout(r, 25));
};

describe('the settings argument', () => {
	it('takes known switches with true/false only', () => {
		expect(checkSwitches({ outboundClicks: true, scrolls: false })).toEqual({ outboundClicks: true, scrolls: false });
		expect(checkSwitches(undefined)).toEqual({});
		expect(checkSwitches({ outbound: true })).toMatchObject({ error: expect.stringMatching(/Unknown switch "outbound"/) });
		expect(checkSwitches({ outboundClicks: 'yes' })).toMatchObject({ error: expect.stringMatching(/true or false/) });
		expect(checkSwitches(['outboundClicks'])).toMatchObject({ error: expect.any(String) });
	});
});

describe('the real client', () => {
	it('lists web streams, reads the settings and patches only the switches given, named in the update mask', async () => {
		globalThis.__openSiteConsoleDb = openDb(':memory:');
		const id = upsertGoogleAccount({ sub: 's', email: 'a@b.c', accessToken: 'AT', refreshToken: 'RT', expiresIn: 3600, scope: 'analytics.edit' });
		const calls: { url: string; method: string; body?: any }[] = [];
		const f = vi.fn(async (u: string, init?: RequestInit) => {
			calls.push({ url: u, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined });
			if (u.includes('/dataStreams?')) return json({ dataStreams: [
				{ name: 'properties/5/dataStreams/9', type: 'WEB_DATA_STREAM', displayName: 'Site', webStreamData: { measurementId: 'G-ABC123', defaultUri: 'https://x.test' } },
				{ name: 'properties/5/dataStreams/10', type: 'ANDROID_APP_DATA_STREAM', displayName: 'App' }
			] });
			if (init?.method === 'PATCH') return json({ name: 'properties/5/dataStreams/9/enhancedMeasurementSettings', streamEnabled: true, outboundClicksEnabled: true });
			return json({ name: 'properties/5/dataStreams/9/enhancedMeasurementSettings', streamEnabled: true, scrollsEnabled: true });
		});
		const admin = realEmAdmin(id, { fetchImpl: f as never });
		expect(await admin.webStreams('properties/5')).toEqual([{ stream: 'properties/5/dataStreams/9', displayName: 'Site', measurementId: 'G-ABC123', uri: 'https://x.test' }]);
		expect(await admin.get('properties/5/dataStreams/9')).toMatchObject({ stream: true, scrolls: true, outboundClicks: false });
		expect(calls.at(-1)).toMatchObject({ method: 'GET', url: 'https://analyticsadmin.googleapis.com/v1alpha/properties/5/dataStreams/9/enhancedMeasurementSettings' });
		expect(await admin.update('properties/5/dataStreams/9', { outboundClicks: true })).toMatchObject({ outboundClicks: true });
		expect(calls.at(-1)).toEqual({
			method: 'PATCH',
			url: 'https://analyticsadmin.googleapis.com/v1alpha/properties/5/dataStreams/9/enhancedMeasurementSettings?updateMask=outboundClicksEnabled',
			body: { outboundClicksEnabled: true }
		});
	});
});

describe('preview and apply on demo data', () => {
	let siteId = 0;
	beforeAll(async () => {
		process.env.DEMO_MODE = '1';
		process.env.SCHEDULER = '0';
		delete process.env.READ_ONLY;
		globalThis.__openSiteConsoleDb = openDb(':memory:');
		await ensureDemoAccounts();
		await autoMatchGa4();
		await drain();
		siteId = (db().prepare("SELECT id FROM sites WHERE site_url LIKE '%greenleaf%'").get() as { id: number }).id;
		expect(linksFor(siteId).ga4).toBeTruthy();
	}, 120_000);

	it('the preview shows the switches and what would change, and changes nothing', async () => {
		demoEm.clear();
		const r = await enhancedMeasurement(siteId, { settings: { outboundClicks: false, scrolls: true } });
		expect(r).toMatchObject({ ok: true, applied: false, changes: { outboundClicks: false } });
		expect(r.current).toMatchObject({ stream: true, outboundClicks: true, scrolls: true });
		expect(demoEm.size).toBe(0);
	});

	it('apply changes only the switches that differ, writes the audit log, and a second call has nothing to do', async () => {
		demoEm.clear();
		const r = await enhancedMeasurement(siteId, { settings: { outboundClicks: false, scrolls: true }, apply: true });
		expect(r).toMatchObject({ ok: true, applied: true, changes: { outboundClicks: false }, after: { outboundClicks: false, scrolls: true } });
		const log = db().prepare("SELECT detail FROM audit_log WHERE action = 'ga4.enhanced_measurement_updated'").all() as { detail: string }[];
		expect(log.at(-1)?.detail).toMatch(/^G-.+: outboundClicks=false$/);
		expect(await enhancedMeasurement(siteId, { settings: { outboundClicks: false }, apply: true })).toMatchObject({ ok: true, applied: false, changes: {} });
	});

	it('says when the main switch is off, so the others collect nothing', async () => {
		demoEm.clear();
		const r = await enhancedMeasurement(siteId, { settings: { stream: false } });
		expect(r.note).toMatch(/main switch/);
	});

	it('refuses to change a property the account can only read, and names the stream when there are several', async () => {
		const acc = linksFor(siteId).ga4!.account_id!;
		db().prepare('UPDATE accounts SET is_demo = 0, scopes = ? WHERE id = ?').run('https://www.googleapis.com/auth/analytics.readonly', acc);
		const settings = new Map<string, boolean>();
		const admin: EmAdmin = {
			webStreams: async () => [{ stream: 'properties/1/dataStreams/1', displayName: 'A', measurementId: 'G-AAAA1', uri: '' }, { stream: 'properties/1/dataStreams/2', displayName: 'B', measurementId: 'G-BBBB2', uri: '' }],
			get: async () => ({ stream: true, outboundClicks: settings.get('o') ?? false }),
			update: async () => { throw new Error('must not be called'); }
		};
		expect(await enhancedMeasurement(siteId, { settings: { outboundClicks: true }, apply: true, admin })).toMatchObject({ ok: false, error: expect.stringMatching(/2 web streams \(G-AAAA1, G-BBBB2\)/) });
		expect(await enhancedMeasurement(siteId, { settings: { outboundClicks: true }, apply: true, admin, measurementId: 'g-bbbb2' })).toMatchObject({ ok: false, needsGrant: true, changes: { outboundClicks: true } });
		db().prepare('UPDATE accounts SET is_demo = 1 WHERE id = ?').run(acc);
	});
});
