import { fmtWhen } from '$lib/format';
import { fail } from '@sveltejs/kit';
import { hubStatus } from '$lib/server/indexhub';
import type { Actions, PageServerLoad } from './$types';
import { getSite } from '$lib/server/clients';
import { REQUEST_COOLDOWN_DAYS, buildQueue, dismissRequests, markRequested, requestQueue, setAutoBuild } from '$lib/server/requestindex';
import { webhook } from '$lib/server/digest';

export const load: PageServerLoad = ({ params }) => {
	const site = getSite(Number(params.id))!;
	return { hub: hubStatus(site.id), queue: requestQueue(site.id), cooldownDays: REQUEST_COOLDOWN_DAYS, auto: !!site.request_auto, webhookSet: !!webhook().url };
};

const urlsOf = (f: FormData) => f.getAll('url').map(String).filter(Boolean);

export const actions: Actions = {
	/** Ask Google about the best candidates (URL Inspection, cached 12 h) and keep the ones worth requesting. Spends inspection quota, so it only runs when asked. */
	build: async ({ params }) => {
		const r = await buildQueue(getSite(Number(params.id))!);
		if (r.limitReached) return fail(409, { error: `You have used today's allowance. The next slot frees ${r.nextSlotAt ? fmtWhen(r.nextSlotAt, 'time') : 'within a day'}.` });
		if (!r.candidates) return fail(400, { error: 'No candidates yet: read the sitemaps first (Indexing tab → Read sitemaps now) or submit some URLs.' });
		const summary = `${r.listed} worth requesting${r.alreadyIndexed ? `, ${r.alreadyIndexed} already indexed` : ''}${r.problems ? `, ${r.problems} to fix first` : ''}`;
		if (r.stopped) return fail(503, { error: `Google stopped answering part-way: ${r.stopped} ${r.unknown ? `${r.unknown} page${r.unknown === 1 ? ' was' : 's were'} left out because Google could not be asked about ${r.unknown === 1 ? 'it' : 'them'}. ` : ''}So far: ${summary}.` });
		return { ok: `Asked Google about ${r.asked} page${r.asked === 1 ? '' : 's'}: ${summary}.` };
	},
	/** You pressed Request indexing in Search Console for these: record it, so the re-checks and the results table follow it. */
	requested: async ({ params, request }) => {
		const urls = urlsOf(await request.formData());
		if (!urls.length) return fail(400, { error: 'Nothing selected.' });
		const r = markRequested(getSite(Number(params.id))!, urls, 'app');
		return r.marked ? { ok: `Recorded ${r.marked} request${r.marked === 1 ? '' : 's'}. Google is asked again about each at day 1, 3 and 5.` } : fail(400, { error: 'None of those URLs belong to this site.' });
	},
	/** Switch the daily automatic list on or off for this site. */
	auto: async ({ params, request }) => {
		const on = (await request.formData()).get('on') === '1';
		setAutoBuild(Number(params.id), on);
		return { ok: on ? 'The list will be built every morning. The first one is built within a quarter of an hour.' : 'Daily list switched off. What is already on the list stays.' };
	},
	dismiss: async ({ params, request }) => {
		const urls = urlsOf(await request.formData());
		const n = dismissRequests(getSite(Number(params.id))!, urls);
		return n ? { ok: `Skipped ${n}. They stay off the list for 30 days.` } : fail(400, { error: 'Nothing selected.' });
	}
};
