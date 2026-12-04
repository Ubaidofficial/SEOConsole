import { googleJson, accessToken, type HttpOptions } from './google';
import { db, audit } from './db';
import { linksFor } from './links';
import { ga4SourceFor } from './channels';
import { hasGa4Write } from './ga4write';

/**
 * GA4 Enhanced measurement for a site's web data stream: the switches for outbound clicks, scrolls, site search, video, file
 * downloads, page changes and form interactions, which GA4 collects without any tag change. Read with analytics.readonly, changed
 * with analytics.edit (the grant the Connect page's "Set up GA4 & Tag Manager" asks for).
 *
 * Checked against Google's Admin API reference when this was written (Enhanced measurement is only in v1alpha):
 *  - dataStreams.list:                      GET  /v1beta/{properties/123}/dataStreams → dataStreams[] {name, type, displayName, webStreamData}
 *  - dataStreams.getEnhancedMeasurementSettings:    GET   /v1alpha/{properties/123/dataStreams/456/enhancedMeasurementSettings}
 *  - dataStreams.updateEnhancedMeasurementSettings: PATCH the same name, ?updateMask=outboundClicksEnabled,…, body = the settings
 */
const BETA = 'https://analyticsadmin.googleapis.com/v1beta';
const ALPHA = 'https://analyticsadmin.googleapis.com/v1alpha';

/** Short names (what the MCP tool takes) and GA4's field for each. `stream` is the main switch: off, none of the others collect. */
export const EM_SWITCHES = {
	stream: 'streamEnabled',
	scrolls: 'scrollsEnabled',
	outboundClicks: 'outboundClicksEnabled',
	siteSearch: 'siteSearchEnabled',
	videoEngagement: 'videoEngagementEnabled',
	fileDownloads: 'fileDownloadsEnabled',
	pageChanges: 'pageChangesEnabled',
	formInteractions: 'formInteractionsEnabled'
} as const;
export type EmSwitch = keyof typeof EM_SWITCHES;
export type EmSettings = Partial<Record<EmSwitch, boolean>>;
export interface EmStream { stream: string; displayName: string; measurementId: string; uri: string }

export interface EmAdmin {
	webStreams(property: string): Promise<EmStream[]>;
	get(stream: string): Promise<EmSettings>;
	update(stream: string, changes: EmSettings): Promise<EmSettings>;
}

const fromApi = (r: Record<string, unknown>): EmSettings =>
	Object.fromEntries(Object.entries(EM_SWITCHES).map(([k, f]) => [k, r[f] === true])) as EmSettings;

export function realEmAdmin(accountId: number, http: HttpOptions = {}): EmAdmin {
	const call = <T>(url: string, init?: RequestInit) => googleJson<T>(() => accessToken(accountId), url, init, http);
	return {
		async webStreams(property) {
			const r = await call<{ dataStreams?: { name?: string; type?: string; displayName?: string; webStreamData?: { measurementId?: string; defaultUri?: string } }[] }>(`${BETA}/${property}/dataStreams?pageSize=200`);
			return (r.dataStreams ?? [])
				.filter((s) => s.name && s.type === 'WEB_DATA_STREAM' && s.webStreamData?.measurementId)
				.map((s) => ({ stream: s.name!, displayName: s.displayName ?? '', measurementId: s.webStreamData!.measurementId!, uri: s.webStreamData!.defaultUri ?? '' }));
		},
		async get(stream) {
			return fromApi(await call<Record<string, unknown>>(`${ALPHA}/${stream}/enhancedMeasurementSettings`));
		},
		async update(stream, changes) {
			const keys = Object.keys(changes) as EmSwitch[];
			const body = Object.fromEntries(keys.map((k) => [EM_SWITCHES[k], changes[k]]));
			const mask = keys.map((k) => EM_SWITCHES[k]).join(',');
			const r = await call<Record<string, unknown>>(`${ALPHA}/${stream}/enhancedMeasurementSettings?updateMask=${encodeURIComponent(mask)}`, { method: 'PATCH', body: JSON.stringify(body) });
			return fromApi(r);
		}
	};
}

/** Demo accounts: GA4's defaults for a new web stream (everything on but form interactions), kept in memory. */
export const demoEm = new Map<string, EmSettings>();
function demoEmAdmin(accountId: number): EmAdmin {
	return {
		webStreams: async (property) =>
			(await ga4SourceFor(accountId).measurementIds(property)).map((m, i) => ({ stream: `${property}/dataStreams/${1000 + i}`, displayName: 'Demo stream', measurementId: m, uri: '' })),
		get: async (s) => ({ ...(demoEm.get(s) ?? { stream: true, scrolls: true, outboundClicks: true, siteSearch: true, videoEngagement: true, fileDownloads: true, pageChanges: true, formInteractions: false }) }),
		update: async (s, c) => {
			const next = { ...(await demoEmAdmin(accountId).get(s)), ...c };
			demoEm.set(s, next);
			return { ...next };
		}
	};
}

/** The `settings` argument, checked: only known switches, only true/false. */
export function checkSwitches(input: unknown): EmSettings | { error: string } {
	if (input == null) return {};
	if (typeof input !== 'object' || Array.isArray(input)) return { error: '`settings` is an object such as {"outboundClicks": true}.' };
	const out: EmSettings = {};
	for (const [k, v] of Object.entries(input)) {
		if (!(k in EM_SWITCHES)) return { error: `Unknown switch "${k}". Known: ${Object.keys(EM_SWITCHES).join(', ')}.` };
		if (typeof v !== 'boolean') return { error: `"${k}" must be true or false.` };
		out[k as EmSwitch] = v;
	}
	return out;
}

export interface EmResult {
	ok: boolean;
	error?: string;
	needsGrant?: boolean;
	property?: string;
	stream?: EmStream;
	current?: EmSettings;
	/** Switches that would change (preview) or did change (apply), as switch → new value. */
	changes?: EmSettings;
	applied?: boolean;
	after?: EmSettings;
	note?: string;
}

/**
 * Read a site's Enhanced measurement settings, and with `apply` change the switches given. Only switches whose value differs are
 * sent (the update mask names exactly those), so a call never touches a setting it was not asked about.
 */
export async function enhancedMeasurement(
	siteId: number,
	o: { settings?: EmSettings; measurementId?: string; apply?: boolean; admin?: EmAdmin } = {}
): Promise<EmResult> {
	const link = linksFor(siteId).ga4;
	if (!link?.account_id) return { ok: false, error: 'Link a GA4 property to this site first (Connect page).' };
	const acc = db().prepare('SELECT id, scopes, is_demo FROM accounts WHERE id = ?').get(link.account_id) as { id: number; scopes: string; is_demo: number } | undefined;
	if (!acc) return { ok: false, error: 'The Google account linked to this GA4 property is gone; reconnect it on the Connect page.' };
	const admin = o.admin ?? (acc.is_demo ? demoEmAdmin(acc.id) : realEmAdmin(acc.id));
	const property = link.external_id;

	const streams = await admin.webStreams(property);
	const wanted = o.measurementId?.trim().toUpperCase();
	const stream = wanted ? streams.find((s) => s.measurementId === wanted) : streams.length === 1 ? streams[0] : undefined;
	if (!stream) {
		const list = streams.map((s) => s.measurementId).join(', ') || 'none';
		return { ok: false, property, error: wanted ? `${wanted} is not a web stream of ${property} (its web streams: ${list}).` : `${property} has ${streams.length} web streams (${list}); say which with measurementId.` };
	}

	const current = await admin.get(stream.stream);
	const changes = Object.fromEntries(Object.entries(o.settings ?? {}).filter(([k, v]) => current[k as EmSwitch] !== v)) as EmSettings;
	const end = { ...current, ...changes };
	const note = end.stream === false && Object.entries(end).some(([k, v]) => k !== 'stream' && v) ? 'The main switch (stream) is off, so none of these events are collected until it is on.' : undefined;
	const base = { property, stream, current, changes, ...(note ? { note } : {}) };

	if (!o.apply || Object.keys(changes).length === 0) return { ok: true, applied: false, ...base };
	if (!hasGa4Write(acc)) return { ok: false, needsGrant: true, ...base, error: 'SEOConsole can read this GA4 property but not change it yet.' };
	const after = await admin.update(stream.stream, changes);
	audit('ga4.enhanced_measurement_updated', { siteId, accountId: acc.id, detail: `${stream.measurementId}: ${Object.entries(changes).map(([k, v]) => `${k}=${v}`).join(', ')}` });
	return { ok: true, applied: true, ...base, after };
}
