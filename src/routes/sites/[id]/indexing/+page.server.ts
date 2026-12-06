import { fmtWhen } from '$lib/format';
import { fail } from '@sveltejs/kit';
import { hubStatus } from '$lib/server/indexhub';
import type { Actions, PageServerLoad } from './$types';
import { getSite } from '$lib/server/clients';
import { db } from '$lib/server/db';
import { config } from '$lib/server/config';
import { addWatch, indexHistory, indexSummary, monitorDue, recentEvents, removeWatch, watchList, WATCH_MAX } from '$lib/server/indexmon';
import { inProperty } from '$lib/property';
import { sitemapCoverage, syncSitemapUrls } from '$lib/server/sitemapcov';
import { linksFor } from '$lib/server/links';
import { urlClassesReport } from '$lib/server/insights';
import { afterSitemapRead, enqueueIndexMonitor } from '$lib/server/jobs';
import { EVENT_SEVERITY } from '$lib/indexing';

export const load: PageServerLoad = async ({ params, parent }) => {
	const { days } = await parent();
	const site = getSite(Number(params.id))!;
	const u = urlClassesReport(site, days);
	return {
		hub: hubStatus(site.id),
		days,
		monitoring: !!site.index_monitor,
		checkedOn: site.index_checked_on,
		message: site.index_message,
		nextAt: site.index_next_at,
		watch: watchList(site.id),
		history: indexHistory(site.id),
		coverage: sitemapCoverage(site),
		sitemapAuto: !!site.sitemap_auto,
		bingAuto: !!site.bing_submit_auto,
		bingLinked: !!linksFor(site.id).bing,
		perRun: config.indexMonitorUrls,
		summary: indexSummary(site.id),
		events: recentEvents(site.id, 60).map((e) => ({ ...e, severity: EVENT_SEVERITY[e.kind as keyof typeof EVENT_SEVERITY] ?? 'warn' })),
		classes: { comparable: u.comparable, reason: u.reason, counts: u.counts, lost: u.lostClicks, rows: u.rows.slice(0, 500) }
	};
};

export const actions: Actions = {
	sitemapRefresh: async ({ params }) => {
		const r = await syncSitemapUrls(Number(params.id));
		await afterSitemapRead(Number(params.id), r);
		if (r.urls === 0) return fail(502, { error: r.error ?? 'No sitemap URLs were found. Submit a sitemap in Search Console first (Sitemaps tab).' });
		return { ok: `Read ${r.sitemaps} sitemap file${r.sitemaps === 1 ? '' : 's'}: ${r.urls.toLocaleString('en-US')} URLs${r.skippedFiles ? ` (cut off: ${r.skippedFiles} more sitemap file${r.skippedFiles === 1 ? ' was' : 's were'} not read; the limit is 25 files a read)` : r.truncated ? ' (cut off at the limit)' : ''}${r.error ? `. A problem: ${r.error}` : ''}.` };
	},
	watchAdd: async ({ params, request }) => {
		const site = getSite(Number(params.id))!;
		const all = String((await request.formData()).get('urls') ?? '').split(/\s+/).filter((u) => /^https?:\/\/\S+$/.test(u));
		// Inside the property exactly (its scheme, host and path for a URL-prefix property): Google refuses to inspect anything else.
		const urls = all.filter((u) => inProperty(u, site.site_url));
		if (!urls.length) return fail(400, { error: `Paste full URLs inside the property ${site.site_url}, one per line.` });
		const n = addWatch(site.id, urls);
		const notes = [urls.length < all.length && `${all.length - urls.length} skipped: outside the property ${site.site_url}`, n < urls.length && `${urls.length - n} more not added: at most ${WATCH_MAX} at a time`].filter(Boolean);
		return { ok: `Watching ${n} URL${n === 1 ? '' : 's'}; they are checked before anything else.${notes.length ? ' ' + notes.join('; ') + '.' : ''}` };
	},
	watchRemove: async ({ params, request }) => {
		removeWatch(Number(params.id), String((await request.formData()).get('url') ?? ''));
		return { ok: 'Removed from the watch list.' };
	},
	/** Switch automatic sitemap resubmission on or off for this site. */
	sitemapAuto: async ({ params, request }) => {
		const on = (await request.formData()).get('on') === '1';
		db().prepare('UPDATE sites SET sitemap_auto = ? WHERE id = ?').run(on ? 1 : 0, Number(params.id));
		return { ok: on ? 'Sitemaps will be submitted again after a read that finds new or changed pages (at most once a day).' : 'Automatic sitemap resubmission switched off.' };
	},
	/** Switch sending new and changed sitemap pages to Bing's URL submission on or off for this site. */
	bingAuto: async ({ params, request }) => {
		const on = (await request.formData()).get('on') === '1';
		db().prepare('UPDATE sites SET bing_submit_auto = ? WHERE id = ?').run(on ? 1 : 0, Number(params.id));
		return { ok: on ? "New and changed sitemap pages will be sent to Bing after each daily read (within Bing's daily allowance)." : 'Sending new pages to Bing switched off.' };
	},
	toggle: async ({ params, request }) => {
		const on = (await request.formData()).get('on') === '1';
		db().prepare('UPDATE sites SET index_monitor = ? WHERE id = ?').run(on ? 1 : 0, Number(params.id));
		if (on) enqueueIndexMonitor(Number(params.id));
		return { ok: on ? 'Monitoring switched on. The first check is running in the background.' : 'Monitoring switched off. Stored results are kept.' };
	},
	check: async ({ params }) => {
		// Pages checked in the last 20 hours are skipped (the daily quota is scarce), so say when there is nothing to check rather than
		// promise results that never come.
		const due = monitorDue(Number(params.id));
		if (!due.due) return { ok: `All ${due.total} pages in the rotation were checked in the last 20 hours, so there is nothing to check now.${due.nextAt ? ` The next ones are due ${fmtWhen(due.nextAt)}.` : ''}` };
		if (!enqueueIndexMonitor(Number(params.id))) return fail(409, { error: 'A check is already running for this site.' });
		const n = Math.min(due.due, config.indexMonitorUrls);
		return { ok: `Checking ${n} page${n === 1 ? '' : 's'} in the background (three at a time). Reload in a minute or two to see the results.` };
	}
};
