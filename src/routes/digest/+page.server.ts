import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { digestEmailTo, getDigest, listDigests, postWebhook, runMonthlyReport, runUrgentAlerts, runWeeklyDigest, webhook } from '$lib/server/digest';
import { renderMonthly, renderText } from '$lib/digest';
import { config } from '$lib/server/config';

export const load: PageServerLoad = ({ url }) => {
	const weekly = listDigests('weekly', 20);
	const wanted = Number(url.searchParams.get('id'));
	const shown = (wanted && getDigest(wanted)?.kind === 'weekly' ? getDigest(wanted) : weekly[0]) ?? null;
	const monthly = listDigests('monthly', 24);
	const wantedMonth = Number(url.searchParams.get('month'));
	const shownMonth = (wantedMonth && getDigest(wantedMonth)?.kind === 'monthly' ? getDigest(wantedMonth) : monthly[0]) ?? null;
	const w = webhook();
	return {
		monthly: { shown: shownMonth, history: monthly.map((d) => ({ id: d.id, label: d.monthly?.label ?? '', createdAt: d.createdAt })) },
		shown,
		history: weekly.map((d) => ({ id: d.id, createdAt: d.createdAt, weekKey: d.weekKey, delivery: d.delivery })),
		urgent: listDigests('urgent', 15),
		webhook: { configured: !!w.url, format: w.format },
		email: digestEmailTo().length
	};
};

/** A second press (or a double submit) within a minute does not post the same digest to Slack twice. */
const lastSent = new Map<number, number>();
function firstSend(id: number, now = Date.now()): boolean {
	if (now - (lastSent.get(id) ?? 0) < 60_000) return false;
	lastSent.set(id, now);
	return true;
}

export const actions: Actions = {
	generate: async () => {
		const r = await runWeeklyDigest({ force: true });
		return r.created ? { ok: `Digest created${r.delivery === 'sent' ? ' and sent to your webhook' : r.delivery === 'failed' ? `, but sending failed: ${r.message}` : ''}.` } : fail(400, { error: r.message ?? 'Nothing to report yet.' });
	},
	send: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		const d = getDigest(id);
		if (!d?.digest) return fail(404, { error: 'That digest no longer exists.' });
		if (!firstSend(id)) return fail(429, { error: 'That digest was sent less than a minute ago.' });
		const r = await postWebhook(renderText(d.digest, config.origin), d.digest);
		return r.ok ? { ok: r.message } : fail(502, { error: r.message });
	},
	monthly: async () => {
		const r = await runMonthlyReport({ force: true });
		return r.created ? { ok: `Monthly report made${r.delivery === 'sent' ? ' and sent to your webhook' : r.delivery === 'failed' ? `, but sending failed: ${r.message}` : ''}.` } : fail(400, { error: r.message ?? 'Nothing to report yet.' });
	},
	sendMonthly: async ({ request }) => {
		const id = Number((await request.formData()).get('id'));
		const d = getDigest(id);
		if (!d?.monthly) return fail(404, { error: 'That report no longer exists.' });
		if (!firstSend(id)) return fail(429, { error: 'That report was sent less than a minute ago.' });
		const r = await postWebhook(renderMonthly(d.monthly, config.origin), d.monthly);
		return r.ok ? { ok: r.message } : fail(502, { error: r.message });
	},
	check: async () => {
		const r = await runUrgentAlerts();
		return { ok: r.alerted ? `${r.alerted} new blocking issue${r.alerted === 1 ? '' : 's'} announced.` : r.delivery === 'failed' ? 'There are new blocking issues but the webhook failed; it will retry.' : 'No new blocking issues.' };
	}
};
