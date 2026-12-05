import type { PageServerLoad } from './$types';
import { daysParam } from '$lib/server/params';
import { allSites, dailySeries, newestDataDay, periodFor } from '$lib/server/queries';
import { displayName } from '$lib/server/clients';
import { updatesBetween } from '$lib/server/gupdates';
import { addDays, eachDay } from '$lib/server/dates';

const MAX_COMPARE = 4;

/**
 * Two to four sites on one chart: for a migration (old domain against new), or to see whether a change hit one site or all of them.
 * Each site's daily clicks or impressions, either as they are or indexed (each site's first week = 100), so a big and a small site
 * can be read on one axis. Days run to the newest day every chosen site has, so their totals cover the same days.
 */
export const load: PageServerLoad = ({ url }) => {
	const sites = allSites().filter((s) => !['siteUnverifiedUser', 'none'].includes(s.permission) && s.synced_through);
	const chosen = [...new Set(url.searchParams.getAll('s').map(Number))].map((id) => sites.find((s) => s.id === id)).filter((s): s is (typeof sites)[number] => !!s).slice(0, MAX_COMPARE);
	const metric = url.searchParams.get('m') === 'impressions' ? 'impressions' : 'clicks';
	const mode = url.searchParams.get('mode') === 'actual' ? 'actual' : 'index';
	const smooth = url.searchParams.get('smooth') !== '0';
	const latest = newestDataDay(chosen.length ? chosen : sites);
	const days = daysParam(url, latest);
	const options = sites.map((s) => ({ id: s.id, name: s.label || displayName(s.site_url) })).sort((a, b) => a.name.localeCompare(b.name));
	if (chosen.length < 2) return { options, chosen: chosen.map((s) => s.id), metric, mode, smooth, days, latest, chart: null };
	// One window for every chosen site, ending on the newest day all of them have, so each total covers the same days.
	const end = chosen.map((s) => periodFor(s, days).end).sort()[0];
	const start = addDays(end, -(days - 1));
	const xs = eachDay(start, end);
	const series = chosen.map((s) => {
		const byDay = new Map(dailySeries(s.id, start, end, false).map((r) => [r.date, r[metric]]));
		let values: (number | null)[] = xs.map((d) => byDay.get(d) ?? 0);
		const total = values.reduce<number>((a, v) => a + (v ?? 0), 0);
		// "Start to end": the first week's daily average against the last week's (half the window each when it is shorter than
		// two weeks), from the raw days, so a single Monday against a single Sunday is not read as a 40% change.
		const k = Math.max(1, Math.min(7, Math.floor(values.length / 2)));
		const mean = (xs: (number | null)[]) => xs.reduce<number>((a, v) => a + (v ?? 0), 0) / xs.length;
		const first = mean(values.slice(0, k)), last = mean(values.slice(-k));
		const change = values.length >= 2 && first > 0 ? last / first - 1 : null;
		if (smooth) values = values.map((_, i) => {
			const w = values.slice(Math.max(0, i - 6), i + 1).filter((v): v is number => v != null);
			return values[i] == null || w.length < 7 ? null : w.reduce((a, b) => a + b, 0) / w.length;
		});
		let base: number | null = null;
		if (mode === 'index') {
			const first = values.filter((v): v is number => v != null).slice(0, 7);
			base = first.length && first.reduce((a, b) => a + b, 0) > 0 ? first.reduce((a, b) => a + b, 0) / first.length : null;
			values = values.map((v) => (v == null || !base ? null : (v / base) * 100));
		}
		return { id: s.id, name: s.label || displayName(s.site_url), values, total, noBase: mode === 'index' && !base, change };
	});
	return { options, chosen: chosen.map((s) => s.id), metric, mode, smooth, days, latest, chart: { xs, series, updates: updatesBetween(start, end).map((u) => ({ x: u.begin < start ? start : u.begin, label: u.name })) } };
};
