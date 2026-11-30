import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { db, openDb } from '../src/lib/server/db';
import { allSites } from '../src/lib/server/queries';
import { hiddenSites } from '../src/lib/server/duplicates';

/**
 * sourcetrack.ai was hidden from the dashboard for two days (2026-11-28 to 11-30) and looked like lost Search Console access: a
 * hidden site leaves every list and stops syncing, and only a small link at the bottom of the dashboard showed it. The dashboard
 * now names hidden sites above the cards.
 */
describe('hidden sites are named on the dashboard', () => {
	beforeEach(() => {
		globalThis.__openSiteConsoleDb = openDb(':memory:');
		const d = db();
		d.prepare("INSERT INTO accounts (id, google_sub, email, created_at) VALUES (1,'s','a@b.c',1)").run();
		const mk = (id: number, url: string, hidden: number, permission = 'siteOwner', label: string | null = null) =>
			d.prepare('INSERT INTO sites (id, account_id, site_url, permission, hidden, label, created_at) VALUES (?,1,?,?,?,?,1)').run(id, url, permission, hidden, label);
		mk(1, 'sc-domain:shown.example', 0);
		mk(2, 'sc-domain:hidden.example', 1);
		mk(3, 'sc-domain:labelled.example', 1, 'siteOwner', 'My label');
		mk(4, 'sc-domain:gone.example', 1, 'none'); // no longer in Search Console: "Recently removed" covers it, not this notice
	});

	it('lists hidden sites, not visible or removed ones', () => {
		expect(hiddenSites(null).map((h) => h.id)).toEqual([2, 3]);
		expect(hiddenSites(null).find((h) => h.id === 3)!.label).toBe('My label');
		expect(allSites().map((s) => s.id)).toEqual([1]); // what the cards and MCP tools see without "Show hidden sites"
	});

	it("keeps to a team member's sites", () => {
		expect(hiddenSites([1, 3]).map((h) => h.id)).toEqual([3]);
		expect(hiddenSites([1])).toEqual([]);
	});

	it('the dashboard shows the notice with a link to bring them back', () => {
		const page = readFileSync('src/routes/+page.svelte', 'utf8');
		expect(page).toMatch(/\{#if data\.hiddenSites\.length && !data\.showHidden\}/);
		expect(page).toMatch(/href="\?days=\{data\.days\}&hidden=1">Show hidden sites</);
	});
});
