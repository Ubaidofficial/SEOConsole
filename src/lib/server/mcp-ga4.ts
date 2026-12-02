/**
 * Live GA4 tools: any report on a site's linked GA4 property, read from Google on each call (nothing is stored). They mirror the
 * read tools of Google's own Analytics MCP server (run_report, run_realtime_report, get_custom_dimensions_and_metrics,
 * get_property_details and friends) but use the GA4 access the site already has here, so no Google Cloud project, gcloud login or
 * Python is needed, and a key only reaches the properties linked to the sites it may see. All four only read (analytics.readonly).
 */
import { db } from './db';
import { linksFor } from './links';
import { propertyInfo, propertyList, reportFields, runRealtimeRaw, runReportRaw, type Ga4RawReport } from './ga4';
import { resolveSite, siteArg, type Site, type Tool } from './mcp-core';

/** Rows one call returns at most; page with `offset` past that. GA4 itself allows 250,000, far more than an agent can read. */
export const GA4_MAX_ROWS = 1000;
const DATE = /^(\d{4}-\d{2}-\d{2}|today|yesterday|\d{1,4}daysAgo)$/;

interface Linked { property: string; accountId: number; demo: boolean }

/** The GA4 property linked to a site the key may see, or null when none is linked. */
function linkedProperty(site: Site): Linked | null {
	const link = linksFor(site.id).ga4;
	if (!link?.account_id || !link.external_id) return null;
	const demo = !!(db().prepare('SELECT is_demo d FROM accounts WHERE id = ?').get(link.account_id) as { d: number } | undefined)?.d;
	return { property: link.external_id, accountId: link.account_id, demo };
}

const NOT_LINKED = { linked: false, note: 'No GA4 property is linked to this site. Link one on the site\'s Analytics page, then call again.' };
const DEMO = { linked: true, demo: true, note: 'Demo site: there is no real GA4 property behind it, so live GA4 reports have nothing to read.' };

const names = (v: unknown, what: string, max: number): string[] => {
	const list = (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((x) => String(x).trim()).filter(Boolean);
	for (const n of list) if (!/^[A-Za-z0-9_:]+$/.test(n)) throw new Error(`"${n}" is not a GA4 ${what} name (letters, digits, _ and : only; see get_ga4_fields).`);
	if (list.length > max) throw new Error(`At most ${max} ${what}s per report.`);
	return list;
};

/** A Data API FilterExpression, passed through as given (an object, or JSON text from the REST API). */
const filter = (v: unknown, what: string): object | undefined => {
	if (v == null || v === '') return undefined;
	const o = typeof v === 'string' ? (() => { try { return JSON.parse(v); } catch { throw new Error(`${what} must be a GA4 FilterExpression object (JSON).`); } })() : v;
	if (typeof o !== 'object' || Array.isArray(o)) throw new Error(`${what} must be a GA4 FilterExpression object, e.g. {"filter":{"fieldName":"country","stringFilter":{"value":"Spain"}}}.`);
	return o as object;
};

/** "-sessions" sorts by sessions, largest first; "date" by date, oldest first. A name in `metrics` sorts as a metric, any other as a dimension. */
const orderBys = (v: unknown, metrics: string[]) => {
	const raw = (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(',') : []).map((x) => x.trim()).filter(Boolean);
	if (raw.length > 5) throw new Error('At most 5 orderBy fields.');
	return raw.map((r) => {
		const desc = r.startsWith('-');
		const [name] = names([r.replace(/^-/, '')], 'field', 1);
		return metrics.includes(name) ? { metric: { metricName: name }, desc } : { dimension: { dimensionName: name }, desc };
	});
};

/** Both filters, checked once. */
const filters = (a: Record<string, unknown>) => {
	const dimensionFilter = filter(a.dimensionFilter, 'dimensionFilter');
	const metricFilter = filter(a.metricFilter, 'metricFilter');
	return { ...(dimensionFilter ? { dimensionFilter } : {}), ...(metricFilter ? { metricFilter } : {}) };
};

const rowLimit = (a: Record<string, unknown>) => Math.min(GA4_MAX_ROWS, Math.max(1, Number(a.limit) || 100));

/** Rows as plain objects keyed by field name, metrics as numbers. */
export function ga4Rows(r: Ga4RawReport) {
	const dims = (r.dimensionHeaders ?? []).map((h) => h.name);
	const mets = (r.metricHeaders ?? []).map((h) => h.name);
	const row = (x: NonNullable<Ga4RawReport['rows']>[number]) => {
		const o: Record<string, string | number> = {};
		dims.forEach((d, i) => (o[d] = x.dimensionValues?.[i]?.value ?? ''));
		mets.forEach((m, i) => (o[m] = Number(x.metricValues?.[i]?.value ?? 0)));
		return o;
	};
	return { rows: (r.rows ?? []).map(row), totals: r.totals?.length ? r.totals.map(row) : undefined };
}

/** What a report answer says about itself: currency, time zone, and whether GA4 hid or grouped rows (worth telling the reader). */
function about(r: Ga4RawReport, shown: number, offset: number) {
	const m = r.metadata ?? {};
	const notes: string[] = [];
	if (m.subjectToThresholding) notes.push('GA4 applied thresholds: rows with few users may be left out (Google signals or demographics in the report).');
	if (m.dataLossFromOtherRow) notes.push('Some rows were grouped into "(other)" because the property hit GA4\'s row limit for this query.');
	if (m.samplingMetadatas?.length) notes.push('This report is sampled.');
	const rowCount = r.rowCount ?? shown;
	return {
		rowCount,
		...(offset + shown < rowCount ? { more: `Showing ${offset + 1}–${offset + shown} of ${rowCount}. Call again with offset ${offset + shown} for the next rows.` } : {}),
		...(m.currencyCode ? { currency: m.currencyCode } : {}),
		...(m.timeZone ? { timeZone: m.timeZone } : {}),
		...(notes.length ? { notes } : {}),
		...(r.propertyQuota ? { quota: Object.fromEntries(Object.entries(r.propertyQuota).map(([k, q]) => [k, { consumed: q.consumed ?? 0, remaining: q.remaining ?? null }])) } : {})
	};
}

const reportSchema = {
	...siteArg,
	metrics: { type: 'array', items: { type: 'string' }, description: 'GA4 API names, 1-10, e.g. sessions, activeUsers, keyEvents' },
	dimensions: { type: 'array', items: { type: 'string' }, description: 'GA4 API names, up to 9, e.g. date, sessionSourceMedium, landingPage' },
	dimensionFilter: { type: 'object', description: 'Data API FilterExpression' },
	metricFilter: { type: 'object' },
	orderBy: { type: 'array', items: { type: 'string' }, description: '-name sorts largest first (default: -first metric)' },
	limit: { type: 'integer' },
	offset: { type: 'integer' },
	quota: { type: 'boolean' }
};

/** Realtime takes no offset (RunRealtimeReportRequest has limit only). */
const { offset: _offset, ...reportSchemaNoOffset } = reportSchema;

export const GA4_READ_TOOLS: Tool[] = [
	{
		name: 'run_ga4_report',
		description: `Any GA4 report on the site's linked property, live (Data API runReport): dimensions, metrics, dates, filters, sort; up to ${GA4_MAX_ROWS} rows a call. For when get_ga4_summary has no view for it. Field names: get_ga4_fields.`,
		schema: {
			...reportSchema,
			startDate: { type: 'string', description: 'YYYY-MM-DD or NdaysAgo (default 28daysAgo)' },
			endDate: { type: 'string', description: 'default yesterday' },
			compareStartDate: { type: 'string', description: 'optional second range' },
			compareEndDate: { type: 'string' },
			currencyCode: { type: 'string' }
		},
		run: async (a, sites) => {
			const site = resolveSite(sites, a.site);
			const link = linkedProperty(site);
			if (!link) return NOT_LINKED;
			const metrics = names(a.metrics, 'metric', 10);
			if (!metrics.length) throw new Error('Give at least one metric, e.g. ["sessions"] (see get_ga4_fields).');
			const dimensions = names(a.dimensions, 'dimension', 9);
			const range = (s: unknown, e: unknown, name: string) => {
				const startDate = String(s ?? '').trim() || '28daysAgo';
				const endDate = String(e ?? '').trim() || 'yesterday';
				for (const d of [startDate, endDate]) if (!DATE.test(d)) throw new Error(`"${d}" is not a GA4 date: use YYYY-MM-DD, today, yesterday or NdaysAgo.`);
				return { startDate, endDate, name };
			};
			// GA4 refuses range names that start with "date_range_"; with two ranges each row's dateRange dimension carries these names.
			const dateRanges = [range(a.startDate, a.endDate, 'current')];
			if (a.compareStartDate || a.compareEndDate) {
				if (!a.compareStartDate || !a.compareEndDate) throw new Error('Give both compareStartDate and compareEndDate.');
				dateRanges.push(range(a.compareStartDate, a.compareEndDate, 'compare'));
			}
			const limit = rowLimit(a);
			const offset = Math.max(0, Number(a.offset) || 0);
			const order = orderBys(a.orderBy, metrics);
			const body = {
				dateRanges,
				dimensions: dimensions.map((name) => ({ name })),
				metrics: metrics.map((name) => ({ name })),
				...filters(a),
				orderBys: order.length ? order : [{ metric: { metricName: metrics[0] }, desc: true }],
				limit,
				offset,
				metricAggregations: ['TOTAL'],
				...(typeof a.currencyCode === 'string' && /^[A-Za-z]{3}$/.test(a.currencyCode) ? { currencyCode: a.currencyCode.toUpperCase() } : {}),
				...(a.quota === true ? { returnPropertyQuota: true } : {})
			};
			if (link.demo) return DEMO;
			const r = await runReportRaw(link.accountId, link.property, body);
			const { rows, totals } = ga4Rows(r);
			return { property: link.property, dateRanges, rows, totals, ...about(r, rows.length, offset) };
		}
	},
	{
		name: 'run_ga4_realtime_report',
		description: 'GA4 Realtime report (last 30 minutes, live) on the site\'s linked property. Realtime fields only, e.g. unifiedScreenName (page title), country, deviceCategory, eventName, minutesAgo; activeUsers (default), eventCount, keyEvents. No page path or source.',
		schema: {
			...reportSchemaNoOffset,
			startMinutesAgo: { type: 'integer', description: '0-29, default 29' },
			endMinutesAgo: { type: 'integer', description: 'default 0 (now)' }
		},
		run: async (a, sites) => {
			const site = resolveSite(sites, a.site);
			const link = linkedProperty(site);
			if (!link) return NOT_LINKED;
			const metrics = names(a.metrics, 'metric', 10);
			if (!metrics.length) metrics.push('activeUsers');
			const dimensions = names(a.dimensions, 'dimension', 9);
			const limit = rowLimit(a);
			const order = orderBys(a.orderBy, metrics);
			const mins = (v: unknown, d: number) => (v == null || v === '' ? d : Math.min(29, Math.max(0, Math.trunc(Number(v)) || 0)));
			const start = mins(a.startMinutesAgo, 29), end = mins(a.endMinutesAgo, 0);
			if (end > start) throw new Error('endMinutesAgo must not be larger than startMinutesAgo (0 is now).');
			const body = {
				dimensions: dimensions.map((name) => ({ name })),
				metrics: metrics.map((name) => ({ name })),
				...filters(a),
				orderBys: order.length ? order : [{ metric: { metricName: metrics[0] }, desc: true }],
				limit,
				minuteRanges: [{ startMinutesAgo: start, endMinutesAgo: end }],
				metricAggregations: ['TOTAL'],
				...(a.quota === true ? { returnPropertyQuota: true } : {})
			};
			if (link.demo) return DEMO;
			const r = await runRealtimeRaw(link.accountId, link.property, body);
			const { rows, totals } = ga4Rows(r);
			return { property: link.property, window: { startMinutesAgo: start, endMinutesAgo: end }, rows, totals, ...about(r, rows.length, 0) };
		}
	},
	{
		name: 'get_ga4_fields',
		description: 'Dimension and metric names run_ga4_report accepts for the site\'s GA4 property: kind=custom (default) the property\'s own, kind=all every field (narrow with search).',
		schema: { ...siteArg, kind: { type: 'string', enum: ['custom', 'all'] }, search: { type: 'string' } },
		run: async (a, sites) => {
			const site = resolveSite(sites, a.site);
			const link = linkedProperty(site);
			if (!link) return NOT_LINKED;
			if (link.demo) return DEMO;
			const f = await reportFields(link.accountId, link.property);
			const needle = typeof a.search === 'string' ? a.search.trim().toLowerCase() : '';
			const keep = (x: { apiName: string; uiName?: string; category?: string; customDefinition?: boolean }) =>
				(a.kind === 'all' || x.customDefinition === true) && (!needle || [x.apiName, x.uiName, x.category].some((s) => s?.toLowerCase().includes(needle)));
			const dimensions = f.dimensions.filter(keep).map((d) => ({ apiName: d.apiName, uiName: d.uiName, category: d.category, ...(d.customDefinition ? { custom: true } : {}) }));
			const metrics = f.metrics.filter(keep).map((m) => ({ apiName: m.apiName, uiName: m.uiName, type: m.type, category: m.category, ...(m.customDefinition ? { custom: true } : {}) }));
			return { property: link.property, kind: a.kind === 'all' ? 'all' : 'custom', counts: { dimensions: f.dimensions.length, metrics: f.metrics.length }, dimensions, metrics };
		}
	},
	{
		name: 'get_ga4_property',
		description: 'The site\'s linked GA4 property, live: time zone, currency, service level, data streams (measurement ID, URL), key events and Google Ads links. A part GA4 refuses errors alone.',
		schema: { ...siteArg },
		run: async (a, sites) => {
			const site = resolveSite(sites, a.site);
			const link = linkedProperty(site);
			if (!link) return NOT_LINKED;
			if (link.demo) return DEMO;
			const part = async <T>(p: Promise<T>) => p.then((value) => value, (e: unknown) => ({ error: e instanceof Error ? e.message : String(e) }));
			type Stream = { name?: string; type?: string; displayName?: string; createTime?: string; webStreamData?: { measurementId?: string; defaultUri?: string }; androidAppStreamData?: { packageName?: string }; iosAppStreamData?: { bundleId?: string } };
			type KeyEvent = { eventName?: string; countingMethod?: string; createTime?: string; custom?: boolean };
			type AdsLink = { customerId?: string; adsPersonalizationEnabled?: boolean; canManageClients?: boolean };
			const [info, streams, keyEvents, ads] = await Promise.all([
				part(propertyInfo(link.accountId, link.property)),
				part(propertyList<Stream>(link.accountId, link.property, 'dataStreams')),
				part(propertyList<KeyEvent>(link.accountId, link.property, 'keyEvents')),
				part(propertyList<AdsLink>(link.accountId, link.property, 'googleAdsLinks'))
			]);
			return {
				property: link.property,
				details: 'error' in info ? info : { displayName: info.displayName, timeZone: info.timeZone, currency: info.currencyCode, industry: info.industryCategory, serviceLevel: info.serviceLevel, propertyType: info.propertyType, created: info.createTime, account: info.parent },
				dataStreams: Array.isArray(streams)
					? streams.map((s) => ({ name: s.displayName, type: s.type, measurementId: s.webStreamData?.measurementId, url: s.webStreamData?.defaultUri, app: s.androidAppStreamData?.packageName ?? s.iosAppStreamData?.bundleId, created: s.createTime }))
					: streams,
				keyEvents: Array.isArray(keyEvents) ? keyEvents.map((k) => ({ event: k.eventName, counting: k.countingMethod, custom: k.custom, created: k.createTime })) : keyEvents,
				googleAdsLinks: Array.isArray(ads) ? ads.map((l) => ({ customerId: l.customerId, adsPersonalization: l.adsPersonalizationEnabled })) : ads
			};
		}
	}
];
