import { beforeEach, describe, expect, it } from 'vitest';

/**
 * Search Console's notices. Its API has no messages inbox, so (1) what the API does expose is turned into alerts (the sitemap report's
 * errors, beside "access lost" and "pages leaving Google"), and (2) the emails Google sends are taken in from forwarding and become
 * alerts on the site they name.
 */
const { db, openDb } = await import('../src/lib/server/db');
const { readSitemapReport } = await import('../src/lib/server/gscnotices');
const { runAlertRules, listAlerts, alertCards, ALERT_FIX, ensureBuiltinRules } = await import('../src/lib/server/alerts');
const { parseInbound, parseMime, ingestEmail, matchSite, recentMessages, summarize, tokenOk, classify } = await import('../src/lib/server/gscmail');
const { POST } = await import('../src/routes/api/inbound/search-console/+server');

const TOKEN = 'a-long-random-inbound-token-123';

beforeEach(() => {
	process.env.SCHEDULER = '0';
	delete process.env.DEMO_MODE;
	delete process.env.INBOUND_EMAIL_TOKEN;
	delete process.env.DIGEST_WEBHOOK_URL;
	delete process.env.SMTP_URL;
	globalThis.__openSiteConsoleDb = openDb(':memory:');
	const d = db();
	d.prepare("INSERT INTO accounts (id, google_sub, email, status, created_at) VALUES (1, 's', 'o@example.com', 'active', 1)").run();
	const ins = d.prepare("INSERT INTO sites (id, account_id, site_url, permission, synced_through, created_at) VALUES (?, 1, ?, 'siteOwner', '2026-11-28', 1)");
	ins.run(1, 'sc-domain:example.com');
	ins.run(2, 'https://www.example.com/');
	ins.run(3, 'https://shop.other.org/');
});

const sitemap = (errors: number, warnings = 0) => [
	{ path: 'https://example.com/sitemap.xml', errors, warnings, isPending: false, lastDownloaded: '2026-11-27T10:00:00Z' },
	{ path: 'https://example.com/news.xml', errors: 0, warnings: 0 }
];
const open = (kind: string) => listAlerts({ siteIds: null, siteId: 1, status: 'all' }).filter((a) => a.kind === kind);

describe('sitemap errors from the Search Console API', () => {
	it('stays quiet until the report has been read, and while it has no errors', async () => {
		await runAlertRules({ siteIds: [1] });
		expect(open('sitemap_errors')).toEqual([]);
		await readSitemapReport({ listSitemaps: async () => sitemap(0, 4) }, 1, 'sc-domain:example.com');
		await runAlertRules({ siteIds: [1] });
		expect(open('sitemap_errors')).toEqual([]);
	});

	it('opens one alert when a sitemap has errors, with the sitemap named, and ends it when they are fixed', async () => {
		await readSitemapReport({ listSitemaps: async () => sitemap(3, 2) }, 1, 'sc-domain:example.com');
		await runAlertRules({ siteIds: [1] });
		await runAlertRules({ siteIds: [1] });
		const a = open('sitemap_errors');
		expect(a).toHaveLength(1);
		expect(a[0]).toMatchObject({ status: 'open', active: true, title: 'Sitemap errors' });
		expect(a[0].detail).toContain('https://example.com/sitemap.xml (3 errors)');
		expect(a[0].detail).toContain('1 of 2 sitemaps');
		const card = alertCards(a)[a[0].id];
		expect(card.fix).toEqual({ href: '/sites/1/sitemaps', label: 'Open Sitemaps' });
		expect(card.facts).toEqual([{ label: 'Sitemaps with errors', value: '1 of 2' }, { label: 'Errors', value: '3' }, { label: 'Warnings', value: '2' }]);
		await readSitemapReport({ listSitemaps: async () => sitemap(0) }, 1, 'sc-domain:example.com');
		await runAlertRules({ siteIds: [1] });
		expect(open('sitemap_errors')[0]).toMatchObject({ status: 'cleared', active: false });
	});

	it('keeps the last report when the API call fails, so a passing error neither opens nor ends the alert', async () => {
		await readSitemapReport({ listSitemaps: async () => sitemap(2) }, 1, 'sc-domain:example.com');
		expect(await readSitemapReport({ listSitemaps: async () => { throw new Error('503'); } }, 1, 'sc-domain:example.com')).toBe(false);
		await runAlertRules({ siteIds: [1] });
		expect(open('sitemap_errors')).toHaveLength(1);
	});

	it('respects the threshold and the on/off switch', async () => {
		await readSitemapReport({ listSitemaps: async () => sitemap(2) }, 1, 'sc-domain:example.com');
		ensureBuiltinRules(1);
		db().prepare("UPDATE alert_rules SET threshold = 5 WHERE site_id = 1 AND kind = 'sitemap_errors'").run();
		await runAlertRules({ siteIds: [1] });
		expect(open('sitemap_errors')).toEqual([]);
		db().prepare("UPDATE alert_rules SET threshold = 1, enabled = 0 WHERE site_id = 1 AND kind = 'sitemap_errors'").run();
		await runAlertRules({ siteIds: [1] });
		expect(open('sitemap_errors')).toEqual([]);
	});

	it('the sync reads the report (a client without it is fine)', async () => {
		expect(await readSitemapReport({} as never, 1, 'x')).toBe(false);
		expect(ALERT_FIX.sitemap_errors.tab).toBe('/sitemaps');
	});
});

const SC_TEXT = `Search Console

To the owner of https://www.example.com/:

Search Console has identified that your site is affected by 1 new Page indexing issue.

Top issue: Server error (5xx)

Fix Page indexing issues
https://search.google.com/search-console/index?resource_id=https%3A%2F%2Fwww.example.com%2F&utm_source=wnc

Google LLC, 1600 Amphitheatre Parkway`;

describe('reading forwarded emails', () => {
	it('reads Postmark, generic JSON and Mailgun bodies', () => {
		const pm = parseInbound('application/json', JSON.stringify({ From: 'Google Search Console <sc-noreply@google.com>', Subject: 'New issue', TextBody: 'hi', HtmlBody: '', Headers: [{ Name: 'Message-ID', Value: '<abc@google.com>' }] }));
		expect(pm).toMatchObject({ from: 'Google Search Console <sc-noreply@google.com>', subject: 'New issue', text: 'hi', messageId: '<abc@google.com>' });
		expect(parseInbound('application/json', JSON.stringify({ from: 'a@b.c', subject: 's', text: 't', messageId: 'm1' }))?.messageId).toBe('m1');
		expect(parseInbound('multipart/form-data', { sender: 'sc-noreply@google.com', subject: 'S', 'body-plain': 'P', 'Message-Id': '<x>' })).toMatchObject({ from: 'sc-noreply@google.com', text: 'P', messageId: '<x>' });
		expect(parseInbound('application/json', 'not json')).toBeNull();
		expect(parseInbound('application/json', '{}')).toBeNull();
	});

	it('reads a raw MIME message: encoded subject, multipart, quoted-printable and base64 parts', () => {
		const raw = [
			'From: =?UTF-8?Q?Google_Search_Console?= <sc-noreply@google.com>',
			'Subject: =?UTF-8?B?TmV3IHJlYXNvbiDigJMgdGVzdA==?=',
			'Message-ID: <m-1@google.com>',
			'Content-Type: multipart/alternative; boundary="b1"',
			'',
			'--b1',
			'Content-Type: text/plain; charset=UTF-8',
			'Content-Transfer-Encoding: quoted-printable',
			'',
			'Line one =E2=80=93 dash and a soft=',
			' break',
			'--b1',
			'Content-Type: text/html; charset=UTF-8',
			'Content-Transfer-Encoding: base64',
			'',
			Buffer.from('<p>Hello <a href="https://search.google.com/search-console?resource_id=sc-domain%3Aexample.com">x</a></p>').toString('base64'),
			'--b1--',
			''
		].join('\r\n');
		const e = parseMime(raw)!;
		expect(e.from).toBe('Google Search Console <sc-noreply@google.com>');
		expect(e.subject).toBe('New reason – test');
		expect(e.messageId).toBe('<m-1@google.com>');
		expect(e.text).toContain('Line one – dash and a soft break');
		expect(e.html).toContain('resource_id=sc-domain%3Aexample.com');
		expect(parseInbound('message/rfc822', raw)?.subject).toBe('New reason – test');
		expect(parseInbound('application/json', JSON.stringify({ raw }))?.subject).toBe('New reason – test');
	});

	it('tells Search Console mail, Gmail forwarding confirmations and anything else apart', () => {
		expect(classify('sc-noreply@google.com', 'x', '')).toBe('message');
		expect(classify('forwarding-noreply@google.com', '(#123456789) Gmail Forwarding Confirmation', '')).toBe('forwarding');
		expect(classify('someone@evil.example', 'Search Console: manual action', 'Search Console')).toBe('ignored');
	});

	it('matches the property: the Search Console link first, then the address, then the most specific host', () => {
		const sites = [{ id: 1, site_url: 'sc-domain:example.com' }, { id: 2, site_url: 'https://www.example.com/' }, { id: 3, site_url: 'https://shop.other.org/' }];
		expect(matchSite(sites, ['sc-domain:example.com'], 'about https://www.example.com/')?.site.id).toBe(1);
		expect(matchSite(sites, [], 'To the owner of https://www.example.com/:')?.site.id).toBe(2);
		expect(matchSite(sites, [], 'for site blog.example.com.')?.site.id).toBe(1);
		expect(matchSite(sites, [], 'for site shop.other.org')?.site.id).toBe(3);
		// not a whole host name, or only in someone's email address
		expect(matchSite(sites, [], 'for site example.com.au and notexample.com')).toBeNull();
		expect(matchSite(sites, [], 'To: owner@example.com about another site')).toBeNull();
	});

	it('summarizes the notice without greetings or links', () => {
		expect(summarize(SC_TEXT)).toBe('Search Console has identified that your site is affected by 1 new Page indexing issue. Top issue: Server error (5xx) Fix Page indexing issues Google LLC, 1600 Amphitheatre Parkway');
	});
});

describe('taking in Search Console emails', () => {
	it('opens an alert on the site the email names, with its Search Console link, once per email', () => {
		const e = { from: 'Google Search Console <sc-noreply@google.com>', subject: 'New Page indexing issue detected for site https://www.example.com/', text: SC_TEXT, html: '', messageId: '<n1@google.com>' };
		const r = ingestEmail(e);
		expect(r).toMatchObject({ status: 'stored', kind: 'message', siteId: 2 });
		expect(ingestEmail(e).status).toBe('duplicate');
		const a = listAlerts({ siteIds: null, siteId: 2, status: 'open' });
		expect(a).toHaveLength(1);
		expect(a[0]).toMatchObject({ kind: 'gsc_message', title: 'New Page indexing issue detected for site https://www.example.com/', positive: false });
		expect(a[0].detail).toContain('1 new Page indexing issue');
		const card = alertCards(a)[a[0].id];
		expect(card.group).toBe('Search Console message');
		expect(card.fix.href).toBe('https://search.google.com/search-console/index?resource_id=https%3A%2F%2Fwww.example.com%2F&utm_source=wnc');
		expect(card.rule).toBeNull();
	});

	it('reads an email forwarded by hand (the sender is the person, Google is in the quoted header)', () => {
		const text = `---------- Forwarded message ---------\nFrom: Google Search Console <sc-noreply@google.com>\nDate: Mon\nSubject: Manual action\nTo: <owner@agency.example>\n\nTo the owner of shop.other.org:\nA manual action was applied.`;
		const r = ingestEmail({ from: 'Owner <owner@agency.example>', subject: 'Fwd: Manual action', text, html: '', messageId: null });
		expect(r).toMatchObject({ kind: 'message', siteId: 3 });
		expect(listAlerts({ siteIds: null, siteId: 3, status: 'open' })[0].title).toBe('Manual action');
	});

	it('keeps an email about an unknown property, and one not from Google, without opening alerts', () => {
		expect(ingestEmail({ from: 'sc-noreply@google.com', subject: 'Issue', text: 'For https://search.google.com/search-console?resource_id=sc-domain%3Aunknown.net', html: '', messageId: 'u1' })).toMatchObject({ kind: 'message', siteId: null, alertId: null });
		expect(ingestEmail({ from: 'spam@else.example', subject: 'example.com is great', text: 'Search Console', html: '', messageId: 'u2' })).toMatchObject({ kind: 'ignored', alertId: null });
		expect(listAlerts({ siteIds: null, status: 'all' })).toEqual([]);
		const m = recentMessages();
		expect(m.map((x) => [x.kind, x.property, x.siteId])).toEqual([['ignored', null, null], ['message', 'sc-domain:unknown.net', null]]);
	});

	it('shows Gmail\'s forwarding confirmation code, so forwarding can be switched on', () => {
		ingestEmail({ from: 'Gmail Team <forwarding-noreply@google.com>', subject: '(#987654321) Gmail Forwarding Confirmation - Receive Mail from owner@gmail.com', text: 'Confirmation code: 987654321\n\nTo allow, click:\nhttps://mail-settings.google.com/mail/vf-abc', html: '', messageId: 'f1' });
		const [m] = recentMessages();
		expect(m).toMatchObject({ kind: 'forwarding', code: '987654321', confirmLink: 'https://mail-settings.google.com/mail/vf-abc' });
		expect(listAlerts({ siteIds: null, status: 'all' })).toEqual([]);
	});
});

describe('the inbound endpoint', () => {
	const call = (url: string, init: RequestInit) => POST({ request: new Request(url, { method: 'POST', ...init }), url: new URL(url) } as never);
	const body = JSON.stringify({ From: 'sc-noreply@google.com', Subject: 'Security issue', TextBody: 'To the owner of shop.other.org: hacked content', MessageID: 'e1' });

	it('is off (404) until a long enough token is set, and refuses a wrong one', async () => {
		expect((await call(`https://app.example/api/inbound/search-console?token=${TOKEN}`, { body })).status).toBe(404);
		process.env.INBOUND_EMAIL_TOKEN = 'short';
		expect((await call('https://app.example/api/inbound/search-console?token=short', { body })).status).toBe(404);
		process.env.INBOUND_EMAIL_TOKEN = TOKEN;
		expect((await call('https://app.example/api/inbound/search-console?token=wrong', { body })).status).toBe(404);
		expect(tokenOk(new URL('https://x/'), `Basic ${Buffer.from(`inbound:${TOKEN}`).toString('base64')}`)).toBe(true);
		expect(tokenOk(new URL('https://x/'), `Bearer ${TOKEN}`)).toBe(true);
	});

	it('takes in a posted email and opens the alert', async () => {
		process.env.INBOUND_EMAIL_TOKEN = TOKEN;
		const r = await call(`https://app.example/api/inbound/search-console?token=${TOKEN}`, { body, headers: { 'content-type': 'application/json' } });
		expect(r.status).toBe(200);
		expect(await r.json()).toMatchObject({ ok: true, status: 'stored', kind: 'message', siteId: 3 });
		expect(listAlerts({ siteIds: null, siteId: 3, status: 'open' }).map((a) => a.title)).toEqual(['Security issue']);
		const form = new FormData();
		form.set('sender', 'sc-noreply@google.com');
		form.set('subject', 'Second');
		form.set('body-plain', 'For shop.other.org');
		const r2 = await call('https://app.example/api/inbound/search-console', { body: form, headers: { authorization: `Bearer ${TOKEN}` } });
		expect(await r2.json()).toMatchObject({ ok: true, siteId: 3 });
		const empty = await call(`https://app.example/api/inbound/search-console?token=${TOKEN}`, { body: '{}', headers: { 'content-type': 'application/json' } });
		expect(await empty.json()).toMatchObject({ ok: false });
	});
});
