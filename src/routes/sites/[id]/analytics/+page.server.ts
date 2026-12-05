import type { Actions, PageServerLoad } from './$types';
import { realtimeFor } from '$lib/server/realtime';
import { db } from '$lib/server/db';
import { getSite } from '$lib/server/clients';
import { dailySeries, periodFor, siteEnd } from '$lib/server/queries';
import { linksFor } from '$lib/server/links';
import { pctChangeMin } from '$lib/analytics';
import { makePeriod, pacificToday, retentionHorizon } from '$lib/server/dates';
import { ga4ValuesReport } from '$lib/server/ga4values';
import { aiTrafficReport, keyEventsReport, landingPagesReport, trafficSourcesReport } from '$lib/server/insights';

export const load: PageServerLoad = async ({ params, parent }) => {
	const { days } = await parent();
	const site = getSite(Number(params.id))!;
	const link = linksFor(site.id).ga4;
	if (!link) return { linked: false as const };
	const d = db();
	// GA4's own window, as on the Overview and Dashboard GA4 cards: the chosen days ending on GA4's newest complete day (GA4 is
	// synced up to today, and today is still in progress). Unique users are stored for this same window.
	const today = pacificToday();
	const newest = (d.prepare('SELECT MAX(date) b FROM ga4_daily WHERE site_id = ? AND date < ?').get(site.id, today) as { b: string | null }).b;
	const p = newest ? makePeriod(newest, days) : periodFor(site, days);
	// The chart sets organic sessions beside Google clicks, so it covers only the days both sources have.
	const gscEnd = siteEnd(site);
	const chartEnd = p.end < gscEnd ? p.end : gscEnd;
	type R = { channel: string; sessions: number; engaged: number; users: number; keyEvents: number; pageviews: number };
	const byChannel = (s: string, e: string) => d.prepare('SELECT channel, SUM(sessions) sessions, SUM(engaged_sessions) engaged, SUM(users) users, SUM(key_events) keyEvents, SUM(pageviews) pageviews FROM ga4_daily WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY channel ORDER BY sessions DESC').all(site.id, s, e) as R[];
	// The first GA4 sync reaches back to the retention horizon, so the period before is stored once that (or the first day) is before it
	const first = (d.prepare('SELECT MIN(date) f FROM ga4_daily WHERE site_id = ?').get(site.id) as { f: string | null }).f;
	const horizon = retentionHorizon(today);
	const comparable = !!first && (horizon < first ? horizon : first) <= p.prevStart;
	const prev = comparable ? new Map(byChannel(p.prevStart, p.prevEnd).map((r) => [r.channel, r])) : null;
	const organic = new Map((d.prepare("SELECT date, sessions FROM ga4_daily WHERE site_id = ? AND channel = 'Organic Search' AND date BETWEEN ? AND ?").all(site.id, p.start, p.end) as { date: string; sessions: number }[]).map((r) => [r.date, r.sessions]));
	// Unique users over the whole window (GA4's "Total users"). Daily users cannot be added across days.
	const uniqueUsers = new Map((d.prepare('SELECT channel, users FROM ga4_period_users WHERE site_id = ? AND days = ?').all(site.id, days) as { channel: string; users: number }[]).map((r) => [r.channel, r.users]));
	// Engagement time and revenue are whole-window reports, kept for the stored period lengths only: null for any other period.
	const values = ga4ValuesReport(site, days);
	const ok = values.linked && values.status === 'ok' ? values : null;
	const valueOf = new Map((ok?.channels ?? []).map((r) => [r.key, r]));
	const landing = landingPagesReport(site, days);
	const pageValue = new Map((ok?.landing ?? []).map((r) => [r.key, r]));
	return {
		linked: true as const,
		comparable,
		ai: aiTrafficReport(site, days),
		sources: trafficSourcesReport(site, days),
		landing: landing.linked && landing.status === 'ok' ? { ...landing, rows: landing.rows.map((r) => ({ ...r, avgTime: pageValue.get(r.page)?.avgEngagementSec ?? null, revenue: pageValue.get(r.page)?.revenue ?? null })) } : landing,
		values,
		keyEvents: keyEventsReport(site, days),
		property: link.label ?? link.external_id,
		status: { state: link.sync_status, message: link.sync_message, lastSync: link.last_sync_at },
		window: { start: p.start, end: p.end },
		// every channel's sessions the period before, so the total's change is not rebuilt from rounded per-channel changes
		prevSessions: prev ? [...prev.values()].reduce((a, r) => a + r.sessions, 0) : null,
		series: dailySeries(site.id, p.start, chartEnd).map((g) => ({ date: g.date, clicks: organic.get(g.date) ?? 0, impressions: g.clicks, position: 0 })),
		channels: byChannel(p.start, p.end).map((r) => ({ channel: r.channel, sessions: r.sessions, sessionsDelta: prev ? pctChangeMin(r.sessions, prev.get(r.channel)?.sessions ?? 0, 10) : null, engagementRate: r.sessions ? r.engaged / r.sessions : 0, users: uniqueUsers.get(r.channel) ?? null, keyEvents: Math.round(r.keyEvents * 10) / 10, pageviews: r.pageviews, avgTime: valueOf.get(r.channel)?.avgEngagementSec ?? null, revenue: valueOf.get(r.channel)?.revenue ?? null }))
	};
};

export const actions: Actions = {
	/** GA4 Realtime: events in the last 30 minutes, read live from Google (nothing stored, nothing changed). */
	realtime: async ({ params }) => ({ realtime: await realtimeFor(Number(params.id)) })
};
