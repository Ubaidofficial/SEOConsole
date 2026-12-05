import type { SiteRow } from './clients';
import { addDays, pacificToday } from './dates';
import { siteEnd } from './queries';
import { logDetected } from './autolog';
import { MIN_CLICKS, scopeClicks, scopeOfKey } from './outcomes';
import { createTest, suggestControlMatched, testsByAnnotation } from './seotests';
import { audit, db } from './db';
import { normalizeUrl } from '../analytics';

/** At most this many tests a day per site start this way, so marking a long list Done at once does not flood the Tests tab. */
export const DONE_TESTS_PER_DAY = 5;

/**
 * Marking a finding about one page Done also writes it to the change log and starts a before/after test on that page, against a
 * matched control, so its effect is measured like any planned change instead of only in the 28-day outcome. Only when the page
 * earned enough clicks to judge (MIN_CLICKS over 28 days), and only while the site lets the app log changes by itself
 * (sites.changelog_auto), at most DONE_TESTS_PER_DAY a day; each finding does this once, and a deleted entry is never written again.
 */
export function testFromDone(site: Pick<SiteRow, 'id' | 'synced_through'>, key: string, title: string | undefined): number | null {
	const found = scopeOfKey(key);
	if (found.kind !== 'page' || !found.value) return null;
	// Finding keys hold the page as normalizeUrl writes it (host and path, no scheme); the test and the change log need a full URL.
	const url = /^https?:\/\//i.test(found.value) ? found.value : `https://${found.value}`;
	const scope = { kind: 'page' as const, value: normalizeUrl(url) };
	const today = (db().prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'seo_test.from_done' AND site_id = ? AND at >= ?").get(site.id, Date.now() - 86_400_000) as { n: number }).n;
	if (today >= DONE_TESTS_PER_DAY) return null;
	const end = siteEnd(site);
	if (scopeClicks(site.id, scope, addDays(end, -27), end).clicks < MIN_CLICKS) return null;
	const date = pacificToday();
	const name = `Done: ${title ?? key}`.slice(0, 120);
	const annotationId = logDetected(site.id, { key: `done:${key}`, title: name, note: 'Marked Done on Actions. A before/after test on this page was started from it.', pagePrefix: url, date });
	if (annotationId == null || testsByAnnotation(site.id).has(annotationId)) return null;
	const treatment = { prefixes: [] as string[], urls: [url] };
	const c = suggestControlMatched(site, treatment, date);
	const id = createTest(site.id, {
		name,
		kind: 'before_after',
		startDate: date,
		treatment,
		control: c.urls.length ? { prefixes: [], urls: c.urls } : undefined,
		controlNote: c.urls.length ? c.note : `${c.note} Compared against the rest of the site instead.`,
		controlMethod: c.urls.length ? (c.method === 'sections' ? 'sections' : 'traffic') : 'rest',
		annotationId
	});
	audit('seo_test.from_done', { siteId: site.id, detail: name });
	return id;
}
