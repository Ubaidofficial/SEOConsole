import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, openDb } from '../src/lib/server/db';
import { ensureDemoAccounts, upsertGoogleAccount } from '../src/lib/server/accounts';
import { createApiKey } from '../src/lib/server/apikeys';
import { handleRest } from '../src/lib/server/rest';
import { MCP_READ_TOOL_NAMES } from '../src/lib/server/mcp';
import { ga4Rows, GA4_MAX_ROWS } from '../src/lib/server/mcp-ga4';

/**
 * The live GA4 tools (run_ga4_report, run_ga4_realtime_report, get_ga4_fields, get_ga4_property): the request each one sends to
 * Google for the site's linked property, and how the answer comes back. Google is never called: fetch is replaced per test.
 */
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
let key = '';
let sent: { url: string; body: any }[] = [];

const post = async (tool: string, args: Record<string, unknown>) => {
	const r = await handleRest(new Request(`http://x/api/v1/${tool}`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(args) }), tool);
	return { status: r.status, body: (await r.json()) as any };
};
const answerWith = (fn: (url: string, body: any) => Response) =>
	vi.stubGlobal('fetch', async (u: string, init?: RequestInit) => {
		const body = init?.body ? JSON.parse(String(init.body)) : undefined;
		sent.push({ url: u, body });
		return fn(u, body);
	});
/** Links site 1 to a real (non-demo) Google account and GA4 property 9. */
const linkReal = () => {
	const id = upsertGoogleAccount({ sub: 'real', email: 'r@b.c', accessToken: 'AT', refreshToken: 'RT', expiresIn: 3600, scope: 'analytics.readonly' });
	db().prepare("DELETE FROM site_links WHERE site_id = 1 AND kind = 'ga4'").run();
	db().prepare("INSERT INTO site_links (site_id, kind, account_id, external_id, created_at) VALUES (1, 'ga4', ?, 'properties/9', ?)").run(id, Date.now());
};

beforeAll(async () => {
	globalThis.__openSiteConsoleDb = openDb(':memory:');
	process.env.DEMO_MODE = '1';
	process.env.SCHEDULER = '0';
	await ensureDemoAccounts();
	key = createApiKey('ga4', null).key;
	linkReal();
});
beforeEach(() => (sent = []));
afterEach(() => vi.unstubAllGlobals());

describe('the live GA4 tools', () => {
	it('are four tools that only read', () => {
		for (const n of ['run_ga4_report', 'run_ga4_realtime_report', 'get_ga4_fields', 'get_ga4_property']) expect(MCP_READ_TOOL_NAMES, n).toContain(n);
	});

	it('run_ga4_report sends the chosen fields, range, filter and sort to the linked property, and returns rows keyed by field', async () => {
		answerWith(() =>
			json({
				dimensionHeaders: [{ name: 'sessionDefaultChannelGroup' }],
				metricHeaders: [{ name: 'sessions', type: 'TYPE_INTEGER' }, { name: 'engagementRate', type: 'TYPE_FLOAT' }],
				rows: [
					{ dimensionValues: [{ value: 'Organic Search' }], metricValues: [{ value: '120' }, { value: '0.61' }] },
					{ dimensionValues: [{ value: 'Direct' }], metricValues: [{ value: '80' }, { value: '0.5' }] }
				],
				totals: [{ dimensionValues: [{ value: 'RESERVED_TOTAL' }], metricValues: [{ value: '200' }, { value: '0.57' }] }],
				rowCount: 5,
				metadata: { currencyCode: 'EUR', timeZone: 'Europe/Madrid', subjectToThresholding: true }
			})
		);
		const filter = { filter: { fieldName: 'country', stringFilter: { value: 'Spain' } } };
		const r = await post('run_ga4_report', { site: '1', metrics: ['sessions', 'engagementRate'], dimensions: ['sessionDefaultChannelGroup'], startDate: '2026-11-01', endDate: '2026-11-30', dimensionFilter: filter, orderBy: ['-sessions'], limit: 2 });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		expect(sent).toHaveLength(1);
		expect(sent[0].url).toBe('https://analyticsdata.googleapis.com/v1beta/properties/9:runReport');
		expect(sent[0].body).toMatchObject({
			dateRanges: [{ startDate: '2026-11-01', endDate: '2026-11-30' }],
			dimensions: [{ name: 'sessionDefaultChannelGroup' }],
			metrics: [{ name: 'sessions' }, { name: 'engagementRate' }],
			dimensionFilter: filter,
			orderBys: [{ metric: { metricName: 'sessions' }, desc: true }],
			limit: 2,
			offset: 0
		});
		const d = r.body.data;
		expect(d.rows).toEqual([{ sessionDefaultChannelGroup: 'Organic Search', sessions: 120, engagementRate: 0.61 }, { sessionDefaultChannelGroup: 'Direct', sessions: 80, engagementRate: 0.5 }]);
		expect(d.totals[0].sessions).toBe(200);
		expect(d.rowCount).toBe(5);
		expect(d.more).toContain('offset 2');
		expect(d.currency).toBe('EUR');
		expect(d.notes.join(' ')).toContain('thresholds');
	});

	it('run_ga4_report defaults to the last 28 days sorted by the first metric, and can compare two ranges', async () => {
		answerWith(() => json({ dimensionHeaders: [{ name: 'dateRange' }], metricHeaders: [{ name: 'sessions' }], rows: [{ dimensionValues: [{ value: 'current' }], metricValues: [{ value: '3' }] }], rowCount: 1 }));
		const plain = await post('run_ga4_report', { site: '1', metrics: ['sessions'] });
		expect(plain.status).toBe(200);
		expect(sent[0].body.dateRanges).toEqual([{ startDate: '28daysAgo', endDate: 'yesterday', name: 'current' }]);
		expect(plain.body.data.dateRanges).toEqual([{ startDate: '28daysAgo', endDate: 'yesterday', name: 'current' }]);
		expect(sent[0].body.orderBys).toEqual([{ metric: { metricName: 'sessions' }, desc: true }]);
		expect(plain.body.data.more).toBeUndefined();
		await post('run_ga4_report', { site: '1', metrics: ['sessions'], startDate: '7daysAgo', endDate: 'yesterday', compareStartDate: '14daysAgo', compareEndDate: '8daysAgo' });
		expect(sent[1].body.dateRanges).toHaveLength(2);
		expect(sent[1].body.dateRanges[1]).toEqual({ startDate: '14daysAgo', endDate: '8daysAgo', name: 'compare' });
		// GA4 rejects names beginning with "date_range_" (they are reserved for its own defaults).
		for (const b of sent) for (const d of b.body.dateRanges) expect(d.name).not.toMatch(/^date_range_/);
	});

	it('run_ga4_report refuses a bad request before asking Google, and passes Google\'s own refusal on', async () => {
		answerWith(() => json({ error: { code: 400, message: 'Field fooBar is not a valid metric.', status: 'INVALID_ARGUMENT' } }, 400));
		for (const args of [{ site: '1' }, { site: '1', metrics: ['sessions; drop'] }, { site: '1', metrics: ['sessions'], startDate: 'last week' }, { site: '1', metrics: ['sessions'], dimensionFilter: [1] }, { site: '1', metrics: ['sessions'], compareStartDate: '7daysAgo' }]) {
			const r = await post('run_ga4_report', args);
			expect(r.status, JSON.stringify(args)).toBe(400);
		}
		expect(sent).toHaveLength(0);
		const g = await post('run_ga4_report', { site: '1', metrics: ['fooBar'] });
		expect(g.status).toBe(400);
		expect(JSON.stringify(g.body)).toContain('not a valid metric');
	});

	it('caps the rows one call returns', async () => {
		answerWith(() => json({ rows: [], rowCount: 0 }));
		await post('run_ga4_report', { site: '1', metrics: ['sessions'], limit: 999999 });
		expect(sent[0].body.limit).toBe(GA4_MAX_ROWS);
	});

	it('run_ga4_realtime_report asks Realtime for the window and defaults to active users', async () => {
		answerWith(() => json({ dimensionHeaders: [{ name: 'country' }], metricHeaders: [{ name: 'activeUsers' }], rows: [{ dimensionValues: [{ value: 'Spain' }], metricValues: [{ value: '4' }] }], rowCount: 1 }));
		const r = await post('run_ga4_realtime_report', { site: '1', dimensions: ['country'], startMinutesAgo: 9 });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		expect(sent[0].url).toBe('https://analyticsdata.googleapis.com/v1beta/properties/9:runRealtimeReport');
		expect(sent[0].body.metrics).toEqual([{ name: 'activeUsers' }]);
		expect(sent[0].body.minuteRanges).toEqual([{ startMinutesAgo: 9, endMinutesAgo: 0 }]);
		expect(sent[0].body).not.toHaveProperty('offset'); // not a Realtime request field
		expect(r.body.data.rows).toEqual([{ country: 'Spain', activeUsers: 4 }]);
	});

	it('get_ga4_fields lists the property\'s custom fields by default, every field with kind=all', async () => {
		answerWith(() =>
			json({
				dimensions: [{ apiName: 'country', uiName: 'Country', category: 'Geography' }, { apiName: 'customEvent:plan', uiName: 'Plan', category: 'Custom', customDefinition: true }],
				metrics: [{ apiName: 'sessions', uiName: 'Sessions', type: 'TYPE_INTEGER' }]
			})
		);
		const custom = await post('get_ga4_fields', { site: '1' });
		expect(sent[0].url).toBe('https://analyticsdata.googleapis.com/v1beta/properties/9/metadata');
		expect(custom.body.data.dimensions.map((d: any) => d.apiName)).toEqual(['customEvent:plan']);
		expect(custom.body.data.metrics).toEqual([]);
		const all = await post('get_ga4_fields', { site: '1', kind: 'all', search: 'sess' });
		expect(all.body.data.metrics.map((m: any) => m.apiName)).toEqual(['sessions']);
		expect(all.body.data.dimensions).toEqual([]);
	});

	it('get_ga4_property reads the property, streams, key events and Ads links, and a refused part errors alone', async () => {
		answerWith((u) => {
			if (u.endsWith('/properties/9')) return json({ displayName: 'Shop', timeZone: 'Europe/Madrid', currencyCode: 'EUR', parent: 'accounts/1' });
			if (u.includes('/dataStreams')) return json({ dataStreams: [{ type: 'WEB_DATA_STREAM', displayName: 'Web', webStreamData: { measurementId: 'G-ABC123', defaultUri: 'https://shop.example' } }] });
			if (u.includes('/keyEvents')) return json({ keyEvents: [{ eventName: 'purchase', countingMethod: 'ONCE_PER_EVENT', custom: false }] });
			return json({ error: { code: 403, message: 'The caller does not have permission' } }, 403);
		});
		const r = await post('get_ga4_property', { site: '1' });
		expect(r.status, JSON.stringify(r.body)).toBe(200);
		const d = r.body.data;
		expect(sent.every((s) => s.url.startsWith('https://analyticsadmin.googleapis.com/v1beta/properties/9'))).toBe(true);
		expect(d.details).toMatchObject({ displayName: 'Shop', currency: 'EUR' });
		expect(d.dataStreams).toEqual([{ name: 'Web', type: 'WEB_DATA_STREAM', measurementId: 'G-ABC123', url: 'https://shop.example' }]);
		expect(d.keyEvents[0].event).toBe('purchase');
		expect(d.googleAdsLinks.error).toContain('permission');
	});

	it('a site without GA4 says so, and a demo property is not asked', async () => {
		answerWith(() => json({}));
		db().prepare("DELETE FROM site_links WHERE site_id = 1 AND kind = 'ga4'").run();
		const none = await post('run_ga4_report', { site: '1', metrics: ['sessions'] });
		expect(none.body.data).toMatchObject({ linked: false });
		const demo = db().prepare('SELECT id FROM accounts WHERE is_demo = 1 LIMIT 1').get() as { id: number };
		db().prepare("INSERT INTO site_links (site_id, kind, account_id, external_id, created_at) VALUES (1, 'ga4', ?, 'properties/1', ?)").run(demo.id, Date.now());
		for (const t of ['run_ga4_report', 'run_ga4_realtime_report', 'get_ga4_fields', 'get_ga4_property']) {
			const r = await post(t, { site: '1', metrics: ['sessions'] });
			expect(r.body.data, t).toMatchObject({ demo: true });
		}
		expect(sent).toHaveLength(0);
		linkReal();
	});

	it('ga4Rows keys values by the response headers and reads metrics as numbers', () => {
		expect(ga4Rows({ dimensionHeaders: [{ name: 'a' }], metricHeaders: [{ name: 'm' }], rows: [{ dimensionValues: [{ value: 'x' }], metricValues: [{ value: '1.5' }] }] })).toEqual({ rows: [{ a: 'x', m: 1.5 }], totals: undefined });
	});
});
