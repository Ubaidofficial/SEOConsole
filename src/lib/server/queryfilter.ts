import type { SiteRow } from './clients';
import { volumeOf, volumesFor } from './openseolink';
import { brandTerms, historyCoversPrevious, periodFor, topQueries } from './queries';
import { ctrOf, isBranded, pctChange } from '../analytics';
import { POSITION_BUCKETS } from '../plan';
import { quickFilter } from '../rules';
import { matcherFor } from './groups';

/**
 * A search filter written as a regular expression, like Search Console's own "custom (regex)" filter. Case-insensitive. Patterns are
 * capped at 200 characters; an invalid one is reported back instead of failing the page.
 */
export function regexOf(src: string | null): { re: RegExp | null; error: string | null } {
	const s = (src ?? '').trim();
	if (!s) return { re: null, error: null };
	if (s.length > 200) return { re: null, error: 'That pattern is longer than 200 characters.' };
	try {
		return { re: new RegExp(s, 'i'), error: null };
	} catch (e) {
		return { re: null, error: `Not a valid pattern: ${e instanceof Error ? e.message.replace(/^Invalid regular expression: /, '') : 'unknown error'}` };
	}
}

/** Clicks a search needs in the period before for its change to count as rising or falling. */
export const MIN_PREV_CLICKS = 5;

/**
 * Every search of the period with the Queries tab's filters applied (country, device, brand, quick filter, keyword bucket, position
 * band, include and exclude patterns), uncut. The Queries tab shows the top of it; Export CSV writes all of it, so a download
 * holds exactly what the filtered table holds.
 */
export function filteredQueries(site: SiteRow, url: URL, days: number) {
	const p = periodFor(site, days);
	const f = { country: url.searchParams.get('country') || undefined, device: url.searchParams.get('device') || undefined };
	const b = url.searchParams.get('b') ?? 'all';
	// `q=questions` is the older address of the Questions quick filter: links to it keep working
	const qf = quickFilter(url.searchParams.get('qf') ?? (url.searchParams.get('q') === 'questions' ? 'questions' : null));
	const bucketId = Number(url.searchParams.get('bucket')) || null;
	const inBucket = bucketId ? matcherFor(site.id, 'bucket', bucketId) : null;
	const pos = POSITION_BUCKETS.find((x) => x.key === url.searchParams.get('pos')) ?? null;
	const posMin = pos ? (POSITION_BUCKETS[POSITION_BUCKETS.indexOf(pos) - 1]?.max ?? 0) : 0;
	const inc = regexOf(url.searchParams.get('re'));
	const exc = regexOf(url.searchParams.get('nre'));
	const terms = brandTerms(site);
	const vol = volumesFor(site.id);
	// Changes only against a previous period that is really stored; a search needs a few clicks before to count as rising or
	// falling, so 2 clicks becoming 1 is not "falling".
	const comparable = historyCoversPrevious(site, p.prevStart);
	const prev = comparable ? new Map(topQueries(site.id, p.prevStart, p.prevEnd, f, 100_000).map((r) => [r.query, r])) : null;
	// Every search is filtered first and only then cut, so a filter (long tail, a regex, a bucket) finds matches below the top.
	const all = topQueries(site.id, p.start, p.end, f, 100_000)
		.map((r) => {
			const before = prev?.get(r.query);
			const prevClicks = prev ? (before?.clicks ?? 0) : null;
			return {
				query: r.query,
				clicks: r.clicks,
				impressions: r.impressions,
				ctr: ctrOf(r),
				position: r.position,
				prevClicks,
				clicksDelta: prevClicks != null && prevClicks >= MIN_PREV_CLICKS ? pctChange(r.clicks, prevClicks) : null,
				posChange: before && before.impressions >= 20 && r.impressions >= 20 ? r.position - before.position : null,
				branded: isBranded(r.query, terms),
				volume: volumeOf(vol, r.query)?.volume ?? null,
				kd: volumeOf(vol, r.query)?.kd ?? null
			};
		})
		.filter((r) => (b === 'brand' ? r.branded : b === 'nonbrand' ? !r.branded : true))
		.filter((r) => (!qf ? true : qf.test ? qf.test(r.query) : !!prev && !prev.has(r.query)))
		.filter((r) => (bucketId ? !!inBucket && inBucket(r.query) : true))
		.filter((r) => (pos ? r.position > posMin && r.position <= pos.max : true))
		.filter((r) => (inc.re ? inc.re.test(r.query) : true) && (exc.re ? !exc.re.test(r.query) : true));
	return { p, all, f, b, qf, bucketId, inBucket, pos, inc, exc, terms, vol, comparable };
}
