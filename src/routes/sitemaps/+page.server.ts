import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { allSites } from '$lib/server/queries';
import { clientForSite, displayName } from '$lib/server/clients';
import { config } from '$lib/server/config';
import { audit } from '$lib/server/db';
import type { SitemapInfo } from '$lib/server/google';
import { coverageMap } from '$lib/property';

const eligible = () => allSites().filter((s) => !['siteUnverifiedUser', 'none'].includes(s.permission) && s.account_status === 'active');

async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
	const out: R[] = new Array(items.length);
	let i = 0;
	await Promise.all(
		Array.from({ length: Math.min(n, items.length) }, async () => {
			while (i < items.length) {
				const k = i++;
				out[k] = await fn(items[k]);
			}
		})
	);
	return out;
}

async function inspectAll() {
	const sites = eligible();
	// A URL-prefix property inside a Domain property lists the same sitemap files: it is shown, but left out of the URL total.
	const covered = coverageMap(sites);
	return pool(sites, 4, async (s) => {
		const base = { id: s.id, name: s.label || displayName(s.site_url), covered: covered.has(s.id) };
		try {
			const sm = await clientForSite(s.id).client.listSitemaps(s.site_url);
			return { ...base, sitemaps: sm as SitemapInfo[], error: null as string | null };
		} catch (e) {
			return { ...base, sitemaps: [] as SitemapInfo[], error: e instanceof Error ? e.message : 'failed' };
		}
	});
}

// Returned as a promise so the page shell renders immediately while Google is queried.
export const load: PageServerLoad = () => ({ rows: inspectAll() });

export const actions: Actions = {
	resubmitAll: async () => {
		if (config.readOnly) return fail(403, { error: 'READ_ONLY=1: sitemap changes are disabled.' });
		let ok = 0;
		let failed = 0;
		let skipped = 0;
		await pool(eligible(), 4, async (s) => {
			const { client } = clientForSite(s.id);
			try {
				const known = await client.listSitemaps(s.site_url);
				if (!known.length) return void skipped++;
				for (const sm of known) await client.submitSitemap(s.site_url, sm.path);
				audit('sitemap.resubmit_all', { siteId: s.id, detail: `${known.length} sitemap(s)` });
				ok++;
			} catch {
				failed++;
			}
		});
		return { summary: `Resubmitted sitemaps for ${ok} site(s); ${skipped} had none; ${failed} failed.` };
	}
};
