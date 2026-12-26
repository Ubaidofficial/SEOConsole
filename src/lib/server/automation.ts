import { audit, db } from './db';
import { config } from './config';

/**
 * The per-site automations that are off until someone switches them on, one site at a time. This is the one place to set them for
 * every site at once, and to choose what a site found later starts with. Only the indexing monitor starts on for a site found later
 * (it only reads, and without it the built-in "deindexed" alert sees nothing but manual inspections); the rest stay off until chosen.
 * IndexNow auto-submit is not here on purpose: it needs a key file uploaded to each site and checked first, so it cannot be bulk-set.
 * Sending new pages to Bing is: Bing's own submission call needs only the Bing link the site already has.
 */
export const SWITCHES = [
	{
		key: 'indexMonitor',
		column: 'index_monitor',
		label: 'Indexing monitor',
		what: 'Once a day, checks a rotating sample of each site\'s top pages with Google (URL Inspection) and records what changed: dropped from the index, newly indexed, blocked.',
		cost: 'Uses Google\'s URL Inspection quota, which is limited per property: up to INDEX_MONITOR_URLS (default 40) pages per site per day.',
		needsWrite: false,
		newSitesDefault: true,
		recommended: true
	},
	{
		key: 'requestAuto',
		column: 'request_auto',
		label: 'Daily Request list',
		what: 'Builds each morning the list of pages worth asking Google to index. It only prepares the list; pressing Request indexing in Search Console stays your click.',
		cost: 'Uses URL Inspection quota to check the candidates.',
		needsWrite: false,
		newSitesDefault: false,
		recommended: false
	},
	{
		key: 'sitemapAuto',
		column: 'sitemap_auto',
		label: 'Resubmit sitemaps when pages change',
		what: 'When the daily sitemap read finds new or changed pages, sends the sitemaps to Search Console again (at most once a day per site). A nudge: Google decides when it reads them.',
		cost: 'Needs write access to Search Console, so it does nothing in READ_ONLY mode.',
		needsWrite: true,
		newSitesDefault: false,
		recommended: true
	},
	{
		key: 'bingAuto',
		column: 'bing_submit_auto',
		label: 'Send new pages to Bing',
		what: "When the daily sitemap read finds new or changed pages, sends them to Bing's URL submission (no key file needed, unlike IndexNow). What is over Bing's daily allowance is queued for the next days. Skipped for a site whose IndexNow auto-submit is on, since IndexNow already reaches Bing.",
		cost: "Uses Bing's daily URL submission allowance for the site; only sites linked to Bing. Does nothing in READ_ONLY mode.",
		needsWrite: true,
		newSitesDefault: false,
		recommended: false
	}
] as const;

export type SwitchKey = (typeof SWITCHES)[number]['key'];
const byKey = (k: string) => SWITCHES.find((s) => s.key === k);
export const isSwitchKey = (k: unknown): k is SwitchKey => typeof k === 'string' && !!byKey(k);

const KV = 'automation_defaults';
/** Sites the dashboard shows and that Google lets us read: hidden, removed and unverified ones are left out. */
const ELIGIBLE = "hidden = 0 AND permission NOT IN ('siteUnverifiedUser','none')";

/** What a site found later starts with: the stored choice, else each switch's newSitesDefault (only the indexing monitor). */
export function getDefaults(): Record<SwitchKey, boolean> {
	let stored: Partial<Record<SwitchKey, unknown>> = {};
	try {
		const v = (db().prepare('SELECT value FROM kv WHERE key = ?').get(KV) as { value: string } | undefined)?.value;
		if (v) stored = JSON.parse(v);
	} catch {
		/* unreadable: the built-in defaults */
	}
	return Object.fromEntries(SWITCHES.map((s) => [s.key, typeof stored[s.key] === 'boolean' ? stored[s.key] === true : s.newSitesDefault])) as Record<SwitchKey, boolean>;
}

export function setDefault(key: SwitchKey, on: boolean) {
	const next = { ...getDefaults(), [key]: on };
	db().prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)').run(KV, JSON.stringify(next));
	audit('automation.default', { detail: `${byKey(key)!.label}: ${on ? 'on' : 'off'} for new sites` });
}

/** Whether a switch can be set at all right now (writing to Search Console is refused in READ_ONLY mode). */
export const available = (key: SwitchKey) => !(byKey(key)!.needsWrite && config.readOnly);

export function counts(): { total: number; on: Record<SwitchKey, number> } {
	const d = db();
	const total = (d.prepare(`SELECT COUNT(*) n FROM sites WHERE ${ELIGIBLE}`).get() as { n: number }).n;
	const on = Object.fromEntries(SWITCHES.map((s) => [s.key, (d.prepare(`SELECT COUNT(*) n FROM sites WHERE ${ELIGIBLE} AND ${s.column} = 1`).get() as { n: number }).n])) as Record<SwitchKey, number>;
	return { total, on };
}

/** Set one switch on (or off) for every eligible site. Returns how many sites actually changed. */
export function applyToAll(key: SwitchKey, on: boolean): number {
	const s = byKey(key)!;
	if (on && !available(key)) return 0;
	const r = db().prepare(`UPDATE sites SET ${s.column} = ? WHERE ${ELIGIBLE} AND ${s.column} != ?`).run(on ? 1 : 0, on ? 1 : 0);
	audit('automation.apply', { detail: `${s.label}: ${on ? 'on' : 'off'} for ${r.changes} site(s)` });
	return r.changes;
}

/** The switches the one-click "recommended" preset turns on: the indexing monitor and sitemap resubmission. */
export const RECOMMENDED = SWITCHES.filter((s) => s.recommended).map((s) => s.key) as SwitchKey[];

/**
 * Turn the recommended switches on for every eligible site and for sites found later. A switch that cannot be turned on now
 * (writing in READ_ONLY mode) is skipped and named. Never turns anything off.
 */
export function applyRecommended(): { changed: Record<string, number>; skipped: SwitchKey[] } {
	const changed: Record<string, number> = {};
	const skipped: SwitchKey[] = [];
	for (const key of RECOMMENDED) {
		if (!available(key)) {
			skipped.push(key);
			continue;
		}
		changed[key] = applyToAll(key, true);
		if (!getDefaults()[key]) setDefault(key, true);
	}
	return { changed, skipped };
}

/** A site seen for the first time starts with the chosen defaults. Never touches a site that already existed. */
export function applyDefaultsToNewSite(siteId: number) {
	const d = getDefaults();
	const sets = SWITCHES.filter((s) => d[s.key] && available(s.key)).map((s) => `${s.column} = 1`);
	if (!sets.length) return;
	const r = db().prepare(`UPDATE sites SET ${sets.join(', ')} WHERE id = ? AND ${ELIGIBLE}`).run(siteId);
	if (r.changes) audit('automation.new_site', { siteId, detail: `started with: ${SWITCHES.filter((s) => d[s.key] && available(s.key)).map((s) => s.label).join(', ')}` });
}

/**
 * Set one switch on (or off) for the given sites only, with the same rules as applyToAll: only sites the dashboard shows, and a
 * switch that writes to Google or Bing cannot be turned on in READ_ONLY mode. Returns the ids that actually changed.
 */
export function setForSites(key: SwitchKey, on: boolean, siteIds: number[]): number[] {
	const s = byKey(key)!;
	if (on && !available(key)) return [];
	const d = db();
	const changed: number[] = [];
	const upd = d.prepare(`UPDATE sites SET ${s.column} = ? WHERE id = ? AND ${ELIGIBLE} AND ${s.column} != ?`);
	d.transaction(() => {
		for (const id of new Set(siteIds)) if (upd.run(on ? 1 : 0, id, on ? 1 : 0).changes) changed.push(id);
	})();
	if (changed.length) audit('automation.apply', { detail: `${s.label}: ${on ? 'on' : 'off'} for ${changed.length} site(s)` });
	return changed;
}

/** Which of the given sites have each switch on, for reporting. Sites the dashboard does not show are left out. */
export function switchStates(siteIds: number[]): { id: number; on: Record<SwitchKey, boolean> }[] {
	if (!siteIds.length) return [];
	const cols = SWITCHES.map((s) => `${s.column} AS "${s.key}"`).join(', ');
	const rows = db().prepare(`SELECT id, ${cols} FROM sites WHERE ${ELIGIBLE} AND id IN (${siteIds.map(() => '?').join(',')})`).all(...siteIds) as Record<string, number>[];
	return rows.map((r) => ({ id: r.id, on: Object.fromEntries(SWITCHES.map((s) => [s.key, !!r[s.key]])) as Record<SwitchKey, boolean> }));
}
