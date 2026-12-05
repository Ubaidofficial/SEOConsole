import type { ActionType } from './actions';

/**
 * One-click next steps on an Actions row, for kinds of finding where the app can do the next step itself: each is an existing form
 * action on the finding's tab that needs no other input. The finding stays open until the next look says the problem is gone.
 */
export const QUICK_FIX: Partial<Record<ActionType, { path: string; action: string; label: string; title: string }>> = {
	onpage: { path: 'onpage', action: 'top', label: 'Re-check', title: 'Run the on-page check on the top 15 pages now' },
	'broken-links': { path: 'health', action: 'verifyLinks', label: 'Check links', title: 'Fetch the link targets the crawl did not check yet' },
	sitemap: { path: 'indexing', action: 'sitemapRefresh', label: 'Read sitemaps', title: 'Read the sitemaps again now' },
	lastmod: { path: 'indexing', action: 'sitemapRefresh', label: 'Read sitemaps', title: 'Read the sitemaps again now, with their dates' },
	robots: { path: 'sitemaps', action: 'robotsCheck', label: 'Re-read robots.txt', title: 'Read robots.txt again now' },
	request: { path: 'request', action: 'build', label: 'Build list', title: 'Ask Google about the best candidates and build the Request list' },
	'not-indexed': { path: 'request', action: 'build', label: 'Build list', title: 'Ask Google about the best candidates and build the Request list' }
};
