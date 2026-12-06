import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { db, openDb } from '../src/lib/server/db';
import { addDays, pacificToday } from '../src/lib/server/dates';
import { getSite } from '../src/lib/server/clients';
import { FORM_ACTIONS } from '../src/lib/server/roles';
import { createInvite, findInvite } from '../src/lib/server/users';
import { actions as inviteActions } from '../src/routes/invite/[token]/+page.server';
import { fmtWhen } from '../src/lib/format';
import { volumeCandidates } from '../src/lib/server/openseolink';
import { setActionStates } from '../src/lib/server/actions';

/** The fourth page sweep's last part: who may do what, feedback that was missing or wrong, and work done twice. */
beforeEach(() => {
	process.env.SCHEDULER = '0';
	globalThis.__openSiteConsoleDb = openDb(':memory:');
});

const END = addDays(pacificToday(), -2);
function site(): number {
	const d = db();
	d.prepare("INSERT OR IGNORE INTO accounts (id, google_sub, email, created_at) VALUES (1, 'sub', 'a@example.com', 0)").run();
	return Number(d.prepare("INSERT INTO sites (account_id, site_url, permission, synced_through, backfilled_to, backfill_done, created_at) VALUES (1, 'https://example.com/', 'siteOwner', ?, ?, 1, 0)").run(END, addDays(END, -400)).lastInsertRowid);
}

describe('roles', () => {
	it('a new IndexNow key and removing a sitemap from Search Console need an admin', () => {
		expect(FORM_ACTIONS['/sites/[id]/indexnow'].regenerate).toBe('admin');
		expect(FORM_ACTIONS['/sites/[id]/sitemaps'].delete).toBe('admin');
		expect(FORM_ACTIONS['/sites/[id]/sitemaps'].submit).toBe('editor');
	});
});

describe('invites', () => {
	it('ask for the password twice and refuse two that differ', async () => {
		process.env.ADMIN_PASSWORD = 'owner-password-long';
		delete process.env.ADMIN_PASSWORD_HASH;
		const inv = createInvite({ email: 'new@example.com', role: 'editor' });
		const form = new FormData();
		form.set('name', 'New');
		form.set('password', 'long-enough-pw');
		form.set('confirm', 'long-enough-pX');
		const r = (await inviteActions.default({ params: { token: inv.token }, request: new Request('http://x/', { method: 'POST', body: form }), cookies: { get: () => undefined, set: () => {}, delete: () => {} }, url: new URL('http://x/'), getClientAddress: () => '127.0.0.1' } as never)) as { status: number; data: { error: string } };
		expect(r.status).toBe(400);
		expect(r.data.error).toMatch(/differ/);
		expect(findInvite(inv.token)).toBeTruthy(); // still usable
	});
});

describe('times', () => {
	it('always name their zone', () => {
		expect(fmtWhen(Date.UTC(2026, 0, 1, 15, 4), 'time', 'UTC')).toBe('3:04 PM UTC');
		expect(fmtWhen(Date.UTC(2026, 0, 1, 15, 4), 'datetime', 'UTC')).toBe('Jan 1, 3:04 PM UTC');
	});
});

describe('speed', () => {
	it('keyword-volume candidates are unique, biggest first, and stop at the limit', () => {
		const id = site();
		const ins = db().prepare("INSERT INTO sa_rows (site_id, date, query, page, country, device, clicks, impressions, position) VALUES (?,?,?,?,'usa','MOBILE',1,?,3)");
		ins.run(id, END, 'Garden Shears', 'https://example.com/a', 100);
		ins.run(id, END, 'garden shears ', 'https://example.com/b', 90);
		ins.run(id, END, 'saw', 'https://example.com/c', 50);
		ins.run(id, END, 'rake', 'https://example.com/d', 10);
		expect(volumeCandidates(getSite(id)!, 2)).toEqual(['garden shears', 'saw']);
	});
	it('bulk Done marks every item once, reading each site once', () => {
		const id = site();
		const n = setActionStates([{ siteId: id, key: 'decay:example.com/a' }, { siteId: id, key: 'decay:example.com/b' }, { siteId: 999, key: 'x' }], 'done');
		expect(n).toBe(2);
		expect(db().prepare("SELECT COUNT(*) n FROM action_state WHERE state = 'done'").get()).toEqual({ n: 2 });
	});
});

describe('page wiring', () => {
	const src = (p: string) => readFileSync(p, 'utf8');
	it('deleting another chat does not reload (and blank) the open one', () => {
		expect(src('src/routes/chat/+page.svelte')).toMatch(/action="\?\/delete[^\n]*await applyAction\(result\)/);
	});
	it('digest buttons cannot go twice', () => {
		const page = src('src/routes/digest/+page.svelte');
		expect(page).not.toMatch(/use:enhance>/);
		expect(page.match(/use:enhance=\{busy\}/g)?.length).toBeGreaterThanOrEqual(5);
		expect(src('src/routes/digest/+page.server.ts')).toMatch(/if \(!firstSend\(id\)\) return fail\(429/);
	});
	it('only admins are offered Reconnect', () => {
		expect(src('src/routes/+layout.svelte')).toMatch(/\['owner', 'admin'\]\.includes\(data\.user\.role\)/);
		expect(src('src/routes/accounts/+page.svelte')).toMatch(/\['owner', 'admin'\]\.includes\(page\.data\.user\.role\)/);
	});
	it("a member's site list keeps hidden sites, and Refresh properties skips them", () => {
		expect(src('src/routes/team/+page.server.ts')).toMatch(/allSites\(\{ includeHidden: true \}\)\.map\(\(s\) => \(\{ id: s\.id/);
		expect(src('src/routes/accounts/+page.server.ts')).toMatch(/hidden = 0 AND deleted_at IS NULL/);
	});
	it("the Dashboard's group total ignores the Growing / Declining switch", () => {
		expect(src('src/routes/+page.svelte')).toMatch(/const xs = pool\.filter/);
	});
	it('Clarity install shows a refused Google sign-in on the page', () => {
		expect(src('src/routes/sites/[id]/clarity/+page.server.ts')).toMatch(/installClarityViaGtm\(siteId, project, mode\)\.catch/);
	});
	it('Submit and Overview read their data once', () => {
		expect(src('src/routes/sites/[id]/submit/+page.server.ts')).not.toMatch(/hostStatuses|indexingApiUsed/);
		const o = src('src/routes/sites/[id]/+page.server.ts');
		expect(o.match(/queueFor\(site\)/g)?.length).toBe(1);
		expect(o.match(/dailySeries\(site\.id, period\.start, period\.end\)/g)?.length).toBe(1);
	});
});
