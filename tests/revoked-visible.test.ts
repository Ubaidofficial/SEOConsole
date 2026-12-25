import { beforeEach, describe, expect, it, vi } from 'vitest';

/** When Google withdraws an account's permission, readers of the MCP must be told so, not shown skips or old answers as fresh. */
const fake: { inspectUrl?: (siteUrl: string, url: string) => Promise<unknown> } = {};
vi.mock('../src/lib/server/clients', async (orig) => {
	const m = await orig<typeof import('../src/lib/server/clients')>();
	return { ...m, clientForSite: (id: number) => ({ client: fake, site: m.getSite(id)! }) };
});

const { db, openDb } = await import('../src/lib/server/db');
const { runContractChecks } = await import('../src/lib/server/contracts');
const { createApiKey } = await import('../src/lib/server/apikeys');
const { handleMcp, resetRateLimits } = await import('../src/lib/server/mcp');

beforeEach(() => {
	process.env.SCHEDULER = '0';
	delete process.env.DEMO_MODE;
	delete process.env.READ_ONLY;
	globalThis.__openSiteConsoleDb = openDb(':memory:');
	delete fake.inspectUrl;
	resetRateLimits();
});

function revokedSite() {
	db().prepare("INSERT INTO accounts (id, google_sub, email, status, is_demo, created_at) VALUES (1, 'sub1', 'owner@example.com', 'revoked', 0, 0)").run();
	db().prepare("INSERT INTO sites (id, account_id, site_url, permission, synced_through, hidden, created_at) VALUES (1, 1, 'https://example.com/', 'siteOwner', '2026-11-20', 0, 0)").run();
}

describe('a revoked Google account', () => {
	it('makes the live API checks fail with "reconnect", not skip as if nothing were connected, and never calls Google', async () => {
		revokedSite();
		const called: string[] = [];
		const fetchImpl = (async (input: RequestInfo | URL) => {
			const url = String(input);
			if (url.includes('googleapis.com')) called.push(url);
			if (url.includes('status.search.google.com')) return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
			return new Response('{}', { status: 404 });
		}) as typeof fetch;
		const r = await runContractChecks({ fetchImpl, notify: false, now: 1000, only: ['gsc.sites', 'gsc.searchAnalytics', 'gsc.sitemaps', 'gsc.urlInspection'] });
		for (const p of r) {
			expect(p.status, p.probe).toBe('error');
			expect(p.message, p.probe).toMatch(/Reconnect it on the Accounts page/);
		}
		expect(called).toEqual([]);
	});

	it('inspect_url says the answer is the stored one and why it was not refreshed', async () => {
		revokedSite();
		const old = Date.UTC(2026, 10, 14);
		db().prepare('INSERT INTO url_inspections (site_id, url, fetched_at, result) VALUES (?,?,?,?)').run(1, 'https://example.com/', old, JSON.stringify({ indexStatusResult: { verdict: 'PASS', coverageState: 'Submitted and indexed' } }));
		fake.inspectUrl = async () => {
			throw new Error('Token has been expired or revoked.');
		};
		const key = createApiKey('revoked-read', null).key;
		const res = await handleMcp(new Request('http://x/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'inspect_url', arguments: { site: '1', urls: ['https://example.com/'], refresh: true } } }) }));
		const out = JSON.parse((await res.json()).result.content[0].text) as { results: { fromCache: boolean; checkedAt: string; liveCheckFailed?: string }[] };
		expect(out.results[0].fromCache).toBe(true);
		expect(out.results[0].checkedAt).toBe(new Date(old).toISOString());
		expect(out.results[0].liveCheckFailed).toBeTruthy();
	});
});
