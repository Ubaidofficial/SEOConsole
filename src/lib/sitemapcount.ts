/** What Search Console reports per sitemap: one count per kind of entry (web pages, images, videos, news). */
export type SitemapContents = { type?: string; submitted?: number | string; indexed?: number | string }[];

/**
 * The pages a sitemap lists, as Search Console counts them. Only the `web` entries: Google counts a sitemap's images, videos
 * and news items separately, so adding every kind turns 100 pages with 300 images into "400 URLs".
 */
export function pagesListed(s: { contents?: SitemapContents }): number {
	return (s.contents ?? []).filter((c) => (c.type ?? 'web') === 'web').reduce((a, c) => a + Number(c.submitted ?? 0), 0);
}

/**
 * True when a sitemap index is listed next to other sitemaps: its files may be among them, and then the same pages are counted
 * twice in a total. Search Console's list does not say which files an index holds, so the total is labelled rather than guessed.
 */
export function mayOverlap(list: { isSitemapsIndex?: boolean }[]): boolean {
	return list.length > 1 && list.some((s) => s.isSitemapsIndex);
}
