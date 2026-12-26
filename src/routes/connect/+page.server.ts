import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { config } from '$lib/server/config';
import { db } from '$lib/server/db';
import { allSites } from '$lib/server/queries';
import { displayName } from '$lib/server/clients';
import { listAccounts } from '$lib/server/accounts';
import { allCandidates, allLinks, integrationMeta, linksFor, listIntegrations, removeIntegration, removeLink, setLink, skipAutoLink, type LinkKind } from '$lib/server/links';
import { autoMatchGa4, autoMatchGtm, cachedOpenSeoProjects, connectBingKey, createOpenSeoProjectFor, linkedHosts, rankOpenSeoProjects, connectClarity, connectCrux, connectOpenSeo, hasGa4Scope, hasGtmScope, linkGtmManually, linkOpenSeoManually } from '$lib/server/connect';
import { callsLeft } from '$lib/server/clarity';
import { enqueueDaAll, enqueueDrAll, enqueueLinkSync } from '$lib/server/jobs';
import { gtmSnapshot } from '$lib/server/tracking';
import { GA4_TAG_TYPES } from '$lib/server/gtm';
import { checkClarityNow } from '$lib/server/clarityscan';
import { gtmOnSite, planSetup, runSetup, startGa4Account, type SetupChoices } from '$lib/server/setup';
import { intParam } from '$lib/server/params';
import { env } from '$lib/server/config';
import { MozError, connectMoz, disconnectMoz, mozIntegration, mozStatus } from '$lib/server/moz';
import { AhrefsError, ahrefsIntegration, ahrefsStatus, connectAhrefs, disconnectAhrefs } from '$lib/server/ahrefs';
import { contractEvents, contractStatus, runContractChecks } from '$lib/server/contracts';
import { SWITCHES, applyToAll, available, counts, getDefaults, isSwitchKey, setDefault, applyRecommended } from '$lib/server/automation';

const KINDS: LinkKind[] = ['bing', 'ga4', 'gtm', 'clarity', 'openseo'];
const msg = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

/** The decisions made on the setup panel, from its form. Empty fields are left out so the plan's own defaults apply. */
function choicesFrom(f: { get(name: string): unknown }): SetupChoices {
	const v = (k: string) => String(f.get(k) ?? '').trim() || undefined;
	return { ga4Property: v('ga4Property'), ga4Account: v('ga4Account'), gtmContainer: v('gtmContainer'), gtmAccount: v('gtmAccount'), timeZone: v('timeZone'), currencyCode: v('currencyCode')?.toUpperCase() };
}

export const load: PageServerLoad = async ({ url }) => {
	const sites = allSites().filter((s) => !['siteUnverifiedUser', 'none'].includes(s.permission));
	const shown = new Set(sites.map((s) => s.id));
	const links = allLinks();
	const accounts = listAccounts();
	const candidates = allCandidates();
	const bing = listIntegrations('bing').map((i) => ({ id: i.id, label: i.label, auth: integrationMeta(i).auth ?? 'apikey', status: i.status, demo: !!i.is_demo, sites: links.filter((l) => l.kind === 'bing' && l.integration_id === i.id).length }));
	const openseo = listIntegrations('openseo')[0];
	const crux = listIntegrations('crux')[0];
	// The setup panel: opened from a site's "Set up GA4 & Tag Manager" button (?setup=ID). Reading the plan only ever reads.
	const choices = choicesFrom(url.searchParams);
	const setupId = Number(url.searchParams.get('setup'));
	const setupSite = sites.find((s) => s.id === setupId);
	const setup = setupSite
		? await planSetup(setupSite.id, choices).catch((e) => ({ ok: false as const, error: msg(e), blockers: [] as string[], ready: false }))
		: null;
	const setupContainer = setup && 'gtm' in setup && setup.gtm && (setup.gtm.state === 'linked' || setup.gtm.state === 'match') ? setup.gtm.publicId : (setupSite ? linksFor(setupSite.id).gtm?.label?.split(' · ')[0] ?? null : null);
	// OpenSEO projects for the "Link project" picker, best guess first per site; projects other sites use go last.
	const oseoProjects = openseo ? cachedOpenSeoProjects() : [];
	const oseoTaken = new Set(links.filter((l) => l.kind === 'openseo').map((l) => l.external_id));
	return {
		setupSite: setupSite ? { id: setupSite.id, name: displayName(setupSite.site_url) } : null,
		setup,
		choices,
		setupOnSite: setupSite && setupContainer ? gtmOnSite(setupSite.id, setupContainer) : null,
		readOnly: config.readOnly,
		ahrefs: ahrefsStatus(),
		moz: mozStatus(),
		automation: (() => {
			const c = counts();
			const defaults = getDefaults();
			return { total: c.total, switches: SWITCHES.map((w) => ({ key: w.key, label: w.label, what: w.what, cost: w.cost, available: available(w.key), on: c.on[w.key], newSites: defaults[w.key], recommended: w.recommended })) };
		})(),
		apiChecks: { rows: contractStatus(), events: contractEvents(15) },
		crux: crux ? { demo: !!crux.is_demo, sites: (db().prepare('SELECT COUNT(DISTINCT site_id) n FROM crux_daily').get() as { n: number }).n } : null,
		demo: config.demo,
		bingOAuth: !!env('BING_CLIENT_ID') && !!env('BING_CLIENT_SECRET'),
		bingRedirect: `${config.origin}/auth/bing/callback`,
		flash: url.searchParams.get('flash'),
		accounts: accounts.map((a) => ({ id: a.id, email: a.label ?? a.email, status: a.status, ga4: hasGa4Scope(a), gtm: hasGtmScope(a), demo: !!a.is_demo })),
		bing,
		openseo: openseo ? { baseUrl: integrationMeta(openseo).baseUrl, auth: integrationMeta(openseo).auth ?? 'apikey', status: openseo.status, demo: !!openseo.is_demo, linked: links.filter((l) => l.kind === 'openseo').length, projects: cachedOpenSeoProjects() } : null,
		// only the sites counted in `total` (hidden and removed sites' links would make it read 7/6, or 6/6 with one missing)
		progress: Object.fromEntries(KINDS.map((k) => [k, new Set(links.filter((l) => l.kind === k && shown.has(l.site_id)).map((l) => l.site_id)).size])) as Record<LinkKind, number>,
		total: sites.length,
		rows: sites.map((s) => {
			const l = linksFor(s.id);
			const clarityInteg = l.clarity?.integration_id ?? null;
			return {
				id: s.id,
				name: displayName(s.site_url),
				account: s.account_label ?? s.account_email,
				google: s.synced_through ? 'synced' : s.sync_status,
				links: Object.fromEntries(KINDS.map((k) => [k, l[k] ? { id: l[k]!.external_id, label: l[k]!.label, status: l[k]!.sync_status, message: l[k]!.sync_message, lastSync: l[k]!.last_sync_at } : null])) as Record<LinkKind, { id: string; label: string | null; status: string; message: string | null; lastSync: number | null } | null>,
				clarityCallsLeft: clarityInteg ? callsLeft(clarityInteg) : null,
				openseoChoices: !l.openseo && oseoProjects.length ? rankOpenSeoProjects(s.site_url, linkedHosts(s.id), oseoProjects, oseoTaken) : [],
				// several properties or containers matched equally well: offered as a choice instead of a text box
				candidates: {
					ga4: candidates.filter((c) => c.site_id === s.id && c.kind === 'ga4').map((c) => ({ id: c.external_id, label: c.label ?? c.external_id })),
					gtm: candidates.filter((c) => c.site_id === s.id && c.kind === 'gtm').map((c) => ({ id: c.external_id, label: c.label ?? c.external_id }))
				},
				skipped: (db().prepare('SELECT kind FROM link_skips WHERE site_id = ?').all(s.id) as { kind: string }[]).map((r) => r.kind),
				// the "Set up GA4 & Tag Manager" button: nothing linked yet, or a container whose live version has no Google tag
				needsSetup: !l.ga4 || !l.gtm || (() => { const g = gtmSnapshot(s.id); return !g?.published || !g.tags.some((t) => GA4_TAG_TYPES.has(t.type)); })()
			};
		})
	};
};

export const actions: Actions = {
	/** Moz Domain Authority: check the credentials (one lookup), keep them encrypted, and fetch the sites within the monthly row budget. */
	mozKeys: async ({ request }) => {
		const f = await request.formData();
		try {
			await connectMoz(String(f.get('accessId') ?? ''), String(f.get('secretKey') ?? ''));
			enqueueDaAll(true);
			return { ok: "Moz connected. Domain Authority is being looked up for your sites, within the monthly row budget; it appears next to each site's name shortly.", section: 'moz' };
		} catch (e) {
			return fail(e instanceof MozError && e.status === 400 ? 400 : 502, { error: msg(e), section: 'moz' });
		}
	},
	mozRemove: async () => {
		disconnectMoz();
		return { ok: 'Moz disconnected. The Domain Authority values already stored stay on the dashboard.', section: 'moz' };
	},
	mozRefresh: async () => {
		if (!mozIntegration()) return fail(400, { error: 'The credentials are not active. Replace them below first.', section: 'moz' });
		enqueueDaAll(true);
		return { ok: "Looking up Domain Authority again. It uses Moz rows, within this month's budget.", section: 'moz' };
	},
	/** Ahrefs Domain Rating: check the key (free), keep it encrypted, and fetch every site's value. */
	ahrefsKey: async ({ request }) => {
		try {
			await connectAhrefs(String((await request.formData()).get('apiKey') ?? ''));
			enqueueDrAll(true);
			return { ok: "Ahrefs connected. Domain Rating is being looked up for all your sites; it appears next to each site's name shortly.", section: 'ahrefs' };
		} catch (e) {
			return fail(e instanceof AhrefsError && e.status === 400 ? 400 : 502, { error: msg(e), section: 'ahrefs' });
		}
	},
	ahrefsRemove: async () => {
		disconnectAhrefs();
		return { ok: 'Ahrefs disconnected. The Domain Ratings already stored stay on the dashboard.', section: 'ahrefs' };
	},
	ahrefsRefresh: async () => {
		if (!ahrefsIntegration()) return fail(400, { error: 'The key is not active. Replace it below first.', section: 'ahrefs' });
		enqueueDrAll(true);
		return { ok: 'Looking up Domain Rating again for all your sites. It costs nothing.', section: 'ahrefs' };
	},
	/** What a site found later starts with (off until chosen). */
	automationDefault: async ({ request }) => {
		const f = await request.formData();
		const key = f.get('key');
		if (!isSwitchKey(key)) return fail(400, { error: 'Unknown setting.', section: 'automation' });
		const on = f.get('on') === '1';
		setDefault(key, on);
		return { ok: `${SWITCHES.find((w) => w.key === key)!.label}: sites found from now on start ${on ? 'with it on' : 'with it off'}. Existing sites are not changed.`, section: 'automation' };
	},
	/** Turn one switch on (or off) for every site shown on the dashboard. */
	automationApply: async ({ request }) => {
		const f = await request.formData();
		const key = f.get('key');
		if (!isSwitchKey(key)) return fail(400, { error: 'Unknown setting.', section: 'automation' });
		const on = f.get('on') === '1';
		if (on && !available(key)) return fail(400, { error: 'This needs write access to Search Console, and READ_ONLY is on.', section: 'automation' });
		const n = applyToAll(key, on);
		return { ok: `${SWITCHES.find((w) => w.key === key)!.label}: ${on ? 'switched on' : 'switched off'} for ${n} site${n === 1 ? '' : 's'}${n === 0 ? ' (already all ' + (on ? 'on' : 'off') + ')' : ''}.`, section: 'automation' };
	},
	/** One click: the indexing monitor and sitemap resubmission on for every site, and for sites found later. */
	automationRecommended: async () => {
		const r = applyRecommended();
		const parts = Object.entries(r.changed).map(([k, n]) => `${SWITCHES.find((w) => w.key === k)!.label}: on for ${n} more site${n === 1 ? '' : 's'}`);
		const skipped = r.skipped.length ? ` Skipped (READ_ONLY is on): ${r.skipped.map((k) => SWITCHES.find((w) => w.key === k)!.label).join(', ')}.` : '';
		return { ok: `${parts.join('; ') || 'Nothing to change'}. Sites found from now on start with them on.${skipped}`, section: 'automation' };
	},
	bingKey: async ({ request }) => {
		const f = await request.formData();
		try {
			const r = await connectBingKey(String(f.get('apiKey') ?? ''), String(f.get('label') ?? ''));
			return { ok: `Bing connected. Linked ${r.matched} of your sites automatically (${r.bingSites} Bing site(s) found).${r.unmatchedBing.length ? ` Not matched: ${r.unmatchedBing.join(', ')}.` : ''}${r.unverified.length ? ` Unverified in Bing (no data until verified): ${r.unverified.join(', ')}.` : ''}`, section: 'bing' };
		} catch (e) {
			return fail(400, { error: msg(e), section: 'bing' });
		}
	},
	bingRemove: async ({ request }) => {
		removeIntegration(intParam((await request.formData()).get('id')));
		return { ok: 'Bing connection removed.', section: 'bing' };
	},
	ga4Auto: async () => {
		try {
			const r = await autoMatchGa4();
			const parts = [`Linked ${r.matched} site(s) to GA4 properties.`];
			if (r.ambiguous.length) parts.push(`Several properties matched: ${r.ambiguous.join(', ')} — pick one in the table below.`);
			if (r.unmatchedSites.length) parts.push(`No property found in any connected account for: ${r.unmatchedSites.join(', ')}.`);
			if (r.noScope.length) parts.push(`Reconnect ${r.noScope.join(', ')} to grant GA4 access.`);
			if (r.errors.length) parts.push(`Could not read: ${r.errors.join('; ')}.`);
			return { ok: parts.join(' '), section: 'ga4' };
		} catch (e) {
			return fail(502, { error: msg(e), section: 'ga4' });
		}
	},
	gtmAuto: async () => {
		try {
			const r = await autoMatchGtm();
			const parts = [`Linked ${r.matched} site(s) to Tag Manager containers.`];
			if (r.ambiguous.length) parts.push(`Several containers matched: ${r.ambiguous.join(', ')} — pick one in the table below.`);
			if (r.unmatchedSites.length) parts.push(`No container found for: ${r.unmatchedSites.join(', ')}. (Containers are matched by their domain or by a name that is the site's address.)`);
			if (r.noScope.length) parts.push(`Reconnect ${r.noScope.join(', ')} to grant Tag Manager access.`);
			return { ok: parts.join(' '), section: 'gtm' };
		} catch (e) {
			return fail(502, { error: msg(e), section: 'gtm' });
		}
	},
	clarity: async ({ request }) => {
		const f = await request.formData();
		const siteId = intParam(f.get('siteId'));
		try {
			await connectClarity(siteId, String(f.get('token') ?? ''));
			enqueueLinkSync(siteId, 'clarity');
			return { ok: 'Clarity connected. The first snapshot is already stored.', section: 'clarity' };
		} catch (e) {
			return fail(400, { error: msg(e), section: 'clarity', siteId });
		}
	},
	manual: async ({ request }) => {
		const f = await request.formData();
		const siteId = intParam(f.get('siteId'));
		const kind = String(f.get('kind'));
		const ext = String(f.get('externalId') ?? '').trim();
		if (!ext) return fail(400, { error: 'Enter a value to link.', section: kind });
		if (kind === 'gtm') {
			try {
				const c = await linkGtmManually(siteId, ext);
				return { ok: `Linked to ${c.publicId} (${c.name}). Syncing in the background.`, section: 'gtm' };
			} catch (e) {
				return fail(400, { error: msg(e), section: 'gtm' });
			}
		}
		if (kind === 'openseo') {
			try {
				const p = await linkOpenSeoManually(siteId, ext);
				return { ok: `Linked to the OpenSEO project ${p.name}.`, section: 'openseo' };
			} catch (e) {
				return fail(400, { error: msg(e), section: 'openseo' });
			}
		}
		if (kind === 'ga4') {
			if (!/^properties\/\d+$/.test(ext)) return fail(400, { error: 'GA4 property must look like properties/123456789.', section: 'ga4' });
			const site = allSites().find((s) => s.id === siteId);
			if (!site) return fail(404, { error: 'Unknown site', section: 'ga4' });
			setLink(siteId, 'ga4', { accountId: site.account_id, externalId: ext, label: ext });
			enqueueLinkSync(siteId, 'ga4');
		} else if (kind === 'bing') {
			const integ = listIntegrations('bing')[0];
			if (!integ) return fail(400, { error: 'Connect Bing first.', section: 'bing' });
			setLink(siteId, 'bing', { integrationId: integ.id, externalId: ext, label: ext });
			enqueueLinkSync(siteId, 'bing');
		} else return fail(400, { error: 'Unsupported link type', section: kind });
		return { ok: 'Linked. Syncing in the background.', section: kind };
	},
	unlink: async ({ request }) => {
		const f = await request.formData();
		const siteId = intParam(f.get('siteId'));
		const kind = String(f.get('kind')) as LinkKind;
		removeLink(siteId, kind);
		// Unlinking is a decision: the nightly matching must not quietly link it back. Clarity is never matched automatically.
		if (kind !== 'clarity') skipAutoLink(siteId, kind);
		return { ok: kind === 'clarity' ? 'Unlinked.' : 'Unlinked. Automatic matching will leave this one alone; link it by hand to undo.' };
	},
	/** Link a site to one of the properties or containers that matched it equally well. Only an offered choice is accepted. */
	pick: async ({ request }) => {
		const f = await request.formData();
		const siteId = intParam(f.get('siteId'));
		const kind = String(f.get('kind'));
		const ext = String(f.get('externalId') ?? '');
		if (kind !== 'ga4' && kind !== 'gtm') return fail(400, { error: 'Unsupported link type', section: kind });
		const c = allCandidates().find((x) => x.site_id === siteId && x.kind === kind && x.external_id === ext);
		if (!c) return fail(400, { error: 'That choice is no longer offered. Run the matching again.', section: kind });
		setLink(siteId, kind, { accountId: c.account_id, externalId: c.external_id, label: kind === 'ga4' ? (c.label ?? ext).replace(/ \(properties\/\d+\)$/, '') : c.label });
		enqueueLinkSync(siteId, kind);
		return { ok: `Linked to ${c.label ?? ext}. Syncing in the background.`, section: kind };
	},
	resync: async ({ request }) => {
		const f = await request.formData();
		const kind = String(f.get('kind')) as 'bing' | 'ga4' | 'gtm' | 'clarity';
		if (!['bing', 'ga4', 'gtm', 'clarity'].includes(kind)) return fail(400, { error: 'Unsupported link type' });
		// false: the same sync is already queued or running, so nothing new was started; say so instead of "queued".
		const started = enqueueLinkSync(intParam(f.get('siteId')), kind);
		return { ok: started ? 'Sync queued.' : 'A sync for this is already running. Its results appear when it finishes.' };
	},
	openseo: async ({ request }) => {
		const f = await request.formData();
		try {
			const r = await connectOpenSeo(String(f.get('baseUrl') ?? ''), String(f.get('apiKey') ?? ''));
			return { ok: `OpenSEO connected. Linked ${r.matched} site(s) to projects (${r.projects} project(s) found).${r.unmatchedProjects.length ? ` No matching site for: ${r.unmatchedProjects.join(', ')}.` : ''}`, section: 'openseo' };
		} catch (e) {
			return fail(400, { error: msg(e), section: 'openseo' });
		}
	},
	crux: async ({ request }) => {
		try {
			const r = await connectCrux(String((await request.formData()).get('apiKey') ?? ''));
			return { ok: `Chrome UX Report connected. Fetching Core Web Vitals for ${r.sites} site(s); sites with too little Chrome traffic simply have none.`, section: 'crux' };
		} catch (e) {
			return fail(400, { error: msg(e), section: 'crux' });
		}
	},
	cruxRemove: async () => {
		for (const i of listIntegrations('crux')) removeIntegration(i.id);
		return { ok: 'Chrome UX Report disconnected. Stored snapshots are kept.', section: 'crux' };
	},
	/** The confirmed setup: find or create the GA4 property and container, link both, add the Google tag. The button says whether to publish it. */
	setupRun: async ({ request, url }) => {
		const f = await request.formData();
		const siteId = intParam(f.get('siteId'));
		const mode = f.get('mode') === 'publish' ? 'publish' : 'workspace';
		const result = await runSetup(siteId, choicesFrom(f), mode).catch((e) => ({ ok: false as const, error: msg(e), steps: [], published: false }));
		return result.ok ? { section: 'setup', setupResult: result } : fail(400, { section: 'setup', setupResult: result });
	},
	/** For someone with no Google Analytics account: get Google's Terms of Service link. */
	setupTos: async ({ request }) => {
		const f = await request.formData();
		const siteId = intParam(f.get('siteId'));
		const r = await startGa4Account(siteId, { regionCode: String(f.get('regionCode') ?? '') }).catch((e) => ({ ok: false as const, error: msg(e), url: undefined }));
		return r.ok ? { section: 'setup', tosUrl: r.url } : fail(400, { section: 'setup', setupError: r.error });
	},
	/** Look at the site's pages now: do they load the container? */
	setupCheck: async ({ request }) => {
		const siteId = intParam((await request.formData()).get('siteId'));
		await checkClarityNow(siteId).catch(() => {});
		return { section: 'setup', checked: true };
	},
	/** Create an OpenSEO project for a site that has none (no credits) and link it. */
	openseoCreate: async ({ request }) => {
		try {
			const p = await createOpenSeoProjectFor(intParam((await request.formData()).get('siteId')));
			return { ok: `Created the OpenSEO project ${p.name} and linked it.`, section: 'openseo' };
		} catch (e) {
			return fail(400, { error: msg(e), section: 'openseo' });
		}
	},
	/** Run the live API checks now (normally once a day). */
	apiCheck: async () => {
		if (config.demo) return fail(400, { error: 'Demo mode has no live APIs to check.', section: 'apicheck' });
		const r = await runContractChecks({ notify: false });
		const bad = r.filter((x) => x.status === 'drift' || x.status === 'error').length;
		return { ok: `Checked ${r.filter((x) => x.status !== 'skipped').length} API(s)${bad ? `; ${bad} need a look` : ', all as expected'}.`, section: 'apicheck' };
	},
	openseoRemove: async () => {
		for (const i of listIntegrations('openseo')) removeIntegration(i.id);
		db().prepare("DELETE FROM site_links WHERE kind = 'openseo'").run();
		return { ok: 'OpenSEO disconnected.', section: 'openseo' };
	}
};
