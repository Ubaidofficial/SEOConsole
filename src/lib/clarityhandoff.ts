import { clarityDashboardUrl, isClarityId } from './claritydims';
import { pathKey, type ClarityPage } from './pageinsights';
import type { Friction } from './hidden';

/**
 * Microsoft's own Clarity MCP server, set up next to SEOConsole in the same AI app. It runs on the person's computer (stdio only) and
 * signs in to Clarity itself (OAuth with a loopback callback), so SEOConsole cannot call it from the server and never sees that sign-in:
 * the two meet in the AI app, joined by the Clarity project id. Package, config and tool shapes read from Microsoft Learn (page dated
 * 2026-11-19) and from @microsoft/clarity-mcp-server 3.0.0 on 2026-12-03; not yet tried against a live Clarity account.
 */
export const CLARITY_MCP_DOCS = 'https://learn.microsoft.com/en-us/clarity/third-party-integrations/clarity-mcp-server';
export const CLARITY_MCP_PACKAGE = '@microsoft/clarity-mcp-server';
/** The client config Microsoft's page gives, verbatim. */
export const CLARITY_MCP_CONFIG = { mcpServers: { 'microsoft-clarity': { command: 'npx', args: ['-y', '--prefer-online', `${CLARITY_MCP_PACKAGE}@latest`] } } };

/** Days of recordings to ask for: the same three days Clarity's Data Export API reaches back. */
const RECORDING_DAYS = 3;

export interface ClarityHandoffInput {
	/** The site's home page, e.g. https://example.com/ */
	home: string;
	/** Project ids seen in the site's Clarity tag or Tag Manager (clarityInstall().ids), page tags first. */
	ids: string[];
	/** Whether a Data Export API token is connected here (only that feeds the friction list). */
	connected: boolean;
	/** Search-landing pages with rage or dead clicks (hiddenReport().friction). */
	friction: Friction[];
	/** The newest Clarity by-URL snapshot, to tell rage clicks from dead clicks on each page. */
	pages: ClarityPage[];
	now?: Date;
	limit?: number;
}

export function clarityHandoff(i: ClarityHandoffInput) {
	const clarityMcp = { docs: CLARITY_MCP_DOCS, package: CLARITY_MCP_PACKAGE };
	const ids = [...new Set(i.ids.filter(isClarityId))];
	if (!ids.length)
		return {
			found: false,
			clarityMcp,
			hint: 'No Clarity tag was found on the site\'s pages or in its Tag Manager container (see the Clarity tab). If the site does use Clarity, call list-projects in Clarity\'s MCP server and pick the project whose hostname matches.'
		};
	const projectId = ids[0];
	const end = i.now ?? new Date();
	const start = new Date(end.getTime() - RECORDING_DAYS * 86_400_000);
	const byPath = new Map(i.pages.map((p) => [pathKey(p.url), p]));
	const recordings = i.friction.slice(0, i.limit ?? 5).map((f) => {
		const c = byPath.get(f.page);
		const flag = (c?.rageClicks ?? 0) >= (c?.deadClicks ?? 0) ? 'rageClickPresent' : 'deadClickPresent';
		// "/" would match every URL with contains, so the home page is matched exactly
		const visited = f.page === '/' ? { url: new URL('/', i.home).href, operator: 'isExactly' } : { url: f.page, operator: 'contains' };
		return {
			page: f.page,
			frictionRate: Math.round(f.rate * 1000) / 1000,
			googleClicks: f.googleClicks,
			tool: 'list-session-recordings',
			arguments: { projectId, filters: { visitedUrls: [visited], [flag]: true, date: { start: start.toISOString(), end: end.toISOString() } }, sortBy: 'SessionStart_DESC', count: 10 }
		};
	});
	return {
		projectId,
		...(ids.length > 1 ? { otherProjectIds: ids.slice(1), note: 'More than one Clarity project id is on the site; projectId is the one in the page HTML.' } : {}),
		clarityUrl: clarityDashboardUrl(projectId),
		clarityMcp,
		recordings,
		...(recordings.length ? {} : { recordingsHint: i.connected ? 'No search-landing page has many rage or dead clicks in the latest Clarity snapshot.' : 'Connect a Clarity API token on the Connect page to list the search-landing pages with rage or dead clicks.' })
	};
}
