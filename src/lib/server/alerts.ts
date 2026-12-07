import { fmtCount } from '../format';
import { backInIndex, droppedAsTold } from './inspect';
import { db, audit } from './db';
import { config, env } from './config';
import { displayName, getSite, type SiteRow } from './clients';
import { dailySeries, fillDays, historyCoversPrevious, pageHistory, periodFor, queryHistory, summary, topPages, topQueries, allSites, type DayRow } from './queries';
import { postWebhook, webhook, type WebhookFormat } from './digest';
import { matcherFor } from './groups';
import { listTracked, rankSeries, type RankDay } from './ranktrack';
import { addDays, type Period } from './dates';
import { ALERT_KINDS, ALERT_WINDOWS, MAX_CUSTOM_ALERTS, SCOPE_LABEL, alertKind, clampThreshold, countChangeReal, pctOf, ruleText, type AlertKind, type ScopeKind } from '../alerts';
import { pagePath } from '../rules';
import { detectAnomalies, normalizeUrl } from '../analytics';
import { beyond, updateImpacts } from './updateimpact';
import { safeRegex } from '../trends';
import { chatSafe } from '../digest';
import { mailConfig, parseRecipients, sendMail } from './mail';
import { sitemapReport } from './gscnotices';

/**
 * Alerts from rules. Each site has the built-in rules (one per kind, created on first use, thresholds editable, each can be switched
 * off) plus up to MAX_CUSTOM_ALERTS custom ones. A rule's alert opens when its condition starts to hold and is announced once (to the
 * site's own webhook, else DIGEST_WEBHOOK_URL). While the condition holds the same alert is updated, not repeated; when it stops the
 * alert ends by itself ("cleared"). Resolving or dismissing an alert closes it in the list, and the rule stays quiet until the
 * condition has ended and starts again. Checked hourly against stored data (new data arrives with each sync, every few hours).
 */

export interface AlertRule {
	id: number;
	siteId: number;
	kind: AlertKind;
	builtin: boolean;
	name: string | null;
	threshold: number;
	windowDays: number;
	scopeKind: ScopeKind | null;
	scopeValue: string | null;
	enabled: boolean;
}

type RuleRow = { id: number; site_id: number; kind: AlertKind; builtin: number; name: string | null; threshold: number; window_days: number; scope_kind: ScopeKind | null; scope_value: string | null; enabled: number };
const toRule = (r: RuleRow): AlertRule => ({ id: r.id, siteId: r.site_id, kind: r.kind, builtin: !!r.builtin, name: r.name, threshold: r.threshold, windowDays: r.window_days, scopeKind: r.scope_kind, scopeValue: r.scope_value, enabled: !!r.enabled });

/** The built-in rules exist for every site from the start; this creates any that are missing (a new site, or a kind added later). */
export function ensureBuiltinRules(siteId: number) {
	const ins = db().prepare('INSERT OR IGNORE INTO alert_rules (site_id, kind, builtin, threshold, window_days, enabled, created_at) VALUES (?,?,1,?,?,?,?)');
	for (const k of ALERT_KINDS) ins.run(siteId, k.kind, k.threshold, k.window, k.builtinOn ? 1 : 0, Date.now());
}

export function listRules(siteId: number): AlertRule[] {
	ensureBuiltinRules(siteId);
	const order = new Map(ALERT_KINDS.map((k, i) => [k.kind, i]));
	return (db().prepare('SELECT * FROM alert_rules WHERE site_id = ? ORDER BY builtin DESC, id').all(siteId) as RuleRow[])
		.filter((r) => alertKind(r.kind))
		.map(toRule)
		.sort((a, b) => Number(b.builtin) - Number(a.builtin) || (a.builtin ? order.get(a.kind)! - order.get(b.kind)! : a.id - b.id));
}

/** One line naming what a rule watches, for lists and messages. */
export function scopeText(siteId: number, r: Pick<AlertRule, 'scopeKind' | 'scopeValue'>): string {
	if (!r.scopeKind || !r.scopeValue) return 'Whole site';
	if (r.scopeKind === 'bucket' || r.scopeKind === 'pages') {
		const g = db().prepare('SELECT name FROM rule_groups WHERE id = ? AND site_id = ?').get(Number(r.scopeValue), siteId) as { name: string } | undefined;
		return `${SCOPE_LABEL[r.scopeKind]}: ${g?.name ?? '(removed)'}`;
	}
	return `${SCOPE_LABEL[r.scopeKind]} ${r.scopeValue}`;
}

/** Change a rule's threshold, window or on/off. Built-in rules keep their kind and scope. */
export function updateRule(siteId: number, id: number, o: { threshold?: number; windowDays?: number; enabled?: boolean }): { ok: true } | { error: string } {
	const r = db().prepare('SELECT * FROM alert_rules WHERE id = ? AND site_id = ?').get(id, siteId) as RuleRow | undefined;
	const k = r && alertKind(r.kind);
	if (!r || !k) return { error: 'That rule no longer exists.' };
	const t = o.threshold === undefined ? r.threshold : clampThreshold(k, o.threshold);
	if (t === null) return { error: `That threshold is outside what this rule accepts.` };
	const w = o.windowDays === undefined ? r.window_days : (ALERT_WINDOWS as readonly number[]).includes(o.windowDays) ? o.windowDays : null;
	if (w === null) return { error: `The window is ${ALERT_WINDOWS.join(', ')} days.` };
	const enabled = o.enabled === undefined ? r.enabled : o.enabled ? 1 : 0;
	db().prepare('UPDATE alert_rules SET threshold = ?, window_days = ?, enabled = ? WHERE id = ?').run(t, w, enabled, id);
	// A rule switched off or changed starts afresh: its active alert ends, so the new setting is judged on its own.
	if (!enabled || t !== r.threshold || w !== r.window_days) endActive(id, 'cleared');
	return { ok: true };
}

export function addCustomRule(siteId: number, o: { kind: string; threshold: number; windowDays: number; scopeKind: string | null; scopeValue: string | null; name?: string | null }): { id: number } | { error: string } {
	const k = alertKind(o.kind);
	if (!k) return { error: 'Pick what the alert watches.' };
	const n = (db().prepare('SELECT COUNT(*) n FROM alert_rules WHERE site_id = ? AND builtin = 0').get(siteId) as { n: number }).n;
	if (n >= MAX_CUSTOM_ALERTS) return { error: `Up to ${MAX_CUSTOM_ALERTS} custom alerts per site.` };
	const t = clampThreshold(k, o.threshold);
	if (t === null) return { error: 'That threshold is outside what this rule accepts.' };
	if (!(ALERT_WINDOWS as readonly number[]).includes(o.windowDays)) return { error: `The window is ${ALERT_WINDOWS.join(', ')} days.` };
	let scopeKind: ScopeKind | null = null;
	let scopeValue: string | null = null;
	if (o.scopeKind && o.scopeKind !== 'site') {
		if (!k.scopable) return { error: `“${k.label}” watches the whole site and cannot be limited to part of it.` };
		if (!['page', 'query', 'bucket', 'pages'].includes(o.scopeKind)) return { error: 'Unknown scope.' };
		scopeKind = o.scopeKind as ScopeKind;
		scopeValue = (o.scopeValue ?? '').trim().slice(0, 300);
		if (!scopeValue) return { error: 'Say which part of the site to watch.' };
		if (scopeKind === 'page' && !scopeValue.startsWith('/')) return { error: 'A URL path starts with “/”, for example /blog/.' };
		if (scopeKind === 'query') {
			const s = safeRegex(scopeValue);
			if ('error' in s) return { error: s.error };
		}
		if ((scopeKind === 'bucket' || scopeKind === 'pages') && !db().prepare('SELECT 1 FROM rule_groups WHERE id = ? AND site_id = ? AND kind = ?').get(Number(scopeValue), siteId, scopeKind)) return { error: 'That bucket or group no longer exists.' };
	}
	const id = Number(db().prepare('INSERT INTO alert_rules (site_id, kind, builtin, name, threshold, window_days, scope_kind, scope_value, enabled, created_at) VALUES (?,?,0,?,?,?,?,?,1,?)').run(siteId, k.kind, o.name?.trim().slice(0, 80) || null, t, o.windowDays, scopeKind, scopeValue, Date.now()).lastInsertRowid);
	audit('alert rule added', { siteId, detail: k.kind });
	return { id };
}

export function deleteCustomRule(siteId: number, id: number): boolean {
	endActive(id, 'cleared');
	return db().prepare('DELETE FROM alert_rules WHERE id = ? AND site_id = ? AND builtin = 0').run(id, siteId).changes > 0;
}

function endActive(ruleId: number, status: 'cleared') {
	const now = Date.now();
	db().prepare("UPDATE alert_events SET active = 0, status = CASE WHEN status = 'open' THEN ? ELSE status END, closed_at = COALESCE(closed_at, ?) WHERE rule_id = ? AND active = 1").run(status, now, ruleId);
}

// ── evaluation ───────────────────────────────────────────────────────────────
interface M { clicks: number; impressions: number; position: number }
type Item = { key: string; clicks: number; impressions: number; position: number };
export interface Verdict { fire: boolean; title: string; detail: string; skip?: string }

/** Per-run cache: the same site and window are read once however many rules look at them. */
class Reader {
	private q = new Map<string, Item[]>();
	private p = new Map<string, Item[]>();
	constructor(readonly site: SiteRow) {}
	queries(start: string, end: string): Item[] {
		const k = `${start}|${end}`;
		if (!this.q.has(k)) this.q.set(k, topQueries(this.site.id, start, end, {}, 50_000).map((r) => ({ key: r.query, clicks: r.clicks, impressions: r.impressions, position: r.position })));
		return this.q.get(k)!;
	}
	private b = new Map<string, Map<string, { impressions: number; position: number }>>();
	/** Each search's position on its best page, not the average over every page of yours it showed (a second page lower down drags that). */
	best(start: string, end: string): Map<string, { impressions: number; position: number }> {
		const k = `${start}|${end}`;
		if (!this.b.has(k)) {
			// Per search: the highest-ranked of your pages that Google showed for it more than a handful of times, with that page's impressions.
			const rows = db()
				.prepare(
					`WITH qp AS (SELECT query, page, SUM(impressions) i, SUM(position * impressions) / SUM(impressions) pos FROM sa_rows WHERE site_id = ? AND date BETWEEN ? AND ? GROUP BY query, page HAVING SUM(impressions) > 0),
					 ok AS (SELECT q.*, MAX(i) OVER (PARTITION BY query) top FROM qp q),
					 ranked AS (SELECT query, i, pos, ROW_NUMBER() OVER (PARTITION BY query ORDER BY pos ASC, i DESC) n FROM ok WHERE i >= 5 OR i = top)
					 SELECT query, i impressions, pos position FROM ranked WHERE n = 1`
				)
				.all(this.site.id, start, end) as { query: string; impressions: number; position: number }[];
			this.b.set(k, new Map(rows.map((r) => [r.query, { impressions: r.impressions, position: r.position }])));
		}
		return this.b.get(k)!;
	}
	pages(start: string, end: string): Item[] {
		const k = `${start}|${end}`;
		if (!this.p.has(k)) this.p.set(k, topPages(this.site.id, start, end, {}, 50_000).map((r) => ({ key: r.page, clicks: r.clicks, impressions: r.impressions, position: r.position })));
		return this.p.get(k)!;
	}
}

const sum = (xs: Item[]): M => {
	let c = 0, i = 0, pw = 0;
	for (const x of xs) (c += x.clicks, i += x.impressions, pw += x.position * x.impressions);
	return { clicks: c, impressions: i, position: i ? pw / i : 0 };
};

/** The items (searches or pages) a rule looks at, already narrowed to its scope; `dim` says which. */
function scoped(rd: Reader, r: AlertRule, start: string, end: string, prefer: 'query' | 'page'): { dim: 'query' | 'page'; items: Item[] } | null {
	const s = r.scopeKind;
	if (s === 'page' || s === 'pages') {
		const test = s === 'page' ? (u: string) => pagePath(u).toLowerCase().startsWith(r.scopeValue!.toLowerCase()) : matcherFor(rd.site.id, 'pages', Number(r.scopeValue));
		if (!test) return null;
		return { dim: 'page', items: rd.pages(start, end).filter((x) => test(x.key)) };
	}
	if (s === 'query' || s === 'bucket') {
		let test: ((q: string) => boolean) | null;
		if (s === 'query') {
			const re = safeRegex(r.scopeValue ?? '');
			test = 're' in re ? (q: string) => re.re.test(q) : null;
		} else test = matcherFor(rd.site.id, 'bucket', Number(r.scopeValue));
		if (!test) return null;
		return { dim: 'query', items: rd.queries(start, end).filter((x) => test(x.key)) };
	}
	return { dim: prefer, items: prefer === 'query' ? rd.queries(start, end) : rd.pages(start, end) };
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
const short = (u: string) => (u.length > 70 ? u.slice(0, 67) + '…' : u);
const list = (xs: string[], dim: 'query' | 'page') => xs.map((x) => (dim === 'page' ? short(pagePath(x)) : `“${short(x)}”`)).join(', ');

/** The pages that dropped out of Google's index since `since` (ms), newest first, with the coverage state Google gave. */
function deindexedSince(siteId: number, since: number) {
	return db().prepare("SELECT url, at, detail FROM index_events WHERE site_id = ? AND kind = 'deindexed' AND at >= ? ORDER BY at DESC").all(siteId, since) as { url: string; at: number; detail: string | null }[];
}

/** The tracked searches that fell over a rule's window (null when nothing is tracked), each with its daily positions over both windows. */
const MIN_TRACKED_IMPRESSIONS = 10;
function trackedFalls(siteId: number, r: AlertRule, end: string): { tracked: number; fell: { query: string; before: number; now: number | null; days: RankDay[] }[] } | null {
	const qs = listTracked(siteId).map((t) => t.query);
	if (!qs.length) return null;
	const s = rankSeries(siteId, qs, addDays(end, -(2 * r.windowDays - 1)), end);
	const fell: { query: string; before: number; now: number | null; days: RankDay[] }[] = [];
	for (const [q, days] of s) {
		const avg = (xs: typeof days) => { let i = 0, pw = 0; for (const x of xs) if (x.position != null) (i += x.impressions, pw += x.position * x.impressions); return i ? pw / i : null; };
		const now = avg(days.slice(-r.windowDays));
		const before = avg(days.slice(0, -r.windowDays));
		if (before == null) continue;
		// A search shown a handful of times before says nothing when it moves or is not shown: the same floor as "top-10 searches lost".
		if (days.slice(0, -r.windowDays).reduce((a, x) => a + (x.position != null ? x.impressions : 0), 0) < MIN_TRACKED_IMPRESSIONS) continue;
		if ((now == null && before <= 10.5) || (now != null && (now - before >= r.threshold || (before <= 10.5 && now > 10.5)))) fell.push({ query: q, before, now, days });
	}
	return { tracked: qs.length, fell };
}

/**
 * Days between `start` and `end` whose clicks were unusually low for their weekday and at least `pct`% under it, newest first; null
 * when there is not yet the ten weeks of daily totals the baseline needs.
 */
export function unusualDays(siteId: number, start: string, end: string, pct: number) {
	const series = dailySeries(siteId, addDays(end, -(7 * 10 + 30)), end).map((d) => ({ date: d.date, value: d.clicks }));
	if (series.filter((d) => d.value > 0).length < 70) return null;
	return detectAnomalies(series, { minChange: pct / 100 })
		.filter((a) => a.direction === 'drop' && a.date >= start && a.date <= end)
		.sort((a, b) => b.date.localeCompare(a.date));
}

/** What a counting rule (top10_lost, top3_new, pages_drop) counts: the searches or pages it caught, biggest first. */
function countHits(rd: Reader, r: AlertRule, p: Period): { dim: 'query' | 'page'; hits: Item[]; nowBy: Map<string, Item>; prevBy: Map<string, Item> } | null {
	const prefer = r.kind === 'pages_drop' ? 'page' : 'query';
	const cur = scoped(rd, r, p.start, p.end, prefer);
	const prev = scoped(rd, r, p.prevStart, p.prevEnd, prefer);
	if (!cur || !prev) return null;
	if (cur.dim === 'query' && r.kind !== 'pages_drop') {
		// A second page of yours appearing lower down drags the averaged position out of the top 10 while the main page holds its place:
		// judge each search by its best page, as striking distance does.
		const onBest = (items: Item[], m: Map<string, { impressions: number; position: number }>) => items.map((x) => ({ ...x, ...(m.get(x.key) ?? {}) }));
		cur.items = onBest(cur.items, rd.best(p.start, p.end));
		prev.items = onBest(prev.items, rd.best(p.prevStart, p.prevEnd));
	}
	if (cur.dim === 'page') {
		// http/https, www and trailing-slash variants of one page are one page (as on the Decay tab): a move between them is not a loss.
		const rep = new Map<string, string>();
		for (const x of [...prev.items].sort((a, b) => b.clicks - a.clicks).concat([...cur.items].sort((a, b) => b.clicks - a.clicks))) if (!rep.has(normalizeUrl(x.key))) rep.set(normalizeUrl(x.key), x.key);
		const merge = (items: Item[]) => {
			const by = new Map<string, Item>();
			for (const x of items) {
				const k = rep.get(normalizeUrl(x.key))!;
				const o = by.get(k);
				by.set(k, o ? { key: k, clicks: o.clicks + x.clicks, impressions: o.impressions + x.impressions, position: o.impressions + x.impressions ? (o.position * o.impressions + x.position * x.impressions) / (o.impressions + x.impressions) : 0 } : { ...x, key: k });
			}
			return [...by.values()];
		};
		cur.items = merge(cur.items);
		prev.items = merge(prev.items);
	}
	const nowBy = new Map(cur.items.map((x) => [x.key, x]));
	const prevBy = new Map(prev.items.map((x) => [x.key, x]));
	let hits: Item[] = [];
	if (r.kind === 'top10_lost') hits = prev.items.filter((x) => x.impressions >= 10 && x.position <= 10.5 && !((nowBy.get(x.key)?.impressions ?? 0) > 0 && nowBy.get(x.key)!.position <= 10.5));
	if (r.kind === 'top3_new') hits = cur.items.filter((x) => x.impressions >= 10 && x.position <= 3.5 && !((prevBy.get(x.key)?.impressions ?? 0) > 0 && prevBy.get(x.key)!.position <= 3.5));
	// Half or more of its clicks gone, and more than day-to-day noise (the Decay tab's test): 10 → 5 clicks is not a loss to act on.
	if (r.kind === 'pages_drop') hits = prev.items.filter((x) => x.clicks >= 10 && (nowBy.get(x.key)?.clicks ?? 0) <= x.clicks / 2 && countChangeReal(nowBy.get(x.key)?.clicks ?? 0, x.clicks));
	hits.sort((a, b) => (r.kind === 'pages_drop' ? b.clicks - a.clicks : b.impressions - a.impressions));
	return { dim: cur.dim, hits, nowBy, prevBy };
}

export function evaluateRule(rd: Reader, r: AlertRule, nowMs = Date.now()): Verdict {
	const k = alertKind(r.kind)!;
	const site = rd.site;
	const p = periodFor(site, r.windowDays);
	const span = `${r.windowDays} days to ${p.end}`;
	const title = k.label + (r.scopeKind ? ` · ${scopeText(site.id, r)}` : '');
	const no = (skip?: string): Verdict => ({ fire: false, title, detail: '', skip });
	if (!site.synced_through) return no('no data yet');

	if (r.kind === 'sitemap_errors') {
		const rep = sitemapReport(site.id);
		if (!rep) return no('sitemap report not read yet');
		const bad = rep.sitemaps.filter((s) => s.errors > 0);
		const errors = bad.reduce((n, s) => n + s.errors, 0);
		if (!bad.length || errors < r.threshold) return no();
		const each = bad.slice(0, 3).map((s) => `${short(s.path)} (${fmt(s.errors)} error${s.errors === 1 ? '' : 's'})`).join(', ');
		return { fire: true, title, detail: `Search Console reports errors in ${bad.length} of ${rep.sitemaps.length} sitemap${rep.sitemaps.length === 1 ? '' : 's'}: ${each}${bad.length > 3 ? '…' : ''}. Open the sitemap in Search Console for what each error is.` };
	}

	if (r.kind === 'update_hurt') {
		// Judged the same way as Diagnose's update list: clicks per day after the rollout against before, beyond noise, the site's
		// own trend and last year's pattern. A correlation in time, not proof.
		const since = addDays(p.end, -42);
		const hurt = updateImpacts(site).filter((u) => u.verdict === 'hurt' && u.end && u.end >= since && u.change != null && -u.change * 100 >= r.threshold);
		if (!hurt.length) return no();
		const u = hurt.sort((a, b) => b.end!.localeCompare(a.end!))[0];
		return { fire: true, title, detail: `Clicks per day fell ${Math.round(-u.change! * 100)}% after “${u.name}” (finished ${u.end}), ${beyond(u.trendBefore, u.lastYear)}.${u.overlaps.length ? ` ${u.overlaps.map((n) => `“${n}”`).join(' and ')} ${u.overlaps.length === 1 ? 'was' : 'were'} also rolling out in those weeks.` : ''} A correlation in time, not proof: check Diagnose before changing anything.` };
	}

	if (r.kind === 'deindexed') {
		const all = [...new Set(deindexedSince(site.id, nowMs - r.windowDays * 86_400_000).map((u) => u.url))];
		const back = backInIndex(site.id, all);
		// Pages back in the index since are not a loss any more; pages that now return a 404 or carry noindex went because they asked to.
		const told = droppedAsTold(site.id, all.filter((u) => !back.has(u)));
		const uniq = all.filter((u) => !back.has(u) && !told.has(u));
		const asked = told.size ? ` (${told.size} more now redirect, return a 404 or carry noindex, so Google dropped them as told)` : '';
		return uniq.length >= r.threshold ? { fire: true, title, detail: `${uniq.length} page${uniq.length === 1 ? '' : 's'} dropped out of Google’s index in the last ${r.windowDays} days: ${list(uniq.slice(0, 3), 'page')}${uniq.length > 3 ? '…' : ''}${asked}` } : no();
	}

	if (r.kind === 'tracked_drop') {
		const t = trackedFalls(site.id, r, p.end);
		if (!t) return no('no tracked searches');
		const fell = t.fell.map((f) => `“${short(f.query)}” ${f.before.toFixed(1)} → ${f.now == null ? 'not shown' : f.now.toFixed(1)}`);
		return fell.length ? { fire: true, title, detail: `${fell.length} tracked search${fell.length === 1 ? '' : 'es'} fell over the ${span}: ${fell.slice(0, 4).join('; ')}${fell.length > 4 ? '…' : ''}` } : no();
	}

	if (r.kind === 'unusual_day') {
		// The same weekday-aware check as the Overview's anomaly list, run over enough history for its 8-week baseline; a day counts
		// only when it is also at least the rule's percentage under that weekday's usual clicks.
		const days = unusualDays(site.id, p.start, p.end, r.threshold);
		if (days == null) return no('not enough history for a weekday baseline yet');
		if (!days.length) return no();
		const each = days.slice(0, 3).map((a) => `${a.date}: ${fmtCount(a.value, 'click')} against about ${fmt(a.expected)} usual (${Math.round(a.deltaPct * 100)}%)`).join('; ');
		return { fire: true, title, detail: `${days.length === 1 ? 'One day' : `${days.length} days`} in the last ${r.windowDays} came in far under what that weekday usually brings: ${each}${days.length > 3 ? '…' : ''}. Check for an outage, a tracking or robots change, or a release that day.` };
	}

	if (!historyCoversPrevious(site, p.prevStart)) return no('previous period not downloaded yet');

	if (r.kind === 'top10_lost' || r.kind === 'top3_new' || r.kind === 'pages_drop') {
		const h = countHits(rd, r, p);
		if (!h) return no('its bucket or group was removed');
		const { hits } = h;
		const what = h.dim === 'query' ? 'search' : 'page';
		if (hits.length < r.threshold) return no();
		const verb = r.kind === 'top10_lost' ? 'left the top 10' : r.kind === 'top3_new' ? 'reached the top 3' : 'lost half their clicks or more';
		return { fire: true, title, detail: `${hits.length} ${what}${hits.length === 1 ? '' : r.kind === 'pages_drop' ? 's' : what === 'search' ? 'es' : 's'} ${verb} over the ${span}: ${list(hits.slice(0, 3).map((x) => x.key), h.dim)}${hits.length > 3 ? '…' : ''}` };
	}

	// totals: the whole site from the accurate daily totals, a scope from its searches or pages
	let now: M, prev: M;
	if (!r.scopeKind) {
		now = summary(site.id, p.start, p.end);
		prev = summary(site.id, p.prevStart, p.prevEnd);
	} else {
		const a = scoped(rd, r, p.start, p.end, 'query');
		const b = scoped(rd, r, p.prevStart, p.prevEnd, 'query');
		if (!a || !b) return no('its bucket or group was removed');
		now = sum(a.items);
		prev = sum(b.items);
	}
	switch (r.kind) {
		case 'clicks_drop':
		case 'clicks_rise': {
			const pct = pctOf(now.clicks, prev.clicks, 20);
			if (pct == null || !countChangeReal(now.clicks, prev.clicks)) return no();
			const fire = r.kind === 'clicks_drop' ? pct <= -r.threshold : pct >= r.threshold;
			return fire ? { fire, title, detail: `Clicks over the ${span}: ${fmt(now.clicks)}, ${pct > 0 ? 'up' : 'down'} ${Math.abs(pct).toFixed(0)}% from ${fmt(prev.clicks)} the ${r.windowDays} days before.` } : no();
		}
		case 'impressions_drop': {
			const pct = pctOf(now.impressions, prev.impressions, 500);
			if (pct == null || !countChangeReal(now.impressions, prev.impressions, 50)) return no();
			return pct <= -r.threshold ? { fire: true, title, detail: `Impressions over the ${span}: ${fmt(now.impressions)}, down ${Math.abs(pct).toFixed(0)}% from ${fmt(prev.impressions)}.` } : no();
		}
		case 'position_drop': {
			if (now.impressions < 100 || prev.impressions < 100) return no();
			const worse = now.position - prev.position;
			return worse >= r.threshold ? { fire: true, title, detail: `Average position over the ${span}: ${now.position.toFixed(1)}, from ${prev.position.toFixed(1)} (${worse.toFixed(1)} places worse).` } : no();
		}
		case 'ctr_drop': {
			if (now.impressions < 500 || prev.impressions < 500) return no();
			const a = now.clicks / now.impressions, b = prev.clicks / prev.impressions;
			const pp = (b - a) * 100;
			return pp >= r.threshold && countChangeReal(now.clicks, (prev.clicks / prev.impressions) * now.impressions) ? { fire: true, title, detail: `Click-through rate over the ${span}: ${(a * 100).toFixed(1)}%, from ${(b * 100).toFixed(1)}% (${pp.toFixed(1)} points lower).` } : no();
		}
	}
	return no();
}

/** Open, update or end the alert of one rule from its verdict. Returns the id of a newly opened alert. */
function applyVerdict(siteId: number, r: AlertRule, v: Verdict, now: number): number | null {
	const d = db();
	if (v.skip) return null; // nothing to judge (no data, history still downloading): leave things as they are
	const active = d.prepare('SELECT id FROM alert_events WHERE rule_id = ? AND active = 1').get(r.id) as { id: number } | undefined;
	if (v.fire) {
		if (active) {
			d.prepare('UPDATE alert_events SET title = ?, detail = ?, updated_at = ? WHERE id = ?').run(v.title, v.detail, now, active.id);
			return null;
		}
		return Number(d.prepare('INSERT INTO alert_events (site_id, rule_id, kind, positive, title, detail, opened_at, updated_at) VALUES (?,?,?,?,?,?,?,?)').run(siteId, r.id, r.kind, alertKind(r.kind)!.positive ? 1 : 0, v.title, v.detail, now, now).lastInsertRowid);
	}
	if (active) endActive(r.id, 'cleared');
	return null;
}

/**
 * Judge one kind of built-in rule for one site right now, after a change that settles it (a sitemap removed or resubmitted): without
 * this the alert, and the badge that counts it, would wait for the hourly run.
 */
export function rejudge(siteId: number, kind: string, now = Date.now()) {
	const site = getSite(siteId);
	if (!site) return;
	const rd = new Reader(site);
	for (const r of listRules(siteId).filter((x) => x.enabled && x.kind === kind)) {
		try {
			applyVerdict(siteId, r, evaluateRule(rd, r, now), now);
		} catch {
			/* the hourly run tries again */
		}
	}
}

const visibleSites = () => allSites().filter((s) => !['siteUnverifiedUser', 'none'].includes(s.permission));

// ── Search Console access ────────────────────────────────────────────────────
/** Permissions under which a property cannot be synced: Google no longer lists it for the account, or lists it unverified. */
export const NO_ACCESS = ['none', 'siteUnverifiedUser'];

const ACCESS_DETAIL: Record<string, string> = {
	none: 'Google no longer lists this property for the connected Google account, so it stopped syncing and left the site list, dashboards and MCP tools. Its history is kept. Check the property in Search Console (Settings → Users and permissions), or reconnect the account on the Connect page.',
	siteUnverifiedUser: 'Google still lists this property, but the connected Google account is no longer a verified user of it, so it stopped syncing and left the site list, dashboards and MCP tools. Its history is kept. Verify ownership again in Search Console (for a domain property, the DNS TXT record), or ask an owner to add the account back.'
};

/**
 * Losing Search Console access is not a rule's condition but a state the property sync sees, and it used to be silent: the site just
 * vanished from every list. The sync calls this on each change of access; it opens one alert (announced like any other, to the
 * site's webhook, DIGEST_WEBHOOK_URL or the alert email) and ends it by itself when access comes back.
 */
export function setSearchConsoleAccess(siteId: number, permission: string, now = Date.now()) {
	const d = db();
	const active = d.prepare("SELECT id FROM alert_events WHERE site_id = ? AND kind = 'access_lost' AND active = 1").get(siteId) as { id: number } | undefined;
	if (NO_ACCESS.includes(permission)) {
		const detail = ACCESS_DETAIL[permission];
		if (active) d.prepare('UPDATE alert_events SET detail = ?, updated_at = ? WHERE id = ?').run(detail, now, active.id);
		else d.prepare("INSERT INTO alert_events (site_id, rule_id, kind, positive, title, detail, opened_at, updated_at) VALUES (?, NULL, 'access_lost', 0, 'Search Console access lost', ?, ?, ?)").run(siteId, detail, now, now);
		return;
	}
	if (active) d.prepare("UPDATE alert_events SET active = 0, status = CASE WHEN status = 'open' THEN 'cleared' ELSE status END, closed_at = COALESCE(closed_at, ?), updated_at = ? WHERE id = ?").run(now, now, active.id);
}

/** Sites that lost Search Console access but are not hidden or removed: their alerts still belong in an unscoped alert list. */
export function sitesWithoutAccess(): number[] {
	return (db().prepare(`SELECT id FROM sites WHERE deleted_at IS NULL AND hidden = 0 AND permission IN (${NO_ACCESS.map(() => '?').join(',')})`).all(...NO_ACCESS) as { id: number }[]).map((r) => r.id);
}

/** Days a good-news alert stays open before it closes by itself (ALERT_GOOD_NEWS_DAYS, default 7; 0 keeps them open). */
export const goodNewsDays = () => {
	const n = Number(env('ALERT_GOOD_NEWS_DAYS', '7'));
	return Number.isFinite(n) && n >= 0 ? Math.min(365, Math.floor(n)) : 7;
};

/**
 * Good news needs no action, so it should not sit on the open list until someone closes it: after goodNewsDays() it is marked
 * resolved by "auto". Like a person's resolve, the rule stays quiet until its condition ends and starts again. Problems are never closed here.
 */
export function closeOldGoodNews(now = Date.now()): number {
	const days = goodNewsDays();
	if (!days) return 0;
	const n = db().prepare("UPDATE alert_events SET status = 'resolved', closed_at = ?, closed_by = ? WHERE status = 'open' AND positive = 1 AND opened_at < ?").run(now, `auto (good news, ${days} days)`, now - days * 86_400_000).changes;
	if (n) audit('alerts.auto_closed', { detail: `${n} good-news alert(s) open over ${days} days` });
	return n;
}

/** Check every rule of every site (or of one site), then announce the alerts that just opened. */
export async function runAlertRules(o: { siteIds?: number[]; fetchImpl?: typeof fetch; now?: number } = {}): Promise<{ opened: number; checked: number; delivered: number }> {
	const now = o.now ?? Date.now();
	let opened = 0, checked = 0;
	const sites = o.siteIds ? o.siteIds.map((id) => getSite(id)).filter((s): s is SiteRow => !!s) : visibleSites();
	for (const site of sites) {
		const rd = new Reader(site);
		for (const r of listRules(site.id).filter((x) => x.enabled)) {
			try {
				checked++;
				if (applyVerdict(site.id, r, evaluateRule(rd, r, now), now)) opened++;
			} catch {
				/* one broken rule (a removed group, a bad pattern) must not stop the others */
			}
		}
	}
	if (!o.siteIds) closeOldGoodNews(now);
	const delivered = await deliverPending(o.fetchImpl, now);
	return { opened, checked, delivered };
}

// ── delivery ─────────────────────────────────────────────────────────────────
/** Announce the alerts that opened and were not sent yet (webhook and email), without checking the rules: a forwarded Search Console email. */
export const deliverAlerts = (fetchImpl?: typeof fetch) => deliverPending(fetchImpl, Date.now());

const SLACK_HOSTS = ['hooks.slack.com'];
const DISCORD_HOSTS = ['discord.com', 'discordapp.com', 'ptb.discord.com', 'canary.discord.com'];

/**
 * A site's own alert webhook, checked: only Slack's and Discord's webhook addresses are accepted, so the form cannot point the server
 * at an arbitrary address (an internal service, a cloud metadata URL). Anything else keeps using DIGEST_WEBHOOK_URL from .env.
 */
export function siteWebhook(raw: string | null | undefined): { url: string; format: WebhookFormat } | { error: string } | null {
	const s = (raw ?? '').trim();
	if (!s) return null;
	let u: URL;
	try {
		u = new URL(s);
	} catch {
		return { error: 'That is not a web address.' };
	}
	if (u.protocol !== 'https:' || u.port || u.username || u.password) return { error: 'Use the https address Slack or Discord gave you.' };
	if (SLACK_HOSTS.includes(u.hostname) && u.pathname.startsWith('/services/')) return { url: u.toString(), format: 'slack' };
	if (DISCORD_HOSTS.includes(u.hostname) && u.pathname.startsWith('/api/webhooks/')) return { url: u.toString(), format: 'discord' };
	return { error: 'Only Slack (hooks.slack.com/services/…) and Discord (discord.com/api/webhooks/…) webhooks can be set here. Any other address goes in DIGEST_WEBHOOK_URL.' };
}

export function setSiteWebhook(siteId: number, raw: string): { ok: true } | { error: string } {
	const w = siteWebhook(raw);
	if (w && 'error' in w) return w;
	db().prepare('UPDATE sites SET alert_webhook = ? WHERE id = ?').run(w ? w.url : null, siteId);
	audit(w ? 'alert webhook set' : 'alert webhook removed', { siteId, detail: w ? new URL(w.url).hostname : undefined });
	return { ok: true };
}

/** The address of a stored webhook with its secret part hidden, for the settings form. */
export const maskedWebhook = (url: string | null) => {
	if (!url) return null;
	try {
		const u = new URL(url);
		return `${u.hostname}${u.pathname.split('/').slice(0, 3).join('/')}/…`;
	} catch {
		return null;
	}
};

export function renderAlerts(items: { site: string; title: string; detail: string; positive: boolean; siteId: number }[], base = ''): string {
	const lines = items.map((a) => `${a.positive ? '▲' : '▼'} ${chatSafe(a.site)} · ${chatSafe(a.title)}: ${chatSafe(a.detail)}${base ? ` ${base}/sites/${a.siteId}/alerts` : ''}`);
	return [`SEOConsole alerts (${items.length})`, ...lines].join('\n');
}

/** Send every alert that opened and has not been announced (or whose announcement failed in the last day), grouped by webhook. */
async function deliverPending(fetchImpl: typeof fetch | undefined, now: number): Promise<number> {
	const d = db();
	const rows = d.prepare("SELECT e.id, e.site_id siteId, e.title, e.detail, e.positive, s.site_url, s.label, s.alert_webhook FROM alert_events e JOIN sites s ON s.id = e.site_id WHERE e.status = 'open' AND (e.delivery = 'none' OR (e.delivery = 'failed' AND e.opened_at > ?)) AND e.opened_at > ? ORDER BY e.opened_at").all(now - 86_400_000, now - 3 * 86_400_000) as { id: number; siteId: number; title: string; detail: string | null; positive: number; site_url: string; label: string | null; alert_webhook: string | null }[];
	const groups = new Map<string, { target: { url: string; format: WebhookFormat } | undefined; rows: typeof rows }>();
	const global = webhook();
	for (const r of rows) {
		const own = siteWebhook(r.alert_webhook);
		const target = own && !('error' in own) ? own : global.url ? undefined : null;
		if (target === null) continue; // nowhere to send: it stays in the app's list
		const key = target ? target.url : 'global';
		if (!groups.has(key)) groups.set(key, { target, rows: [] });
		groups.get(key)!.rows.push(r);
	}
	// Claim the rows before the first await: another run (the scheduled one, "Run now", an inbound notice) that starts while this one
	// is posting reads them as taken instead of sending them again. better-sqlite3 is synchronous, so nothing runs in between.
	const claim = d.prepare("UPDATE alert_events SET delivery = 'sending' WHERE id = ? AND delivery IN ('none', 'failed')");
	for (const g of groups.values()) g.rows = g.rows.filter((r) => claim.run(r.id).changes === 1);
	let delivered = await emailPending(now);
	const mark = d.prepare('UPDATE alert_events SET delivery = ?, delivery_message = ? WHERE id = ?');
	for (const g of groups.values()) {
		// Discord cuts a message at 2,000 characters: send in batches of a few
		const size = (g.target?.format ?? global.format) === 'discord' ? 4 : 15;
		for (let i = 0; i < g.rows.length; i += size) {
			const batch = g.rows.slice(i, i + size);
			const text = renderAlerts(batch.map((b) => ({ site: b.label || displayName(b.site_url), title: b.title, detail: b.detail ?? '', positive: !!b.positive, siteId: b.siteId })), config.origin);
			const res = await postWebhook(text, { alerts: batch.map((b) => ({ id: b.id, siteId: b.siteId, title: b.title, detail: b.detail, positive: !!b.positive })) }, fetchImpl, g.target);
			for (const b of batch) mark.run(res.ok ? 'sent' : 'failed', res.message, b.id);
			if (res.ok) delivered += batch.length;
		}
	}
	return delivered;
}

// ── the list ─────────────────────────────────────────────────────────────────
export interface AlertEvent { id: number; siteId: number; ruleId: number | null; site: string; kind: AlertKind; positive: boolean; title: string; detail: string | null; openedAt: number; updatedAt: number; active: boolean; status: 'open' | 'resolved' | 'dismissed' | 'cleared'; closedAt: number | null; closedBy: string | null; delivery: string; deliveryMessage: string | null }

export type AlertShow = 'open' | 'resolved' | 'dismissed' | 'cleared';
export const ALERT_SHOWS: readonly AlertShow[] = ['open', 'resolved', 'dismissed', 'cleared'];

export function listAlerts(o: { siteIds: number[] | null; status?: AlertShow | 'closed' | 'all'; siteId?: number; limit?: number }): AlertEvent[] {
	const where: string[] = [];
	const args: (string | number)[] = [];
	if (o.siteId) (where.push('e.site_id = ?'), args.push(o.siteId));
	if (o.siteIds) where.push(`e.site_id IN (${o.siteIds.map(Number).join(',') || '0'})`);
	if (o.status === 'closed') where.push("e.status != 'open'");
	else if (o.status && o.status !== 'all') (where.push('e.status = ?'), args.push(o.status));
	const rows = db().prepare(`SELECT e.*, s.site_url, s.label FROM alert_events e JOIN sites s ON s.id = e.site_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY (e.status = 'open') DESC, e.positive, e.opened_at DESC LIMIT ?`).all(...args, o.limit ?? 300) as { id: number; site_id: number; rule_id: number | null; site_url: string; label: string | null; kind: AlertKind; positive: number; title: string; detail: string | null; opened_at: number; updated_at: number; active: number; status: AlertEvent['status']; closed_at: number | null; closed_by: string | null; delivery: string; delivery_message: string | null }[];
	return rows.map((r) => ({ id: r.id, siteId: r.site_id, ruleId: r.rule_id, site: r.label || displayName(r.site_url), kind: r.kind, positive: !!r.positive, title: r.title, detail: r.detail, openedAt: r.opened_at, updatedAt: r.updated_at, active: !!r.active, status: r.status, closedAt: r.closed_at, closedBy: r.closed_by, delivery: r.delivery, deliveryMessage: r.delivery_message }));
}

/** The measure a whole-site alert watches, day by day: the window it compared and the same number of days before. */
export interface AlertTrend { label: string; values: (number | null)[]; split: number; lowerIsBetter: boolean }
const TREND_OF: Partial<Record<AlertKind, { label: string; pick: (d: { clicks: number; impressions: number; position: number }) => number | null; lowerIsBetter?: boolean }>> = {
	clicks_drop: { label: 'Clicks', pick: (d) => d.clicks },
	clicks_rise: { label: 'Clicks', pick: (d) => d.clicks },
	unusual_day: { label: 'Clicks', pick: (d) => d.clicks },
	impressions_drop: { label: 'Impressions', pick: (d) => d.impressions },
	ctr_drop: { label: 'Click rate', pick: (d) => (d.impressions ? d.clicks / d.impressions : null) },
	position_drop: { label: 'Average position', pick: (d) => (d.impressions && d.position ? d.position : null), lowerIsBetter: true }
};

/**
 * A small chart for each open whole-site alert that watches clicks, impressions, click rate or position (as onsite.so's alert
 * cards show): the daily values over the rule's window and the window before it, so you can see the step the rule caught.
 * Alerts on part of the site, or that count things (searches, pages), get no chart rather than a whole-site line that would
 * not be what the rule measured. At most `max` alerts, open ones first.
 */
export function alertTrends(alerts: Pick<AlertEvent, 'id' | 'siteId' | 'ruleId' | 'kind' | 'status'>[], max = 40): Record<number, AlertTrend> {
	const out: Record<number, AlertTrend> = {};
	const rule = db().prepare('SELECT window_days, scope_kind FROM alert_rules WHERE id = ?');
	for (const a of alerts.filter((x) => x.status === 'open').slice(0, max)) {
		const t = TREND_OF[a.kind];
		if (!t) continue;
		const r = a.ruleId ? (rule.get(a.ruleId) as { window_days: number; scope_kind: string | null } | undefined) : undefined;
		if (r?.scope_kind) continue;
		const site = getSite(a.siteId);
		if (!site?.synced_through) continue;
		const w = r?.window_days ?? alertKind(a.kind)!.window;
		const end = periodFor(site, w).end;
		const days = dailySeries(site.id, addDays(end, -(2 * w - 1)), end);
		out[a.id] = { label: t.label, values: days.map((d) => t.pick(d)), split: days.length - w, lowerIsBetter: !!t.lowerIsBetter };
	}
	return out;
}

// ── evidence for the alert cards ─────────────────────────────────────────────
/** Where each kind of alert is dealt with: the group shown on its card, and the site tab its main button opens. */
export const ALERT_FIX: Record<AlertKind, { group: string; tab: string; action: string }> = {
	clicks_drop: { group: 'Clicks', tab: '/diagnose', action: 'Open Diagnose' },
	clicks_rise: { group: 'Clicks', tab: '/trends', action: 'Open Trends' },
	unusual_day: { group: 'Clicks', tab: '/diagnose', action: 'Open Diagnose' },
	impressions_drop: { group: 'Impressions', tab: '/diagnose', action: 'Open Diagnose' },
	position_drop: { group: 'Position', tab: '/diagnose', action: 'Open Diagnose' },
	ctr_drop: { group: 'Click rate', tab: '/diagnose', action: 'Open Diagnose' },
	top10_lost: { group: 'Rankings', tab: '/trends', action: 'Open Trends' },
	top3_new: { group: 'Rankings', tab: '/trends', action: 'Open Trends' },
	pages_drop: { group: 'Content decay', tab: '/decay', action: 'Open Content decay' },
	deindexed: { group: 'Indexing', tab: '/inspect', action: 'Inspect' },
	tracked_drop: { group: 'Rank tracking', tab: '/rank', action: 'Open Rank tracking' },
	sitemap_errors: { group: 'Sitemaps', tab: '/sitemaps', action: 'Open Sitemaps' },
	update_hurt: { group: 'Google updates', tab: '/diagnose', action: 'Open Diagnose' },
	gsc_message: { group: 'Search Console message', tab: '', action: 'Open in Search Console' },
	access_lost: { group: 'Search Console access', tab: '', action: 'Open Connect' }
};
export const alertFix = (kind: AlertKind, siteId: number, alertId?: number) => {
	// the site's own pages are gone while access is lost: send people to where accounts are reconnected
	if (kind === 'access_lost') return { group: ALERT_FIX.access_lost.group, href: '/connect', label: ALERT_FIX.access_lost.action };
	// a forwarded email: its own link into Search Console when it had one, else the property's overview there
	if (kind === 'gsc_message') {
		const site = getSite(siteId);
		const href = (alertId ? messageLink(alertId) : null) ?? (site ? `https://search.google.com/search-console?resource_id=${encodeURIComponent(site.site_url)}` : 'https://search.google.com/search-console');
		return { group: ALERT_FIX.gsc_message.group, href, label: ALERT_FIX.gsc_message.action };
	}
	const f = ALERT_FIX[kind] ?? { group: 'Alert', tab: '/alerts', action: 'Open Alerts' };
	return { group: f.group, href: `/sites/${siteId}${f.tab}`, label: f.action };
};

export interface AlertFact { label: string; value: string }
/** One page's (or search's) daily clicks over the window before and the window the rule compared (from index `split`). */
export interface EvidenceSeries { key: string; before: number; now: number; pct: number | null; values: number[]; split: number }
export type AlertEvidence =
	| { type: 'pages'; dim: 'query' | 'page'; total: number; items: EvidenceSeries[]; facts: AlertFact[] }
	| { type: 'index'; from: number; to: number; total: number; urls: { url: string; at: number; state: string; back: boolean }[]; facts: AlertFact[] }
	| { type: 'searches'; dim: 'query' | 'page'; total: number; items: { key: string; before: number | null; now: number | null }[]; facts: AlertFact[] }
	| { type: 'tracked'; total: number; tracked: number; items: { key: string; before: number; now: number | null; values: (number | null)[]; split: number }[]; facts: AlertFact[] }
	| { type: 'trend'; scope: string; trend: AlertTrend; facts: AlertFact[] };

/** The rule an alert came from; a builtin's defaults (whole site) when the rule has gone. */
function ruleOf(a: Pick<AlertEvent, 'siteId' | 'ruleId' | 'kind'>): AlertRule {
	const row = a.ruleId ? (db().prepare('SELECT * FROM alert_rules WHERE id = ?').get(a.ruleId) as RuleRow | undefined) : undefined;
	if (row) return toRule(row);
	const k = alertKind(a.kind)!;
	return { id: 0, siteId: a.siteId, kind: a.kind, builtin: true, name: null, threshold: k.threshold, windowDays: k.window, scopeKind: null, scopeValue: null, enabled: true };
}

/** The link into Search Console of the forwarded email behind an alert, when it had one (only search.google.com links are kept). */
function messageLink(alertId: number): string | null {
	const r = db().prepare('SELECT link FROM gsc_messages WHERE alert_id = ? ORDER BY id DESC LIMIT 1').get(alertId) as { link: string | null } | undefined;
	return r?.link ?? null;
}

/** The facts of an alert whose rule judges a state rather than two windows (no evidence panel): what it saw now. */
function stateFacts(a: Pick<AlertEvent, 'siteId' | 'kind'>): AlertFact[] | null {
	if (a.kind !== 'sitemap_errors') return null;
	const rep = sitemapReport(a.siteId);
	if (!rep) return [];
	const bad = rep.sitemaps.filter((s) => s.errors > 0);
	const facts: AlertFact[] = [
		{ label: 'Sitemaps with errors', value: `${fmt(bad.length)} of ${fmt(rep.sitemaps.length)}` },
		{ label: 'Errors', value: fmt(bad.reduce((n, s) => n + s.errors, 0)) }
	];
	const warnings = rep.sitemaps.reduce((n, s) => n + s.warnings, 0);
	if (warnings) facts.push({ label: 'Warnings', value: fmt(warnings) });
	return facts;
}

const windowText = (r: AlertRule) => (r.kind === 'deindexed' ? `last ${r.windowDays} days` : `last ${r.windowDays} days vs ${r.windowDays} before`);
const plural = (n: number, one: string, many = one + 's') => `${fmt(n)} ${n === 1 ? one : many}`;
/** More query keys than this and a scoped alert's daily line is left out rather than read key by key. */
const MAX_SCOPE_KEYS = 3000;

/** A scoped rule's measure day by day, summed over exactly the searches or pages it judged (both windows). */
function scopedDaily(rd: Reader, r: AlertRule, p: Period): DayRow[] | null {
	const a = scoped(rd, r, p.start, p.end, 'query');
	const b = scoped(rd, r, p.prevStart, p.prevEnd, 'query');
	if (!a || !b) return null;
	const keys = [...new Set([...a.items, ...b.items].map((x) => x.key))];
	if (keys.length > MAX_SCOPE_KEYS) return null;
	const col = a.dim === 'page' ? 'page' : 'query';
	const by = new Map<string, { c: number; i: number; pw: number }>();
	for (let i = 0; i < keys.length; i += 400) {
		const chunk = keys.slice(i, i + 400);
		const rows = db()
			.prepare(`SELECT date, SUM(clicks) c, SUM(impressions) i, SUM(position * impressions) pw FROM sa_rows WHERE site_id = ? AND ${col} IN (${chunk.map(() => '?').join(',')}) AND date BETWEEN ? AND ? GROUP BY date`)
			.all(rd.site.id, ...chunk, p.prevStart, p.end) as { date: string; c: number; i: number; pw: number }[];
		for (const x of rows) {
			const m = by.get(x.date) ?? { c: 0, i: 0, pw: 0 };
			(m.c += x.c), (m.i += x.i), (m.pw += x.pw);
			by.set(x.date, m);
		}
	}
	return fillDays([...by].map(([date, m]) => ({ date, clicks: m.c, impressions: m.i, position: m.i ? m.pw / m.i : 0 }) as DayRow), p.prevStart, p.end);
}

/** Totals of a run of days, the position weighted by impressions. */
const total = (days: DayRow[]): M => {
	let c = 0, i = 0, pw = 0;
	for (const d of days) (c += d.clicks, i += d.impressions, pw += (d.position || 0) * d.impressions);
	return { clicks: c, impressions: i, position: i ? pw / i : 0 };
};

function evidenceOf(rd: Reader, a: Pick<AlertEvent, 'siteId' | 'ruleId' | 'kind'>, r: AlertRule, nowMs: number): AlertEvidence | null {
	const site = rd.site;
	const p = periodFor(site, r.windowDays);
	const win: AlertFact = { label: 'Window', value: windowText(r) };

	if (a.kind === 'deindexed') {
		const since = nowMs - r.windowDays * 86_400_000;
		const rows = deindexedSince(site.id, since);
		if (!rows.length) return null;
		const latest = new Map<string, { at: number; detail: string | null }>();
		for (const x of rows) if (!latest.has(x.url)) latest.set(x.url, x); // newest first
		const first = Math.min(...rows.map((x) => x.at));
		const urls = [...latest].slice(0, 8);
		const backAt = db().prepare("SELECT MAX(at) m FROM index_events WHERE site_id = ? AND url = ? AND kind = 'indexed'");
		const out = urls.map(([url, x]) => {
			const back = ((backAt.get(site.id, url) as { m: number | null }).m ?? 0) > x.at;
			return { url, at: x.at, state: back ? 'Back in the index' : x.detail || 'Not indexed', back };
		});
		const days = (nowMs - first) / 86_400_000;
		return {
			type: 'index', from: since, to: nowMs, total: latest.size, urls: out,
			facts: [{ label: 'Out of Google for', value: days < 1 ? 'under a day' : plural(Math.floor(days), 'day') }, { label: 'Pages', value: fmt(latest.size) }, win]
		};
	}

	if (a.kind === 'tracked_drop') {
		const t = trackedFalls(site.id, r, p.end);
		if (!t?.fell.length) return null;
		const items = [...t.fell]
			.sort((x, y) => (y.now ?? 101) - y.before - ((x.now ?? 101) - x.before))
			.slice(0, 6)
			.map((f) => ({ key: f.query, before: f.before, now: f.now, values: f.days.map((d) => d.position), split: f.days.length - r.windowDays }));
		return { type: 'tracked', total: t.fell.length, tracked: t.tracked, items, facts: [{ label: 'Fell', value: `${fmt(t.fell.length)} of ${plural(t.tracked, 'tracked search', 'tracked searches')}` }, win] };
	}

	if (!historyCoversPrevious(site, p.prevStart)) return null;

	if (a.kind === 'pages_drop' || a.kind === 'top10_lost' || a.kind === 'top3_new') {
		const h = countHits(rd, r, p);
		if (!h?.hits.length) return null;
		const noun = h.dim === 'page' ? 'Pages' : 'Searches';
		if (a.kind === 'pages_drop') {
			const items = h.hits.slice(0, 4).map((x) => {
				const now = h.nowBy.get(x.key)?.clicks ?? 0;
				const hist = h.dim === 'page' ? pageHistory(site.id, x.key, p.prevStart, p.end) : queryHistory(site.id, x.key, p.prevStart, p.end);
				const days = fillDays(hist, p.prevStart, p.end);
				return { key: x.key, before: x.clicks, now, pct: x.clicks ? ((now - x.clicks) / x.clicks) * 100 : null, values: days.map((d) => d.clicks), split: days.length - r.windowDays };
			});
			const lost = h.hits.reduce((s, x) => s + x.clicks - (h.nowBy.get(x.key)?.clicks ?? 0), 0);
			return { type: 'pages', dim: h.dim, total: h.hits.length, items, facts: [{ label: noun, value: fmt(h.hits.length) }, { label: 'Clicks lost', value: fmt(lost) }, win] };
		}
		const pos = (m: Map<string, Item>, k: string) => {
			const x = m.get(k);
			return x && x.impressions > 0 ? x.position : null;
		};
		const items = h.hits.slice(0, 6).map((x) => ({ key: x.key, before: pos(h.prevBy, x.key), now: pos(h.nowBy, x.key) }));
		return { type: 'searches', dim: h.dim, total: h.hits.length, items, facts: [{ label: noun, value: fmt(h.hits.length) }, win] };
	}

	const t = TREND_OF[a.kind];
	if (!t) return null;
	const days = r.scopeKind ? scopedDaily(rd, r, p) : dailySeries(site.id, p.prevStart, p.end);
	if (!days?.length) return null;
	const split = days.length - r.windowDays;
	const now = total(days.slice(split));
	const prev = total(days.slice(0, split));
	const facts: AlertFact[] = [];
	if (a.kind === 'ctr_drop') {
		const x = now.impressions ? (now.clicks / now.impressions) * 100 : 0, y = prev.impressions ? (prev.clicks / prev.impressions) * 100 : 0;
		facts.push({ label: 'Click rate', value: `${y.toFixed(1)}% → ${x.toFixed(1)}%` }, { label: 'Change', value: `${x - y > 0 ? '+' : '−'}${Math.abs(x - y).toFixed(1)} points` });
	} else if (a.kind === 'position_drop') {
		facts.push({ label: 'Average position', value: `${prev.position.toFixed(1)} → ${now.position.toFixed(1)}` }, { label: 'Change', value: now.position >= prev.position ? `${(now.position - prev.position).toFixed(1)} places worse` : `${(prev.position - now.position).toFixed(1)} places better` });
	} else {
		const m = a.kind === 'impressions_drop' ? 'impressions' : 'clicks';
		const pct = prev[m] ? ((now[m] - prev[m]) / prev[m]) * 100 : null;
		facts.push({ label: t.label, value: `${fmt(prev[m])} → ${fmt(now[m])}` }, ...(pct == null ? [] : [{ label: 'Change', value: `${pct > 0 ? '+' : '−'}${Math.abs(pct).toFixed(0)}%` }]));
	}
	return { type: 'trend', scope: scopeText(site.id, r), trend: { label: t.label, values: days.map((d) => t.pick(d)), split, lowerIsBetter: !!t.lowerIsBetter }, facts: [...facts, win] };
}

/**
 * What each OPEN alert's rule saw, for the evidence panel of its card (as onsite.so shows it): the pages that lost clicks with their
 * daily clicks, the URLs that left the index and when, the searches that moved with their position before and now, or the measure's
 * daily line (whole site, or summed over exactly the searches or pages a scoped rule judged). It re-reads the rule's window and scope
 * with the same code the rule uses. Closed alerts get none; at most `max` alerts, a few items each, so the page stays fast.
 */
export function alertEvidence(alerts: Pick<AlertEvent, 'id' | 'siteId' | 'ruleId' | 'kind' | 'status'>[], max = 40, nowMs = Date.now()): Record<number, AlertEvidence> {
	const out: Record<number, AlertEvidence> = {};
	const readers = new Map<number, Reader | null>();
	for (const a of alerts.filter((x) => x.status === 'open').slice(0, max)) {
		if (!alertKind(a.kind)) continue;
		if (!readers.has(a.siteId)) {
			const site = getSite(a.siteId);
			readers.set(a.siteId, site?.synced_through ? new Reader(site) : null);
		}
		const rd = readers.get(a.siteId);
		if (!rd) continue;
		try {
			const e = evidenceOf(rd, a, ruleOf(a), nowMs);
			if (e) out[a.id] = e;
		} catch {
			/* a removed group or a bad pattern: the card simply has no evidence */
		}
	}
	return out;
}

/** Everything an alert card shows besides the alert itself: its group, where to fix it, the rule behind it, key facts and evidence. */
export interface AlertCard { group: string; fix: { href: string; label: string }; rule: { name: string; href: string } | null; facts: AlertFact[]; evidence: AlertEvidence | null }

export function alertCards(alerts: Pick<AlertEvent, 'id' | 'siteId' | 'ruleId' | 'kind' | 'status'>[], max = 40): Record<number, AlertCard> {
	const ev = alertEvidence(alerts, max);
	const out: Record<number, AlertCard> = {};
	const rules = new Map<number, AlertRule>();
	for (const a of alerts) {
		const k = alertKind(a.kind);
		if (!k) {
			// raised by a sync or a forwarded email, not by a rule: no rule, no window, just where to deal with it
			if (!(a.kind in ALERT_FIX)) continue;
			const f = alertFix(a.kind, a.siteId, a.id);
			out[a.id] = { group: f.group, fix: { href: f.href, label: f.label }, rule: null, facts: [], evidence: null };
			continue;
		}
		const key = a.ruleId ?? -a.id;
		if (!rules.has(key)) rules.set(key, ruleOf(a));
		const r = rules.get(key)!;
		const scope = r.scopeKind ? ` · ${scopeText(a.siteId, r)}` : '';
		const e = ev[a.id] ?? null;
		out[a.id] = {
			...(({ group, href, label }) => ({ group, fix: { href, label } }))(alertFix(a.kind, a.siteId)),
			rule: r.id ? { name: (r.name || ruleText(k, r.threshold)) + scope, href: `/sites/${a.siteId}/alerts#rule-${r.id}` } : null,
			facts: e?.facts ?? stateFacts(a) ?? [{ label: 'Window', value: windowText(r) }],
			evidence: e
		};
	}
	return out;
}

/** How many alerts are open, resolved, dismissed and ended by themselves, for the tabs above the list. */
export function alertCounts(o: { siteIds: number[] | null; siteId?: number }): Record<AlertShow, number> {
	const where: string[] = [];
	const args: number[] = [];
	if (o.siteId) (where.push('site_id = ?'), args.push(o.siteId));
	if (o.siteIds) where.push(`site_id IN (${o.siteIds.map(Number).join(',') || '0'})`);
	const out: Record<AlertShow, number> = { open: 0, resolved: 0, dismissed: 0, cleared: 0 };
	for (const r of db().prepare(`SELECT status, COUNT(*) n FROM alert_events ${where.length ? 'WHERE ' + where.join(' AND ') : ''} GROUP BY status`).all(...args) as { status: AlertShow; n: number }[]) if (r.status in out) out[r.status] = r.n;
	return out;
}

export const openAlertCount = (siteIds: number[] | null): { open: number; problems: number } => {
	const scope = siteIds ? ` AND site_id IN (${siteIds.map(Number).join(',') || '0'})` : '';
	const r = db().prepare(`SELECT COUNT(*) open, SUM(positive = 0) problems FROM alert_events WHERE status = 'open'${scope}`).get() as { open: number; problems: number | null };
	return { open: r.open, problems: r.problems ?? 0 };
};

/** Resolve (dealt with) or dismiss (not relevant) open alerts. The rule stays quiet until its condition has ended and starts again. */
export function closeAlerts(ids: number[], status: 'resolved' | 'dismissed', by: string, siteIds: number[] | null): number {
	const d = db();
	const upd = d.prepare("UPDATE alert_events SET status = ?, closed_at = ?, closed_by = ? WHERE id = ? AND status = 'open'");
	let n = 0;
	d.transaction(() => {
		for (const id of ids) {
			const row = d.prepare('SELECT site_id FROM alert_events WHERE id = ?').get(id) as { site_id: number } | undefined;
			if (!row || (siteIds && !siteIds.includes(row.site_id))) continue;
			n += upd.run(status, Date.now(), by, id).changes;
		}
	})();
	return n;
}

/** Put a closed alert back on the open list (a resolve or dismiss by mistake). */
export function reopenAlert(id: number, siteIds: number[] | null): boolean {
	const row = db().prepare('SELECT site_id, active FROM alert_events WHERE id = ?').get(id) as { site_id: number; active: number } | undefined;
	if (!row || !row.active || (siteIds && !siteIds.includes(row.site_id))) return false;
	return db().prepare("UPDATE alert_events SET status = 'open', closed_at = NULL, closed_by = NULL WHERE id = ? AND status IN ('resolved','dismissed')").run(id).changes > 0;
}

export { ruleText };

// ── email ────────────────────────────────────────────────────────────────────
/** A site's own alert recipients, else ALERT_EMAIL_TO; empty when email is not set up. */
export function recipientsFor(site: Pick<SiteRow, 'alert_emails'>): string[] {
	const cfg = mailConfig();
	if (!cfg) return [];
	const own = parseRecipients(site.alert_emails).list;
	return own.length ? own : cfg.defaultTo;
}

export function setSiteEmails(siteId: number, raw: string): { ok: true; list: string[] } | { error: string } {
	const r = parseRecipients(raw);
	if (r.bad.length) return { error: `Not an email address: ${r.bad.slice(0, 3).join(', ')}` };
	db().prepare('UPDATE sites SET alert_emails = ? WHERE id = ?').run(r.list.length ? r.list.join(', ') : null, siteId);
	audit(r.list.length ? 'alert emails set' : 'alert emails removed', { siteId, detail: r.list.length ? `${r.list.length} recipient(s)` : undefined });
	return { ok: true, list: r.list };
}

/** Email the alerts that opened and were not emailed yet (failed ones are retried for a day), one message per site. */
async function emailPending(now: number): Promise<number> {
	if (!mailConfig()) return 0;
	const d = db();
	const rows = d.prepare("SELECT e.id, e.site_id siteId, e.title, e.detail, e.positive, s.site_url, s.label, s.alert_emails FROM alert_events e JOIN sites s ON s.id = e.site_id WHERE e.status = 'open' AND e.emailed IN (0, 2) AND e.opened_at > ? ORDER BY e.opened_at").all(now - 86_400_000) as { id: number; siteId: number; title: string; detail: string | null; positive: number; site_url: string; label: string | null; alert_emails: string | null }[];
	const bySite = new Map<number, typeof rows>();
	// Claimed (3 = being sent) before the first await, so a run that starts meanwhile does not email the same alerts again.
	const claim = d.prepare('UPDATE alert_events SET emailed = 3 WHERE id = ? AND emailed IN (0, 2)');
	for (const r of rows) if (recipientsFor(r).length && claim.run(r.id).changes === 1) bySite.set(r.siteId, [...(bySite.get(r.siteId) ?? []), r]);
	const mark = d.prepare('UPDATE alert_events SET emailed = ? WHERE id = ?');
	let sent = 0;
	for (const [, list] of bySite) {
		const to = recipientsFor(list[0]);
		if (!to.length) continue;
		const name = list[0].label || displayName(list[0].site_url);
		const problems = list.filter((x) => !x.positive).length;
		const subject = `${name}: ${problems ? `${problems} alert${problems === 1 ? '' : 's'}` : 'good news'} · ${list[0].title}${list.length > 1 ? ` and ${list.length - 1} more` : ''}`;
		const text = [...list.map((x) => `${x.positive ? '▲' : '▼'} ${x.title}\n  ${x.detail ?? ''}`), '', config.origin ? `Open: ${config.origin}/sites/${list[0].siteId}/alerts` : '', '', 'Sent by SEOConsole. Change who gets these on the site\'s Alerts tab.'].join('\n');
		const r = await sendMail(to, subject, text);
		for (const x of list) mark.run(r.ok ? 1 : 2, x.id);
		if (r.ok) sent += list.length;
	}
	return sent;
}
