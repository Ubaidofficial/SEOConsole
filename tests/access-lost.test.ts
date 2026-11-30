import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A property the connected Google account can no longer see used to leave every list without a word (sourcetrack.ai, 2026-11-29).
 * The property sync now opens a "Search Console access lost" alert when that happens to a site that was syncing, and ends it when
 * access comes back.
 */
let listed: { siteUrl: string; permissionLevel: string }[] = [];
vi.mock('../src/lib/server/clients', async (orig) => ({
	...(await orig<typeof import('../src/lib/server/clients')>()),
	clientForAccount: () => ({ listSites: async () => listed })
}));

const { db, openDb } = await import('../src/lib/server/db');
const { syncAccountSites } = await import('../src/lib/server/accounts');
const { listAlerts, sitesWithoutAccess, alertFix } = await import('../src/lib/server/alerts');

const events = () => db().prepare("SELECT site_id, kind, status, active, title, detail FROM alert_events WHERE kind = 'access_lost' ORDER BY id").all() as { site_id: number; kind: string; status: string; active: number; title: string; detail: string }[];

beforeEach(() => {
	process.env.SCHEDULER = '0';
	delete process.env.DEMO_MODE;
	globalThis.__openSiteConsoleDb = openDb(':memory:');
	const d = db();
	d.prepare("INSERT INTO accounts (id, google_sub, email, status, created_at) VALUES (1, 's', 'o@example.com', 'active', 1)").run();
	const ins = d.prepare('INSERT INTO sites (id, account_id, site_url, permission, hidden, synced_through, created_at) VALUES (?, 1, ?, ?, ?, ?, 1)');
	ins.run(1, 'sc-domain:a.example', 'siteOwner', 0, '2026-11-28');
	ins.run(2, 'sc-domain:b.example', 'siteFullUser', 0, '2026-11-28');
	ins.run(3, 'sc-domain:hidden.example', 'siteOwner', 1, '2026-11-28');
	ins.run(4, 'sc-domain:never-synced.example', 'siteOwner', 0, null);
	listed = [
		{ siteUrl: 'sc-domain:a.example', permissionLevel: 'siteOwner' },
		{ siteUrl: 'sc-domain:b.example', permissionLevel: 'siteFullUser' },
		{ siteUrl: 'sc-domain:hidden.example', permissionLevel: 'siteOwner' },
		{ siteUrl: 'sc-domain:never-synced.example', permissionLevel: 'siteOwner' }
	];
});

describe('Search Console access lost', () => {
	it('says nothing while every property is still listed', async () => {
		await syncAccountSites(1);
		expect(events()).toEqual([]);
	});

	it('opens one alert when Google stops listing a site that was syncing, and keeps it to one on later syncs', async () => {
		listed = listed.filter((s) => s.siteUrl !== 'sc-domain:a.example');
		await syncAccountSites(1);
		await syncAccountSites(1);
		const e = events();
		expect(e).toHaveLength(1);
		expect(e[0]).toMatchObject({ site_id: 1, status: 'open', active: 1, title: 'Search Console access lost' });
		expect(e[0].detail).toContain('no longer lists');
		// the site has left the visible lists, but an unscoped alert list still carries its alert
		expect(sitesWithoutAccess()).toEqual([1]);
		expect(listAlerts({ siteIds: sitesWithoutAccess(), status: 'open' }).map((a) => a.title)).toEqual(['Search Console access lost']);
		expect(alertFix('access_lost', 1).href).toBe('/connect');
	});

	it('also opens it when the account becomes an unverified user, with advice to verify again', async () => {
		listed = listed.map((s) => (s.siteUrl === 'sc-domain:b.example' ? { ...s, permissionLevel: 'siteUnverifiedUser' } : s));
		await syncAccountSites(1);
		const e = events();
		expect(e).toHaveLength(1);
		expect(e[0].site_id).toBe(2);
		expect(e[0].detail).toContain('Verify ownership again');
	});

	it('ends the alert by itself when access comes back', async () => {
		const all = listed;
		listed = all.filter((s) => s.siteUrl !== 'sc-domain:a.example');
		await syncAccountSites(1);
		listed = all;
		await syncAccountSites(1);
		expect(events()[0]).toMatchObject({ status: 'cleared', active: 0 });
		expect(sitesWithoutAccess()).toEqual([]);
	});

	it('stays quiet for hidden sites and for sites that never synced', async () => {
		listed = listed.filter((s) => !['sc-domain:hidden.example', 'sc-domain:never-synced.example'].includes(s.siteUrl));
		await syncAccountSites(1);
		expect(events()).toEqual([]);
	});
});
