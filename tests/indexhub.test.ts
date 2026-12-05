import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { db, openDb } from '../src/lib/server/db';
import { hubStatus } from '../src/lib/server/indexhub';
import { INDEXING_HUB, SITE_TABS } from '../src/lib/explain';

beforeEach(() => {
	globalThis.__openSiteConsoleDb = openDb(':memory:');
	db().prepare("INSERT INTO accounts (id, google_sub, email, status, created_at) VALUES (1,'s','a@example.com','active',1)").run();
	db().prepare("INSERT INTO sites (id, account_id, site_url, permission, created_at) VALUES (1,1,'https://one.example/','siteOwner',1)").run();
});

describe('Indexing hub status', () => {
	it('says nothing it does not know, and IndexNow is off without a key', () => {
		expect(hubStatus(1)).toEqual({ '/indexnow': expect.objectContaining({ text: 'off', tone: 'muted' }) });
	});
	it('reads each tab from stored data, worst news first', () => {
		const d = db();
		d.prepare("INSERT INTO index_history (site_id, day, indexed, not_indexed, unknown) VALUES (1,'2026-12-01',40,0,0), (1,'2026-12-04',38,3,0)").run();
		d.prepare("INSERT INTO index_queue (site_id, url, channel, added_at, release_at, first_release_at, source) VALUES (1,'https://one.example/a','indexnow',1,1,1,'app'), (1,'https://one.example/b','indexnow',1,1,1,'app')").run();
		d.prepare("INSERT INTO index_requests (site_id, url, status, reason, built_at) VALUES (1,'https://one.example/a','pending','r',1), (1,'https://one.example/b','pending','r',1)").run();
		d.prepare("INSERT INTO gsc_sitemaps (site_id, path, errors, warnings) VALUES (1,'https://one.example/sitemap.xml',0,4)").run();
		d.prepare("INSERT INTO indexnow_keys (site_id, key, created_at, auto) VALUES (1,'abcdefgh',1,1)").run();
		d.prepare("INSERT INTO indexnow_hosts (site_id, host, verified_at, ok) VALUES (1,'one.example',1,1)").run();
		const s = hubStatus(1);
		expect(s['/indexing']).toMatchObject({ text: '3 not indexed', tone: 'warn' }); // the newest check, not the older clean one
		expect(s['/submit']).toMatchObject({ text: '2 queued' });
		expect(s['/request']).toMatchObject({ text: '2 to ask', tone: 'warn' });
		expect(s['/sitemaps']).toMatchObject({ text: '4 warnings', tone: 'warn' });
		expect(s['/indexnow']).toMatchObject({ text: 'automatic', tone: 'good' });
		d.prepare("INSERT INTO index_requests (site_id, url, status, reason, built_at) VALUES (1,'https://one.example/c','problem','r',1)").run();
		d.prepare("UPDATE gsc_sitemaps SET errors = 1").run();
		d.prepare("UPDATE indexnow_hosts SET ok = 0").run();
		const t = hubStatus(1);
		expect(t['/request']).toMatchObject({ text: '1 to fix', tone: 'bad' });
		expect(t['/sitemaps']).toMatchObject({ text: '1 error', tone: 'bad' });
		expect(t['/indexnow']).toMatchObject({ text: 'key not found', tone: 'bad' });
	});
	it('every hub page is a real site tab and hands its status to the sub-navigation', () => {
		const tabs = SITE_TABS.map(([t]) => t as string);
		for (const [t] of INDEXING_HUB) {
			expect(tabs, t).toContain(t);
			expect(readFileSync(`src/routes/sites/[id]${t}/+page.server.ts`, 'utf8'), t).toMatch(/hubStatus\(/);
		}
		const layout = readFileSync('src/routes/sites/[id]/+layout.svelte', 'utf8');
		expect(layout).toMatch(/<IndexingNav /);
		expect(layout).toMatch(/t === '\/indexing' \? inHub/);
	});
});
