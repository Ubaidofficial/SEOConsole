import { fmtCount } from './format';
/**
 * The digest: what changed this week and what to do first, as data and as text. Pure functions, unit-tested.
 * The first screen of it is the point: a director should be able to read the headline and the top actions and stop.
 */
import type { ActionItem } from './actions';

export interface MoverLite { key: string; change: number }
export interface SiteDigest {
	siteId: number;
	name: string;
	week: { start: string; end: string };
	/** false while the previous week is still downloading or empty: no changes are claimed then */
	comparable: boolean;
	clicks: { now: number; prev: number; change: number | null; significant: boolean };
	impressions: { now: number; prev: number; change: number | null };
	position: { now: number; prev: number };
	queryWinners: MoverLite[];
	queryLosers: MoverLite[];
	pageWinners: MoverLite[];
	pageLosers: MoverLite[];
	events: { kind: string; url: string; detail: string | null }[];
	/** pages dropped from Google's index this week and still out for no reason the page gave, counted before `events` is cut to 10 (absent in digests stored earlier) */
	droppedPages?: number;
	/** pages that left as the page asked (now a 404, noindex or redirect); absent in digests stored earlier */
	droppedAsTold?: number;
	updates: { name: string; kind: string; begin: string; end: string | null; startedThisWeek: boolean; endedThisWeek: boolean }[];
	decidedTests: { name: string; verdict: 'positive' | 'negative'; lift: number | null }[];
	openActions: number;
	blockingActions: number;
	topActions: (Pick<ActionItem, 'key' | 'type' | 'title' | 'blocking' | 'impact' | 'confidence' | 'href'>)[];
}

export interface Digest {
	createdAt: number;
	weekEnd: string;
	headline: string[];
	sites: SiteDigest[];
	/** the most important open actions across all the sites, blocking first */
	top: (Pick<ActionItem, 'key' | 'type' | 'title' | 'blocking' | 'impact' | 'confidence' | 'href'> & { site: string; siteId: number })[];
	/** what else happened in the 7 days: alerts opened, fixes measured, the agent's notes (absent in digests stored earlier) */
	week?: DigestWeek;
}

export interface DigestWeek {
	/** problems opened (good news left out), newest first, at most ALERTS_SHOWN; `count` is all of them */
	alerts: { count: number; items: { site: string; title: string }[] };
	/** "did it work": done findings whose 28 days after were measured this week */
	outcomes: { improved: number; worse: number; noClearChange: number; tooLittleData: number; items: { site: string; title: string; verdict: string; auto: boolean }[] };
	/** the newest brief the in-app agent wrote for each site this week, cut short */
	briefs: { site: string; siteId: number; excerpt: string }[];
}
export const ALERTS_SHOWN = 5;

/** The first lines of an agent brief, without its headings or markdown emphasis, cut at `max` characters on a word. */
export function briefExcerpt(md: string, max = 280): string {
	const lines = md.split('\n').map((l) => l.trim()).filter(Boolean);
	// headings ("## Today") would run into the sentence after them; keep them only when there is nothing else
	const body = lines.some((l) => !l.startsWith('#')) ? lines.filter((l) => !l.startsWith('#')) : lines;
	const text = body
		.map((l) => l.replace(/^#+\s*/, '').replace(/^[-*]\s+/, '• ').replace(/\*\*|__|`/g, '').trim())
		.filter(Boolean)
		.join(' ');
	if (text.length <= max) return text;
	const cut = text.slice(0, max);
	return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 40)).trimEnd()}…`;
}

/**
 * Text that came from a website or from searchers (page paths, queries, test names) goes into a chat message. Slack treats
 * <!channel>, <@user> and <http://x|label> in text as markup and mentions; escape those characters as Slack documents, and
 * break up @everyone / @here / @channel so no text can ping a room.
 */
export const chatSafe = (s: string) =>
	String(s)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/@(everyone|here|channel)/gi, '@\u200b$1');

const pct = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(0)}%`;
const n0 = (x: number) => Math.round(x).toLocaleString('en-US');

/**
 * The digest line about pages leaving the index. Pages that left because they now return a 404, carry noindex or redirect did what
 * they asked, so they are named apart rather than added to the loss.
 */
export function droppedLine(gone: number, told: number, when: string): string {
	const asked = (more: string) => `${told}${more} page${told === 1 ? '' : 's'} left as ${told === 1 ? 'it' : 'they'} asked (a 404, noindex or redirect)`;
	if (!gone) return `No page was lost from Google's index ${when}; ${asked('')}.`;
	return `${gone} page${gone === 1 ? ' was' : 's were'} dropped from Google's index ${when}${told ? `; ${asked(' more')}` : ''}.`;
}

/** Poisson-style test on the difference of two counts, as used elsewhere: small wobbles are not "news". */
export function clicksSignificant(now: number, prev: number): boolean {
	if (now + prev === 0) return false;
	return Math.abs(now - prev) / Math.sqrt(now + prev) >= 2 && Math.abs(now - prev) >= Math.max(10, 0.1 * prev);
}

/** The few sentences that open the digest. Facts only; nothing is claimed about a site whose comparison is not trustworthy. */
export function headlineOf(sites: SiteDigest[], top: Digest['top']): string[] {
	const out: string[] = [];
	const blocking = top.filter((t) => t.blocking);
	const open = sites.reduce((a, s) => a + s.openActions, 0);
	const blockingN = sites.reduce((a, s) => a + s.blockingActions, 0);
	if (blockingN) out.push(`${blockingN} blocking issue${blockingN === 1 ? '' : 's'} need attention first${blocking.length ? `: ${blocking.slice(0, 3).map((b) => `${b.site}: ${b.title}`).join('; ')}` : ''}.`);
	else out.push(open ? `Nothing is blocking. ${open} open action${open === 1 ? '' : 's'} across ${sites.length} site${sites.length === 1 ? '' : 's'}.` : `Nothing needs doing across ${sites.length} site${sites.length === 1 ? '' : 's'}.`);
	const cmp = sites.filter((s) => s.comparable);
	if (cmp.length) {
		const now = cmp.reduce((a, s) => a + s.clicks.now, 0), prev = cmp.reduce((a, s) => a + s.clicks.prev, 0);
		if (prev > 0) out.push(`Clicks across ${cmp.length} site${cmp.length === 1 ? '' : 's'}: ${n0(now)} this week against ${n0(prev)} the week before (${pct((now - prev) / prev)}).`);
		const moved = cmp.filter((s) => s.clicks.significant && s.clicks.change != null);
		const up = [...moved].filter((s) => s.clicks.change! > 0).sort((a, b) => b.clicks.now - b.clicks.prev - (a.clicks.now - a.clicks.prev))[0];
		const down = [...moved].filter((s) => s.clicks.change! < 0).sort((a, b) => a.clicks.now - a.clicks.prev - (b.clicks.now - b.clicks.prev))[0];
		if (down) out.push(`Biggest real decline: ${down.name} ${pct(down.clicks.change!)} (${n0(down.clicks.prev)} → ${fmtCount(down.clicks.now, 'click')}).`);
		if (up) out.push(`Biggest real gain: ${up.name} ${pct(up.clicks.change!)} (${n0(up.clicks.prev)} → ${fmtCount(up.clicks.now, 'click')}).`);
	}
	const waiting = sites.filter((s) => !s.comparable).length;
	if (waiting) out.push(`${waiting} site${waiting === 1 ? ' is' : 's are'} not compared yet: the previous week is still downloading or has no data.`);
	const upd = new Map<string, SiteDigest['updates'][number]>();
	for (const s of sites) for (const u of s.updates) upd.set(u.name, u);
	for (const u of upd.values()) out.push(u.startedThisWeek ? `Google started the ${u.name} this week. Expect movement and avoid sweeping changes until it finishes.` : u.endedThisWeek ? `Google finished the ${u.name} this week. Give it about two weeks, then compare.` : `Google's ${u.name} is still rolling out.`);
	const decided = sites.flatMap((s) => s.decidedTests.map((t) => ({ ...t, site: s.name })));
	for (const t of decided.slice(0, 3)) out.push(`Test “${t.name}” (${t.site}) likely ${t.verdict === 'positive' ? 'worked' : 'hurt'}${t.lift != null ? ` (${pct(t.lift)} vs control)` : ''}.`);
	const gone = sites.reduce((a, s) => a + (s.droppedPages ?? s.events.filter((e) => e.kind === 'deindexed').length), 0);
	const told = sites.reduce((a, s) => a + (s.droppedAsTold ?? 0), 0);
	if (gone || told) out.push(droppedLine(gone, told, 'this week'));
	return out;
}

/**
 * Plain text for a chat message (Slack-style *bold*), short enough to read in one go. `base` makes the links absolute.
 */
export function renderText(d: Digest, base = ''): string {
	const lines: string[] = [`*SEO digest, week ending ${d.weekEnd}*`, ''];
	for (const h of d.headline) lines.push(`• ${chatSafe(h)}`);
	if (d.top.length) {
		lines.push('', '*Do this first*');
		d.top.slice(0, 8).forEach((t, i) => lines.push(`${i + 1}. ${t.blocking ? '🛑 ' : ''}${chatSafe(t.site)}: ${chatSafe(t.title)}${t.impact != null ? ` (≈${fmtCount(t.impact, 'click')} / 28d, ${t.confidence} confidence)` : ''}${base ? `\n    ${base}${t.href}` : ''}`));
	}
	if (d.week) lines.push(...renderWeek(d.week, base));
	lines.push('', `Estimates come from each site's own data; they are not promises and not additive.${base ? ` Full list: ${base}/actions` : ''}`);
	return lines.join('\n');
}

const VERDICT_WORD: Record<string, string> = { improved: 'improved', worse: 'got worse', 'no-clear-change': 'no clear change', 'too-little-data': 'too little data' };

/** The digest's "this week" part: alerts opened, fixes measured, the agent's notes. Sections with nothing to say are left out. */
export function renderWeek(w: DigestWeek, base = ''): string[] {
	const lines: string[] = [];
	if (w.alerts.count) {
		lines.push('', `*Alerts opened this week (${w.alerts.count})*`);
		for (const a of w.alerts.items) lines.push(`• ${chatSafe(a.site)}: ${chatSafe(a.title)}`);
		if (w.alerts.count > w.alerts.items.length) lines.push(`…and ${w.alerts.count - w.alerts.items.length} more${base ? `: ${base}/alerts` : ''}.`);
	}
	const o = w.outcomes;
	const measured = o.improved + o.worse + o.noClearChange + o.tooLittleData;
	if (measured) {
		const parts = [o.improved && `${o.improved} improved`, o.worse && `${o.worse} got worse`, o.noClearChange && `${o.noClearChange} no clear change`, o.tooLittleData && `${o.tooLittleData} too little data`].filter(Boolean);
		lines.push('', `*Did it work? ${measured} fix${measured === 1 ? '' : 'es'} measured, 28 days on*`, parts.join(' · ') + ' (compared with the rest of the site).');
		for (const x of o.items) lines.push(`• ${chatSafe(x.site)}: ${chatSafe(x.title)}: ${VERDICT_WORD[x.verdict] ?? x.verdict}${x.auto ? ' (fixed without Done)' : ''}`);
	}
	if (w.briefs.length) {
		lines.push('', `*The agent's notes*${base ? ` (${base}/agent)` : ''}`);
		for (const b of w.briefs) lines.push(`• *${chatSafe(b.site)}*: ${chatSafe(b.excerpt)}`);
	}
	return lines;
}

/** Shorter message for a problem that should not wait for Monday. */
export const URGENT_SHOWN = 8;
/** `more` = issues that exist but are not in this message (they are sent in the next one). */
export function renderUrgent(items: { site: string; title: string; why: string; href: string }[], base = '', more = 0): string {
	const total = items.length + more;
	const lines = [`*SEO alert: ${total} blocking issue${total === 1 ? '' : 's'}*`, ''];
	for (const i of items) lines.push(`🛑 *${chatSafe(i.site)}*: ${chatSafe(i.title)}\n    ${chatSafe(i.why)}${base ? `\n    ${base}${i.href}` : ''}`);
	if (more) lines.push(`…and ${more} more, to follow.`);
	return lines.join('\n');
}

// ── the monthly report ───────────────────────────────────────────────────────
/**
 * A calendar month in plain English, meant to be forwarded as it is. Months differ in length, so every comparison is per day:
 * October's clicks per day against September's, and against October last year once that is stored. A change is only called
 * real when it passes the same noise test as the weekly digest; otherwise it is "about the same".
 */
export interface MonthSite {
	siteId: number;
	name: string;
	/** false when Search Console data does not yet reach the last day of the month: the figures are partial and nothing is claimed */
	complete: boolean;
	days: number;
	clicks: number;
	impressions: number;
	position: number;
	/** the month before, when its history is stored (null otherwise) */
	prev: { days: number; clicks: number; impressions: number; position: number } | null;
	/** the same month a year earlier, when its history is stored */
	yearAgo: { days: number; clicks: number } | null;
	pageWinners: MoverLite[];
	pageLosers: MoverLite[];
	queryWinners: MoverLite[];
	queryLosers: MoverLite[];
	droppedPages: number;
	/** pages that left as the page asked (now a 404, noindex or redirect); absent in digests stored earlier */
	droppedAsTold?: number;
	decidedTests: { name: string; verdict: 'positive' | 'negative'; lift: number | null }[];
	updates: { name: string; begin: string; end: string | null }[];
	openActions: number;
	blockingActions: number;
}
export interface MonthlyReport {
	createdAt: number;
	/** YYYY-MM */
	month: string;
	label: string;
	headline: string[];
	sites: MonthSite[];
	top: Digest['top'];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthLabel = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
const monthName = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1];
const prevMonthOf = (ym: string) => { const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

/** Per-day change between two totals over periods of different lengths, and whether it is more than noise. */
export function perDayChange(now: number, nowDays: number, prev: number, prevDays: number): { change: number | null; significant: boolean } {
	if (prev <= 0 || nowDays <= 0 || prevDays <= 0) return { change: null, significant: false };
	const scaledPrev = (prev * nowDays) / prevDays; // what the earlier period would have earned over this many days
	return { change: now / scaledPrev - 1, significant: clicksSignificant(now, scaledPrev) };
}

/** One sentence per site, in plain words. */
export function monthSentence(s: MonthSite, ym: string): string {
	const name = monthName(ym), before = monthName(prevMonthOf(ym));
	if (!s.complete) return `${s.name}: ${fmtCount(s.clicks, 'click')} so far; Search Console data does not reach the end of ${name} yet, so no comparison is made.`;
	let out = `${s.name}: ${fmtCount(s.clicks, 'click')} from Google in ${name}`;
	if (s.prev) {
		const c = perDayChange(s.clicks, s.days, s.prev.clicks, s.prev.days);
		out += c.change == null ? '' : c.significant ? `, ${c.change > 0 ? 'up' : 'down'} ${Math.abs(Math.round(c.change * 100))}% a day on ${before}` : `, about the same as ${before} (within normal variation)`;
	} else out += ` (${before} is not stored, so there is no comparison)`;
	if (s.yearAgo) {
		const y = perDayChange(s.clicks, s.days, s.yearAgo.clicks, s.yearAgo.days);
		if (y.change != null) out += y.significant ? ` and ${Math.abs(Math.round(y.change * 100))}% ${y.change > 0 ? 'above' : 'below'} ${name} last year` : `, level with ${name} last year`;
	}
	out += '.';
	if (s.prev && s.prev.position > 0 && s.position > 0 && Math.abs(s.position - s.prev.position) >= 0.5) out += ` Average position ${s.position < s.prev.position ? 'improved' : 'slipped'} from ${s.prev.position.toFixed(1)} to ${s.position.toFixed(1)}.`;
	const up = s.pageWinners[0], down = s.pageLosers[0];
	if (up) out += ` Biggest gain: ${up.key} (+${fmtCount(up.change, 'click')}).`;
	if (down) out += ` Biggest loss: ${down.key} (${fmtCount(down.change, 'click')}).`;
	return out;
}

/** The opening lines: the whole portfolio, then what needs doing, then what Google did. Facts only. */
export function monthlyHeadline(sites: MonthSite[], top: Digest['top'], ym: string): string[] {
	const out: string[] = [];
	const name = monthName(ym), before = monthName(prevMonthOf(ym));
	const cmp = sites.filter((s) => s.complete && s.prev);
	if (cmp.length) {
		const now = cmp.reduce((a, s) => a + s.clicks, 0);
		const c = perDayChange(now, cmp[0].days, cmp.reduce((a, s) => a + s.prev!.clicks, 0), cmp[0].prev!.days);
		out.push(`Across ${cmp.length} site${cmp.length === 1 ? '' : 's'}, Google sent ${fmtCount(now, 'click')} in ${name}${c.change == null ? '' : c.significant ? `, ${Math.abs(Math.round(c.change * 100))}% ${c.change > 0 ? 'more' : 'fewer'} a day than in ${before}` : `, about the same a day as in ${before}`}.`);
	}
	const blocking = sites.reduce((a, s) => a + s.blockingActions, 0);
	if (blocking) out.push(`${blocking} blocking issue${blocking === 1 ? ' needs' : 's need'} fixing first${top.filter((t) => t.blocking).length ? `: ${top.filter((t) => t.blocking).slice(0, 2).map((t) => `${t.site}: ${t.title}`).join('; ')}` : ''}.`);
	const gone = sites.reduce((a, s) => a + s.droppedPages, 0);
	const told = sites.reduce((a, s) => a + (s.droppedAsTold ?? 0), 0);
	if (gone || told) out.push(droppedLine(gone, told, `during ${name}`));
	const tests = sites.flatMap((s) => s.decidedTests.map((t) => ({ ...t, site: s.name })));
	for (const t of tests.slice(0, 3)) out.push(`Test “${t.name}” (${t.site}) likely ${t.verdict === 'positive' ? 'worked' : 'hurt'}${t.lift != null ? ` (${pct(t.lift)} against its control pages)` : ''}.`);
	const upd = new Map<string, MonthSite['updates'][number]>();
	for (const s of sites) for (const u of s.updates) upd.set(u.name, u);
	if (upd.size) out.push(`Google's ${[...upd.keys()].join(' and ')} overlapped ${name}; some movement may come from ${upd.size === 1 ? 'it' : 'them'}.`);
	const partial = sites.filter((s) => !s.complete).length;
	if (partial) out.push(`${partial} site${partial === 1 ? ' is' : 's are'} not complete for ${name} yet, so ${partial === 1 ? 'it is' : 'they are'} shown without comparisons.`);
	return out;
}

/** The report as a chat message (Slack-style *bold*). */
export function renderMonthly(r: MonthlyReport, base = ''): string {
	const lines: string[] = [`*SEO report for ${r.label}*`, ''];
	for (const h of r.headline) lines.push(`• ${chatSafe(h)}`);
	if (r.sites.length) {
		lines.push('', '*By site*');
		for (const s of r.sites) lines.push(`• ${chatSafe(monthSentence(s, r.month))}`);
	}
	if (r.top.length) {
		lines.push('', '*Do this next*');
		r.top.slice(0, 5).forEach((t, i) => lines.push(`${i + 1}. ${t.blocking ? '🛑 ' : ''}${chatSafe(t.site)}: ${chatSafe(t.title)}${base ? `\n    ${base}${t.href}` : ''}`));
	}
	lines.push('', `Changes are per day, because months differ in length, and are called real only when they are bigger than normal variation.${base ? ` Full list: ${base}/actions` : ''}`);
	return lines.join('\n');
}
