import { beforeEach, describe, expect, it } from 'vitest';
import { db, openDb } from '../src/lib/server/db';
import { joinWaitlist, listWaitlist, waitlistCount, waitlistCsv, waitlistLimited, WAITLIST_PER_HOUR } from '../src/lib/server/waitlist';
import { load } from '../src/routes/waitlist/+page.server';
import { POST } from '../src/routes/api/waitlist/+server';
import { crossSiteRefused, siteFormAllowed } from '../src/lib/server/guard';

/** The hosted plan is not open, so seoconsole.app collects a waitlist: a plain cross-origin form that lands here. */
const post = (body: BodyInit, headers: Record<string, string> = {}) =>
	(POST as unknown as (e: unknown) => Promise<Response>)({ request: new Request('http://localhost/api/waitlist', { method: 'POST', body, headers }), getClientAddress: () => '203.0.113.' + Math.floor(Math.random() * 250) });
const form = (o: Record<string, string>) => {
	const f = new FormData();
	for (const [k, v] of Object.entries(o)) f.set(k, v);
	return f;
};

beforeEach(() => {
	delete process.env.DIGEST_WEBHOOK_URL;
	globalThis.__openSiteConsoleDb = openDb(':memory:');
});

describe('waitlist', () => {
	it('stores an address once, whatever its case', () => {
		expect(joinWaitlist('Person@Example.com', '/')).toEqual({ ok: true, added: true });
		expect(joinWaitlist('person@example.com ', '/')).toEqual({ ok: true, added: false });
		expect(waitlistCount()).toBe(1);
	});

	it('refuses what is not an email address', () => {
		for (const bad of ['', 'nope', 'a@b', '<x>@y.com', 'x'.repeat(250) + '@e.com']) expect(joinWaitlist(bad, null).ok).toBe(false);
		expect(waitlistCount()).toBe(0);
	});

	it('limits one address to a few tries an hour', () => {
		for (let i = 0; i < WAITLIST_PER_HOUR; i++) expect(waitlistLimited('198.51.100.7', 1_000)).toBe(false);
		expect(waitlistLimited('198.51.100.7', 1_000)).toBe(true);
		expect(waitlistLimited('198.51.100.7', 1_000 + 3600_001)).toBe(false);
	});

	it('answers the plain form with a redirect back to the site', async () => {
		const ok = await post(form({ email: 'a@example.com' }), { referer: 'https://seoconsole.app/' });
		expect(ok.status).toBe(303);
		expect(ok.headers.get('location')).toBe('https://seoconsole.app/#waitlist-thanks');
		expect(db().prepare('SELECT email, source FROM waitlist').get()).toEqual({ email: 'a@example.com', source: '/' });
		const bad = await post(form({ email: 'nope' }));
		expect(bad.headers.get('location')).toBe('https://seoconsole.app/#waitlist-error');
	});

	it('answers JSON with JSON, and quietly ignores a filled-in trap field', async () => {
		const r = await post(JSON.stringify({ email: 'b@example.com' }), { 'content-type': 'application/json' });
		expect(r.status).toBe(200);
		expect(await r.json()).toEqual({ ok: true });
		const bot = await post(form({ email: 'bot@example.com', company: 'Spam Inc' }));
		expect(bot.headers.get('location')).toBe('https://seoconsole.app/#waitlist-thanks');
		expect(waitlistCount()).toBe(1);
	});

	it('lets only the marketing site post the form across sites, and only to /api/waitlist', () => {
		const refused = (path: string, origin: string | null) =>
			crossSiteRefused({ method: 'POST', origin, secFetchSite: 'same-site', contentType: 'application/x-www-form-urlencoded', urlOrigin: 'https://app.seoconsole.app', programEndpoint: siteFormAllowed(path, origin) });
		expect(refused('/api/waitlist', 'https://seoconsole.app')).toBe(false);
		expect(refused('/api/waitlist', 'https://www.seoconsole.app')).toBe(false);
		expect(refused('/api/waitlist', 'https://evil.example')).toBe(true);
		expect(refused('/api/waitlist', null)).toBe(true);
		// every other route keeps refusing the marketing site's origin
		expect(refused('/team', 'https://seoconsole.app')).toBe(true);
		expect(refused('/login', 'https://seoconsole.app')).toBe(true);
	});

	it('the Waitlist page lists addresses newest first, for the owner and admins only', () => {
		joinWaitlist('first@example.com', '/', 1_000);
		joinWaitlist('second@example.com', '/search-console/', 2_000);
		expect(listWaitlist().map((r) => r.email)).toEqual(['second@example.com', 'first@example.com']);
		const as = (role: string) => (load as unknown as (e: unknown) => Record<string, unknown>)({ locals: { user: { id: 1, name: 'x', email: 'x@example.com', role, siteIds: null } } });
		const page = as('admin');
		expect(page.total).toBe(2);
		expect(String(page.csv).split('\n')[0]).toBe('email,joined,page');
		expect(as('owner').total).toBe(2);
		for (const role of ['editor', 'viewer']) expect(() => as(role), role).toThrow();
	});

	it('makes cells that a spreadsheet would run as a formula safe in the CSV', () => {
		const csv = waitlistCsv([{ email: '=cmd@example.com', source: '+x', createdAt: 0 }]);
		expect(csv).toContain("'=cmd@example.com");
		expect(csv).toContain("'+x");
	});
});
