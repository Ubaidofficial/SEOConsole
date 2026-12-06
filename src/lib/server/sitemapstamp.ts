import { db } from './db';
import { buildStamp } from '../publishing';

/**
 * The date most of a site's sitemap URLs share, when that is a build or deploy stamp rather than an edit date (null otherwise).
 * A URL carrying it has no known age: it is neither "new or changed" nor "too new to judge".
 */
export function sitemapStamp(siteId: number): string | null {
	return buildStamp(db().prepare('SELECT lastmod FROM sitemap_urls WHERE site_id = ? AND lastmod IS NOT NULL').all(siteId) as { lastmod: string }[])?.date ?? null;
}
