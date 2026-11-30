import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { ALERT_SHOWS, alertCards, alertCounts, closeAlerts, listAlerts, reopenAlert, runAlertRules, type AlertShow } from '$lib/server/alerts';
import { hasRole, requireRole } from '$lib/server/roles';
import { config } from '$lib/server/config';
import { INBOUND_PATH, inboundToken, recentMessages } from '$lib/server/gscmail';

/** Every alert on the sites this person may see: open ones first (problems before good news), then the recently closed. */
export const load: PageServerLoad = ({ locals, url }) => {
	const scope = locals.user?.siteIds ?? null;
	// ?show=closed (the old switch) still opens the resolved ones
	const raw = url.searchParams.get('show');
	const show: AlertShow = raw === 'closed' ? 'resolved' : (ALERT_SHOWS as readonly string[]).includes(raw ?? '') ? (raw as AlertShow) : 'open';
	const site = Number(url.searchParams.get('site')) || undefined;
	const alerts = listAlerts({ siteIds: scope, status: show, siteId: site, limit: 300 });
	const all = listAlerts({ siteIds: scope, status: 'all', limit: 2000 });
	const sites = [...new Map(all.map((a) => [a.siteId, a.site])).entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
	// Forwarded Search Console emails: the setup and the latest arrivals, for admins only (a confirmation code switches forwarding on)
	const admin = hasRole(locals.user?.role, 'admin');
	const inbound = admin ? { on: inboundToken().length >= 16, url: `${config.origin}${INBOUND_PATH}?token=`, messages: recentMessages(20) } : null;
	return { alerts, cards: alertCards(alerts), show, site: site ?? null, sites, counts: alertCounts({ siteIds: scope, siteId: site }), inbound };
};

const ids = async (request: Request) => (await request.formData()).getAll('id').map(Number).filter((n) => n > 0);
const who = (locals: App.Locals) => locals.user?.email ?? locals.user?.name ?? 'owner';

export const actions: Actions = {
	resolve: async ({ request, locals }) => {
		const u = requireRole(locals, 'editor');
		const n = closeAlerts(await ids(request), 'resolved', who(locals), u.siteIds);
		return { ok: n ? `Resolved ${n} alert${n === 1 ? '' : 's'}.` : 'Nothing to resolve.' };
	},
	dismiss: async ({ request, locals }) => {
		const u = requireRole(locals, 'editor');
		const n = closeAlerts(await ids(request), 'dismissed', who(locals), u.siteIds);
		return { ok: n ? `Dismissed ${n} alert${n === 1 ? '' : 's'}.` : 'Nothing to dismiss.' };
	},
	reopen: async ({ request, locals }) => {
		const u = requireRole(locals, 'editor');
		const [id] = await ids(request);
		return reopenAlert(id, u.siteIds) ? { ok: 'Back on the open list.' } : fail(400, { error: 'That alert has ended, so there is nothing to reopen.' });
	},
	/** Run the rules now instead of waiting for the hourly check (only this person's sites). */
	check: async ({ locals }) => {
		const u = requireRole(locals, 'editor');
		if (config.readOnly) return fail(403, { error: 'READ_ONLY=1: checks that may send webhooks are off.' });
		const r = await runAlertRules(u.siteIds ? { siteIds: u.siteIds } : {});
		return { ok: `Checked ${r.checked} rules: ${r.opened} new alert${r.opened === 1 ? '' : 's'}.` };
	}
};
