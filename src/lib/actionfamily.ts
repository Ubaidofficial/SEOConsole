import { CircleAlert, Gem, Link, ListChecks, Search, ShieldAlert, Sparkles, TrendingDown, TrendingUp, Wrench, Zap } from '@lucide/svelte';

/**
 * A colour and icon per kind of finding, so a list can be scanned by kind: red for things that are broken, amber for losses, blue for
 * growth, green for edits to the site (titles, links, sitemaps), grey for the rest. Shared by the action cards, the compact rows and the Actions summary.
 */
export type Family = 'red' | 'amber' | 'blue' | 'green' | 'gray';

export const FAMILY: Record<string, [Family, typeof Zap]> = {
	connection: ['red', ShieldAlert], tracking: ['red', ShieldAlert], blocked: ['red', ShieldAlert], robots: ['red', ShieldAlert], deindexed: ['red', CircleAlert], dead: ['red', CircleAlert], 'not-indexed': ['red', CircleAlert], 'broken-links': ['red', Link], reclaim: ['amber', Link],
	sitewide: ['amber', TrendingDown], anomaly: ['amber', TrendingDown], decay: ['amber', TrendingDown], 'lost-query': ['amber', TrendingDown], update: ['amber', CircleAlert], cannibalization: ['amber', Search],
	striking: ['blue', TrendingUp], rising: ['blue', TrendingUp], 'page-edge': ['blue', TrendingUp], gem: ['blue', Gem], questions: ['blue', Sparkles],
	'ctr-gap': ['green', Zap], onpage: ['green', Wrench], 'internal-link': ['green', Link], lastmod: ['green', Wrench], sitemap: ['green', Wrench]
};

export const familyOf = (type: string): [Family, typeof Zap] => FAMILY[type] ?? ['gray', ListChecks];

/** The families in the order a summary lists them, with a short name and the colour token each one draws with. */
export const FAMILIES: { key: Family; label: string; color: string }[] = [
	{ key: 'red', label: 'Broken', color: 'var(--bad)' },
	{ key: 'amber', label: 'Losing clicks', color: 'var(--warn)' },
	{ key: 'blue', label: 'Growth', color: 'var(--link)' },
	{ key: 'green', label: 'Site edits', color: 'var(--good)' },
	{ key: 'gray', label: 'Other', color: 'var(--muted-foreground)' }
];
