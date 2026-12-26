import { db, audit } from './db';
import { env, config } from './config';
import { displayName, type SiteRow } from './clients';
import { addDays, pacificToday } from './dates';
import { allSites, periodFor, summary, topPages, topQueries } from './queries';
import { computeMovers, type Keyed } from '../trends';
import { pctChange } from '../analytics';
import { rankActions } from '../actions';
import { ALERTS_SHOWN, URGENT_SHOWN, briefExcerpt, clicksSignificant, headlineOf, monthLabel, monthlyHeadline, renderMonthly, renderText, renderUrgent, type Digest, type DigestWeek, type MonthSite, type MonthlyReport, type SiteDigest } from '../digest';
import { comparability } from './insights';
import { queueFor } from './actions';
import { recentEvents } from './indexmon';
import { splitDrops } from './inspect';
import { updatesBetween } from './gupdates';
import { evaluateTestCached, listTests, mainResult } from './seotests';
import { mailConfig, parseRecipients, sendMail } from './mail';
import { coverageMap } from '../property';

/** Pages that left Google's index in the window, counted once each: lost for no reason the page gave, and gone as the page asked (404, noindex, redirect). */
function dropCounts(siteId: number, urls: string[]): { droppedPages: number; droppedAsTold: number } {
	const d = splitDrops(siteId, urls);
	return { droppedPages: d.lost.length, droppedAsTold: d.asTold.length };
}

const visibleSites = () => allSites().filter((s) => !['siteUnverifiedUser', 'none'].includes(s.permission));
/**
 * The sites a digest adds up: a URL-prefix property inside a Domain property is the same traffic again, so it is left out. `only` limits
 * it to some site ids (an API key's sites), with coverage worked out among those, so a property is never dropped for one the caller cannot see.
 */
export const digestSites = (only: Iterable<number> | null = null) => {
	const scope = only == null ? null : new Set(only);
	const v = visibleSites().filter((s) => !scope || scope.has(s.id));
	const covered = coverageMap(v);
	return v.filter((s) => !covered.has(s.id));
};
const keyed = (rows: { query?: string; page?: string; clicks: number; impressions: number; position: number }[]): Keyed[] => rows.map((r) => ({ key: (r.query ?? r.page)!, clicks: r.clicks, impressions: r.impressions, position: r.position }));
const lite = (xs: { key: string; change: number }[]) => xs.slice(0, 3).map((m) => ({ key: m.key, change: m.change }));

/** One site's week: the last 7 days against the 7 before, what changed, and its top actions. */
export function buildSiteDigest(site: SiteRow): SiteDigest {
	const p = periodFor(site, 7);
	const cmp = comparability(site, p);
	const now = summary(site.id, p.start, p.end);
	const prev = cmp.comparable ? summary(site.id, p.prevStart, p.prevEnd) : { clicks: 0, impressions: 0, position: 0 };
	let qm = { winners: [] as { key: string; change: number }[], losers: [] as { key: string; change: number }[] };
	let pm = qm;
	if (cmp.comparable) {
		qm = computeMovers(keyed(topQueries(site.id, p.start, p.end, {}, 50_000)), keyed(topQueries(site.id, p.prevStart, p.prevEnd, {}, 50_000)), { minChange: 5, limit: 3 });
		pm = computeMovers(keyed(topPages(site.id, p.start, p.end, {}, 20_000)), keyed(topPages(site.id, p.prevStart, p.prevEnd, {}, 20_000)), { minChange: 5, limit: 3 });
	}
	const since = Date.now() - 7 * 86_400_000;
	const decidedTests: SiteDigest['decidedTests'] = [];
	for (const t of listTests(site.id)) {
		try {
			const o = evaluateTestCached(site, t);
			const r = mainResult(o);
			if ((r.verdict === 'positive' || r.verdict === 'negative') && o.postDays >= 21) decidedTests.push({ name: t.name, verdict: r.verdict, lift: r.lift });
		} catch {
			/* shown on the Tests tab */
		}
	}
	const q = queueFor(site);
	return {
		siteId: site.id,
		name: displayName(site.site_url),
		week: { start: p.start, end: p.end },
		comparable: cmp.comparable,
		clicks: { now: now.clicks, prev: prev.clicks, change: cmp.comparable ? pctChange(now.clicks, prev.clicks) : null, significant: cmp.comparable && clicksSignificant(now.clicks, prev.clicks) },
		impressions: { now: now.impressions, prev: prev.impressions, change: cmp.comparable ? pctChange(now.impressions, prev.impressions) : null },
		position: { now: now.position, prev: prev.position },
		queryWinners: lite(qm.winners), queryLosers: lite(qm.losers), pageWinners: lite(pm.winners), pageLosers: lite(pm.losers),
		...dropCounts(site.id, recentEvents(site.id, 2000).filter((e) => e.at >= since && e.kind === 'deindexed').map((e) => e.url)),
		events: recentEvents(site.id, 200).filter((e) => e.at >= since).slice(0, 10).map((e) => ({ kind: e.kind, url: e.url, detail: e.detail })),
		updates: updatesBetween(p.start, p.end).map((u) => ({ name: u.name, kind: u.kind, begin: u.begin, end: u.end, startedThisWeek: u.begin >= p.start && u.begin <= p.end, endedThisWeek: !!u.end && u.end >= p.start && u.end <= p.end })),
		decidedTests: decidedTests.slice(0, 3),
		openActions: q.open.length,
		blockingActions: q.open.filter((a) => a.blocking).length,
		topActions: q.open.slice(0, 5).map((a) => ({ key: a.key, type: a.type, title: a.title, blocking: a.blocking, impact: a.impact, confidence: a.confidence, href: a.href }))
	};
}

/** The week's alerts, measured fixes and agent briefs for the digest's sites, newest first. */
export function buildWeek(sites: SiteRow[], now = Date.now()): DigestWeek {
	const d = db();
	const since = now - 7 * 86_400_000;
	const ids = sites.map((s) => s.id);
	const names = new Map(sites.map((s) => [s.id, displayName(s.site_url)]));
	const empty: DigestWeek = { alerts: { count: 0, items: [] }, outcomes: { improved: 0, worse: 0, noClearChange: 0, tooLittleData: 0, items: [] }, briefs: [] };
	if (!ids.length) return empty;
	const IN = `(${ids.map(() => '?').join(',')})`;
	const alerts = d.prepare(`SELECT site_id, title FROM alert_events WHERE site_id IN ${IN} AND positive = 0 AND opened_at >= ? ORDER BY opened_at DESC`).all(...ids, since) as { site_id: number; title: string }[];
	const outs = d.prepare(`SELECT site_id, title, verdict, auto FROM action_outcomes WHERE site_id IN ${IN} AND verdict IS NOT NULL AND evaluated_at >= ? ORDER BY (verdict = 'improved') DESC, (verdict = 'worse') DESC, evaluated_at DESC`).all(...ids, since) as { site_id: number; title: string; verdict: string; auto: number }[];
	const briefs = d.prepare(`SELECT r.site_id, r.brief FROM agent_runs r WHERE r.site_id IN ${IN} AND r.brief IS NOT NULL AND r.started_at >= ? AND r.started_at = (SELECT MAX(started_at) FROM agent_runs x WHERE x.site_id = r.site_id AND x.brief IS NOT NULL) ORDER BY r.started_at DESC`).all(...ids, since) as { site_id: number; brief: string }[];
	const count = (v: string) => outs.filter((o) => o.verdict === v).length;
	return {
		alerts: { count: alerts.length, items: alerts.slice(0, ALERTS_SHOWN).map((a) => ({ site: names.get(a.site_id)!, title: a.title })) },
		outcomes: { improved: count('improved'), worse: count('worse'), noClearChange: count('no-clear-change'), tooLittleData: count('too-little-data'), items: outs.filter((o) => o.verdict !== 'too-little-data').slice(0, 3).map((o) => ({ site: names.get(o.site_id)!, title: o.title, verdict: o.verdict, auto: !!o.auto })) },
		briefs: briefs.slice(0, 5).map((b) => ({ site: names.get(b.site_id)!, siteId: b.site_id, excerpt: briefExcerpt(b.brief) }))
	};
}

/** The digest for a set of sites (all visible ones by default). */
export function buildDigest(sites: SiteRow[] = digestSites(), now = Date.now()): Digest {
	const digests = sites.map((s) => {
		try {
			return buildSiteDigest(s);
		} catch {
			return null; // one broken site must not hide the others
		}
	}).filter((x): x is SiteDigest => !!x);
	const top = rankActions(
		digests.flatMap((s) => {
			const site = sites.find((x) => x.id === s.siteId)!;
			return queueFor(site).open.map((a) => ({ ...a, site: s.name }));
		})
	).slice(0, 10).map((a) => ({ key: a.key, type: a.type, title: a.title, blocking: a.blocking, impact: a.impact, confidence: a.confidence, href: a.href, site: a.site, siteId: a.siteId }));
	const weekEnd = digests.map((d) => d.week.end).sort().at(-1) ?? pacificToday();
	let week: DigestWeek | undefined;
	try {
		week = buildWeek(sites, now);
	} catch {
		/* the week's extras are a bonus; the digest goes out without them */
	}
	return { createdAt: now, weekEnd, headline: headlineOf(digests, top), sites: digests, top, ...(week ? { week } : {}) };
}

// ── delivery ─────────────────────────────────────────────────────────────────
export type WebhookFormat = 'slack' | 'discord' | 'json';
export const webhook = () => {
	const url = env('DIGEST_WEBHOOK_URL').trim();
	const f = env('DIGEST_WEBHOOK_FORMAT', 'slack').toLowerCase();
	return { url: url || null, format: (['slack', 'discord', 'json'].includes(f) ? f : 'slack') as WebhookFormat };
};

/**
 * POST to the operator's webhook (set in .env, never taken from a form, so this app cannot be pointed at an arbitrary address by
 * someone using the UI). https only, except for localhost; no redirects; 10 s; the reply body is not kept.
 */
export async function postWebhook(text: string, digest: unknown, fetchImpl: typeof fetch = fetch, target?: { url: string; format: WebhookFormat }): Promise<{ ok: boolean; message: string }> {
	// `target` is a site's own alert webhook, already checked against the Slack and Discord hosts by siteWebhook() in alerts.ts.
	const w = target ?? webhook();
	if (!w.url) return { ok: false, message: 'No webhook is configured (DIGEST_WEBHOOK_URL).' };
	let u: URL;
	try {
		u = new URL(w.url);
	} catch {
		return { ok: false, message: 'DIGEST_WEBHOOK_URL is not a valid URL.' };
	}
	if (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname))) return { ok: false, message: 'DIGEST_WEBHOOK_URL must be https.' };
	const body = w.format === 'discord' ? { content: text.slice(0, 1900), allowed_mentions: { parse: [] as string[] } } : w.format === 'json' ? { text, digest } : { text };
	try {
		const res = await fetchImpl(u, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
		void res.body?.cancel().catch(() => {});
		return res.ok ? { ok: true, message: `Delivered (HTTP ${res.status}).` } : { ok: false, message: `The webhook answered HTTP ${res.status}.` };
	} catch (e) {
		return { ok: false, message: e instanceof Error && e.name === 'TimeoutError' ? 'The webhook did not answer within 10 seconds.' : 'Could not reach the webhook.' };
	}
}

export interface StoredDigest { id: number; kind: string; weekKey: string | null; createdAt: number; delivery: string; deliveredAt: number | null; message: string | null; digest: Digest | null; monthly: MonthlyReport | null; urgent: { items: { site: string; title: string; why: string; href: string }[] } | null }
const hydrate = (r: { id: number; kind: string; week_key: string | null; created_at: number; payload: string; delivery: string; delivered_at: number | null; delivery_message: string | null }): StoredDigest => {
	const payload = JSON.parse(r.payload);
	return { id: r.id, kind: r.kind, weekKey: r.week_key, createdAt: r.created_at, delivery: r.delivery, deliveredAt: r.delivered_at, message: r.delivery_message, digest: r.kind === 'weekly' ? payload : null, monthly: r.kind === 'monthly' ? payload : null, urgent: r.kind === 'urgent' ? payload : null };
};
export const listDigests = (kind: 'weekly' | 'monthly' | 'urgent', limit = 30) => (db().prepare('SELECT * FROM digests WHERE kind = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(kind, limit) as never[]).map(hydrate);
export const getDigest = (id: number) => { const r = db().prepare('SELECT * FROM digests WHERE id = ?').get(id); return r ? hydrate(r as never) : null; };

const record = (kind: 'weekly' | 'monthly' | 'urgent', weekKey: string | null, payload: unknown, d: { delivery: string; at: number | null; message: string | null }) =>
	Number(db().prepare('INSERT INTO digests (kind, week_key, created_at, payload, delivery, delivered_at, delivery_message) VALUES (?,?,?,?,?,?,?)').run(kind, weekKey, Date.now(), JSON.stringify(payload), d.delivery, d.at, d.message).lastInsertRowid);

/** The most recent occurrence (today included) of the digest weekday (0 = Sunday ... 6; default 1 = Monday). */
export function dueWeekKey(today: string, weekday = 1): string {
	const dow = new Date(today + 'T00:00:00Z').getUTCDay();
	return addDays(today, -((dow - weekday + 7) % 7));
}
const digestDay = () => { const n = Number(env('DIGEST_DAY', '1')); return Number.isInteger(n) && n >= 0 && n <= 6 ? n : 1; };

/**
 * Make this week's digest if it has not been made yet (a server that was off on Monday catches up as soon as it is on), store
 * it, and send it if a webhook is configured. `force` makes an extra one by hand.
 */
/** Who gets the weekly digest and the monthly report by email: DIGEST_EMAIL_TO, else ALERT_EMAIL_TO; none when email is not set up. */
export const digestEmailTo = (): string[] => (mailConfig() ? parseRecipients(env('DIGEST_EMAIL_TO') || env('ALERT_EMAIL_TO')).list : []);

/** Email a newly made digest or report as plain text (alongside the webhook). A failure is recorded, never thrown. */
async function emailDigest(subject: string, text: string): Promise<{ ok: boolean; message: string } | null> {
	const to = digestEmailTo();
	if (!to.length) return null;
	const r = await sendMail(to, subject, text);
	audit(r.ok ? 'digest.emailed' : 'digest.email_failed', { detail: r.message });
	return r;
}

/** A weekly digest whose email failed is sent again, at most once an hour and EMAIL_RETRIES times, like a failed webhook. */
export const EMAIL_RETRIES = 6;
const EMAIL_RETRY_KEY = 'digest_email_retry';
type EmailRetry = { id: number; tries: number; at: number };
const readEmailRetry = (): EmailRetry | null => {
	try {
		return JSON.parse((db().prepare('SELECT value FROM kv WHERE key = ?').get(EMAIL_RETRY_KEY) as { value: string } | undefined)?.value ?? 'null');
	} catch {
		return null;
	}
};
const writeEmailRetry = (r: EmailRetry | null) =>
	r ? db().prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)').run(EMAIL_RETRY_KEY, JSON.stringify(r)) : db().prepare('DELETE FROM kv WHERE key = ?').run(EMAIL_RETRY_KEY);

async function retryDigestEmail(now = Date.now()): Promise<{ ok: boolean; message: string } | null> {
	const r = readEmailRetry();
	if (!r || now - r.at < 3600_000) return null;
	const row = db().prepare("SELECT payload FROM digests WHERE id = ? AND kind = 'weekly'").get(r.id) as { payload: string } | undefined;
	if (!row || r.tries >= EMAIL_RETRIES) return (writeEmailRetry(null), null);
	const stored = JSON.parse(row.payload) as Digest;
	const sent = await emailDigest(`SEOConsole weekly digest · week ending ${stored.weekEnd}`, renderText(stored, config.origin));
	writeEmailRetry(sent && !sent.ok ? { id: r.id, tries: r.tries + 1, at: now } : null);
	return sent;
}

/** Whether any site in a digest has a single impression in its week: false before the first sync has run. */
export const hasWeekData = (d: Pick<Digest, 'sites'>) => d.sites.some((s) => s.impressions.now > 0 || s.clicks.now > 0);

export async function runWeeklyDigest(o: { force?: boolean; fetchImpl?: typeof fetch; today?: string } = {}): Promise<{ id: number | null; created: boolean; delivery: string; message: string | null }> {
	const weekKey = dueWeekKey(o.today ?? pacificToday(), digestDay());
	const existing = o.force ? undefined : (db().prepare("SELECT id, payload, delivery FROM digests WHERE kind = 'weekly' AND week_key = ?").get(weekKey) as { id: number; payload: string; delivery: string } | undefined);
	if (existing) {
		// A digest whose email failed (mail server down on the day) is emailed again, at most once an hour, a few times.
		const mailed = await retryDigestEmail();
		if (mailed) return { id: existing.id, created: false, delivery: existing.delivery, message: mailed.message };
		// A digest whose delivery failed (webhook down on the day) is sent again, at most once an hour, until it gets through.
		const tried = Number((db().prepare("SELECT value FROM kv WHERE key = 'digest_retry'").get() as { value: string } | undefined)?.value ?? 0);
		if (existing.delivery !== 'failed' || !webhook().url || Date.now() - tried < 3600_000) return { id: null, created: false, delivery: 'none', message: 'This week\'s digest already exists.' };
		db().prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('digest_retry', ?)").run(String(Date.now()));
		const stored = JSON.parse(existing.payload) as Digest;
		const r = await postWebhook(renderText(stored, config.origin), stored, o.fetchImpl);
		db().prepare('UPDATE digests SET delivery = ?, delivered_at = ?, delivery_message = ? WHERE id = ?').run(r.ok ? 'sent' : 'failed', r.ok ? Date.now() : null, r.message, existing.id);
		return { id: existing.id, created: false, delivery: r.ok ? 'sent' : 'failed', message: r.message };
	}
	// After a week found empty, building it again (every site's queue) waits an hour.
	const emptyAt = Number((db().prepare("SELECT value FROM kv WHERE key = 'digest_empty_at'").get() as { value: string } | undefined)?.value ?? 0);
	if (!o.force && Date.now() - emptyAt < 3600_000) return { id: null, created: false, delivery: 'none', message: 'No site had search data for this week an hour ago; trying again later.' };
	const digest = buildDigest();
	if (!digest.sites.length) return { id: null, created: false, delivery: 'none', message: 'There are no sites to report on yet.' };
	// Before the first sync has brought in the week (a new install, or every account just reconnected) the digest would say
	// "0 clicks, nothing to do". It is not stored or sent then; the scheduler asks again on its next round, until the data is there.
	if (!o.force && !hasWeekData(digest)) {
		db().prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('digest_empty_at', ?)").run(String(Date.now()));
		return { id: null, created: false, delivery: 'none', message: 'No site has search data for this week yet; the digest waits for the first sync.' };
	}
	const w = webhook();
	let d = { delivery: 'none', at: null as number | null, message: null as string | null };
	if (w.url) {
		const r = await postWebhook(renderText(digest, config.origin), digest, o.fetchImpl);
		d = { delivery: r.ok ? 'sent' : 'failed', at: r.ok ? Date.now() : null, message: r.message };
	}
	const emailed = await emailDigest(`SEOConsole weekly digest · week ending ${digest.weekEnd}`, renderText(digest, config.origin));
	if (emailed) d.message = [d.message, emailed.message].filter(Boolean).join(' ');
	const id = record('weekly', o.force ? null : weekKey, digest, d);
	if (emailed && !emailed.ok && !o.force) writeEmailRetry({ id, tries: 0, at: Date.now() });
	audit('digest.created', { detail: `${o.force ? 'manual' : weekKey} · ${d.delivery}` });
	return { id, created: true, delivery: d.delivery, message: d.message };
}

const REALERT_MS = 14 * 86_400_000;

/**
 * Blocking problems should not wait for Monday. Each one is announced once; it is announced again only if it is still open two
 * weeks later. With a webhook, an item whose delivery failed is retried on the next run; without one, alerts still appear in the
 * app (Digest page) and are remembered, so they are not repeated.
 */
export async function runUrgentAlerts(o: { fetchImpl?: typeof fetch } = {}): Promise<{ alerted: number; delivery: string }> {
	const d = db();
	const fresh: { site: string; siteId: number; key: string; title: string; why: string; href: string }[] = [];
	for (const s of visibleSites()) {
		try {
			for (const a of queueFor(s).open.filter((x) => x.blocking)) {
				const last = d.prepare('SELECT sent_at FROM alerts_sent WHERE site_id = ? AND key = ?').get(s.id, a.key) as { sent_at: number } | undefined;
				if (!last || Date.now() - last.sent_at > REALERT_MS) fresh.push({ site: displayName(s.site_url), siteId: s.id, key: a.key, title: a.title, why: a.why, href: a.href });
			}
		} catch {
			/* skip a site that cannot be read */
		}
	}
	if (!fresh.length) return { alerted: 0, delivery: 'none' };
	// Only what the message actually shows is marked as announced: the rest waits for the next run instead of vanishing. Discord
	// cuts a message at 1,900 characters, so fewer are shown when they are long.
	const limit = webhook().format === 'discord' ? 1900 : Infinity;
	let n = Math.min(URGENT_SHOWN, fresh.length);
	while (n > 1 && renderUrgent(fresh.slice(0, n), config.origin, fresh.length - n).length > limit) n--;
	const rest = fresh.length - n;
	fresh.length = n;
	let delivery = 'none';
	let message: string | null = null;
	if (webhook().url) {
		const r = await postWebhook(renderUrgent(fresh, config.origin, rest), { urgent: fresh }, o.fetchImpl);
		delivery = r.ok ? 'sent' : 'failed';
		message = r.message;
		if (!r.ok) {
			// One failed row per few hours, not one per attempt, while a webhook is down.
			if (!d.prepare("SELECT 1 FROM digests WHERE kind = 'urgent' AND delivery = 'failed' AND created_at > ?").get(Date.now() - 6 * 3600_000)) record('urgent', null, { items: fresh.map(({ site, title, why, href }) => ({ site, title, why, href })) }, { delivery, at: null, message });
			return { alerted: 0, delivery }; // not remembered: tried again on the next run
		}
	}
	const mark = d.prepare('INSERT OR REPLACE INTO alerts_sent (site_id, key, sent_at) VALUES (?,?,?)');
	d.transaction(() => { for (const f of fresh) mark.run(f.siteId, f.key, Date.now()); })();
	record('urgent', null, { items: fresh.map(({ site, title, why, href }) => ({ site, title, why, href })) }, { delivery, at: delivery === 'sent' ? Date.now() : null, message });
	return { alerted: fresh.length, delivery };
}


// ── the monthly report ───────────────────────────────────────────────────────
const pathOnly = (u: string) => {
	try {
		const x = new URL(u);
		return (x.pathname || '/') + x.search;
	} catch {
		return u;
	}
};
const lastDayOf = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).toISOString().slice(0, 10);
const shiftMonth = (ym: string, n: number) => {
	const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1));
	return d.toISOString().slice(0, 7);
};
const spanOf = (ym: string) => { const start = `${ym}-01`, end = lastDayOf(ym); return { start, end, days: Number(end.slice(8, 10)) }; };

/** The month a report made today should cover: the last complete calendar month. */
export const reportMonth = (today: string) => shiftMonth(today.slice(0, 7), -1);
/** Search Console data lags by about two days, so the report for a month is made from the 4th of the next. */
export const MONTHLY_FROM_DAY = 4;
/** Until this day of the month, an automatic report waits for every site to be synced through the month's end. */
export const MONTHLY_WAIT_UNTIL_DAY = 10;

/** One site's calendar month, against the month before and the same month last year (each only when its history is stored). */
export function buildMonthSite(site: SiteRow, ym: string): MonthSite {
	const m = spanOf(ym), pm = spanOf(shiftMonth(ym, -1)), ya = spanOf(shiftMonth(ym, -12));
	const now = summary(site.id, m.start, m.end);
	const complete = !!site.synced_through && site.synced_through >= m.end;
	const cmpPrev = complete && comparability(site, { prevStart: pm.start, prevEnd: pm.end, days: pm.days }).comparable;
	const cmpYear = complete && comparability(site, { prevStart: ya.start, prevEnd: ya.end, days: ya.days }).comparable;
	const prev = cmpPrev ? summary(site.id, pm.start, pm.end) : null;
	const yearAgo = cmpYear ? summary(site.id, ya.start, ya.end) : null;
	let qm = { winners: [] as { key: string; change: number }[], losers: [] as { key: string; change: number }[] };
	let pmv = qm;
	if (cmpPrev) {
		qm = computeMovers(keyed(topQueries(site.id, m.start, m.end, {}, 50_000)), keyed(topQueries(site.id, pm.start, pm.end, {}, 50_000)), { minChange: 10, limit: 3 });
		pmv = computeMovers(keyed(topPages(site.id, m.start, m.end, {}, 20_000)), keyed(topPages(site.id, pm.start, pm.end, {}, 20_000)), { minChange: 10, limit: 3 });
	}
	const from = Date.parse(m.start + 'T00:00:00Z'), to = Date.parse(m.end + 'T23:59:59Z');
	const decidedTests: MonthSite['decidedTests'] = [];
	for (const t of listTests(site.id)) {
		try {
			const o = evaluateTestCached(site, t);
			const r = mainResult(o);
			if ((r.verdict === 'positive' || r.verdict === 'negative') && o.postDays >= 21) decidedTests.push({ name: t.name, verdict: r.verdict, lift: r.lift });
		} catch {
			/* shown on the Tests tab */
		}
	}
	const q = queueFor(site);
	const paths = (xs: { key: string; change: number }[]) => lite(xs).map((x) => ({ ...x, key: pathOnly(x.key) }));
	return {
		siteId: site.id,
		name: displayName(site.site_url),
		complete,
		days: m.days,
		clicks: now.clicks, impressions: now.impressions, position: now.position,
		prev: prev ? { days: pm.days, clicks: prev.clicks, impressions: prev.impressions, position: prev.position } : null,
		yearAgo: yearAgo ? { days: ya.days, clicks: yearAgo.clicks } : null,
		pageWinners: paths(pmv.winners), pageLosers: paths(pmv.losers),
		queryWinners: lite(qm.winners), queryLosers: lite(qm.losers),
		...dropCounts(site.id, recentEvents(site.id, 2000).filter((e) => e.kind === 'deindexed' && e.at >= from && e.at <= to).map((e) => e.url)),
		decidedTests: decidedTests.slice(0, 3),
		updates: updatesBetween(m.start, m.end).filter((u) => u.kind === 'core' || u.kind === 'spam').map((u) => ({ name: u.name, begin: u.begin, end: u.end })),
		openActions: q.open.length,
		blockingActions: q.open.filter((a) => a.blocking).length
	};
}

export function buildMonthlyReport(ym: string, sites: SiteRow[] = digestSites(), now = Date.now()): MonthlyReport {
	const ms = sites.map((s) => {
		try {
			return buildMonthSite(s, ym);
		} catch {
			return null; // one broken site must not hide the others
		}
	}).filter((x): x is MonthSite => !!x);
	const top = rankActions(ms.flatMap((m) => queueFor(sites.find((x) => x.id === m.siteId)!).open.map((a) => ({ ...a, site: m.name }))))
		.slice(0, 10).map((a) => ({ key: a.key, type: a.type, title: a.title, blocking: a.blocking, impact: a.impact, confidence: a.confidence, href: a.href, site: a.site, siteId: a.siteId }));
	return { createdAt: now, month: ym, label: monthLabel(ym), headline: monthlyHeadline(ms, top, ym), sites: ms, top };
}

const monthlyOn = () => env('DIGEST_MONTHLY', '1') !== '0';

/**
 * Make last month's report once, from the 4th of the month (catching up if the server was off), store it, and send it to the
 * webhook if one is configured. A failed delivery is retried at most hourly. `force` makes one by hand for the last complete month.
 */
export async function runMonthlyReport(o: { force?: boolean; fetchImpl?: typeof fetch; today?: string } = {}): Promise<{ id: number | null; created: boolean; delivery: string; message: string | null }> {
	const today = o.today ?? pacificToday();
	if (!o.force && (!monthlyOn() || Number(today.slice(8, 10)) < MONTHLY_FROM_DAY)) return { id: null, created: false, delivery: 'none', message: 'Not due.' };
	const ym = reportMonth(today);
	const existing = o.force ? undefined : (db().prepare("SELECT id, payload, delivery FROM digests WHERE kind = 'monthly' AND week_key = ?").get(ym) as { id: number; payload: string; delivery: string } | undefined);
	if (existing) {
		const tried = Number((db().prepare("SELECT value FROM kv WHERE key = 'monthly_retry'").get() as { value: string } | undefined)?.value ?? 0);
		if (existing.delivery !== 'failed' || !webhook().url || Date.now() - tried < 3600_000) return { id: null, created: false, delivery: 'none', message: `The ${monthLabel(ym)} report already exists.` };
		db().prepare("INSERT OR REPLACE INTO kv (key, value) VALUES ('monthly_retry', ?)").run(String(Date.now()));
		const stored = JSON.parse(existing.payload) as MonthlyReport;
		const r = await postWebhook(renderMonthly(stored, config.origin), stored, o.fetchImpl);
		db().prepare('UPDATE digests SET delivery = ?, delivered_at = ?, delivery_message = ? WHERE id = ?').run(r.ok ? 'sent' : 'failed', r.ok ? Date.now() : null, r.message, existing.id);
		return { id: existing.id, created: false, delivery: r.ok ? 'sent' : 'failed', message: r.message };
	}
	// Made once per month, so it must not be made from half-downloaded data (a fresh install, or a server that was off): wait until
	// every site's data reaches the month's last day. From the 10th it goes ahead anyway, the late sites shown as not complete.
	if (!o.force && Number(today.slice(8, 10)) < MONTHLY_WAIT_UNTIL_DAY) {
		const end = `${ym}-${String(new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()).padStart(2, '0')}`;
		const late = digestSites().filter((s) => !s.synced_through || s.synced_through < end).length;
		if (late) return { id: null, created: false, delivery: 'none', message: `Waiting for ${late} site${late === 1 ? '' : 's'} to sync through ${end}.` };
	}
	const report = buildMonthlyReport(ym);
	if (!report.sites.length) return { id: null, created: false, delivery: 'none', message: 'There are no sites to report on yet.' };
	let d = { delivery: 'none', at: null as number | null, message: null as string | null };
	if (webhook().url) {
		const r = await postWebhook(renderMonthly(report, config.origin), report, o.fetchImpl);
		d = { delivery: r.ok ? 'sent' : 'failed', at: r.ok ? Date.now() : null, message: r.message };
	}
	const emailed = await emailDigest(`SEOConsole monthly report · ${monthLabel(ym)}`, renderMonthly(report, config.origin));
	if (emailed) d.message = [d.message, emailed.message].filter(Boolean).join(' ');
	const id = record('monthly', o.force ? null : ym, report, d);
	audit('digest.monthly', { detail: `${o.force ? 'manual ' : ''}${ym} · ${d.delivery}` });
	return { id, created: true, delivery: d.delivery, message: d.message };
}
