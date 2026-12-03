import { describe, expect, it } from 'vitest';
import { clarityHandoff, CLARITY_MCP_CONFIG, CLARITY_MCP_DOCS } from '../src/lib/clarityhandoff';

const now = new Date('2026-12-03T12:00:00.000Z');
const friction = [
	{ page: '/pricing', sessions: 400, frictionSessions: 60, rate: 0.15, googleClicks: 90 },
	{ page: '/', sessions: 3200, frictionSessions: 120, rate: 0.0375, googleClicks: 500 }
];
const pages = [
	{ url: 'https://shop.example/pricing', sessions: 400, rageClicks: 10, deadClicks: 60 },
	{ url: 'https://shop.example/', sessions: 3200, rageClicks: 120, deadClicks: 40 }
];

describe('handing a site to Microsoft Clarity MCP server', () => {
	it('uses the config Microsoft documents, verbatim', () => {
		expect(CLARITY_MCP_DOCS).toBe('https://learn.microsoft.com/en-us/clarity/third-party-integrations/clarity-mcp-server');
		expect(CLARITY_MCP_CONFIG).toEqual({ mcpServers: { 'microsoft-clarity': { command: 'npx', args: ['-y', '--prefer-online', '@microsoft/clarity-mcp-server@latest'] } } });
	});

	it('returns the project id from the tag and list-session-recordings arguments in the shape Clarity expects', () => {
		const h = clarityHandoff({ home: 'https://shop.example/', ids: ['abc123xyz', 'not valid!'], connected: true, friction, pages, now });
		expect(h).toMatchObject({ projectId: 'abc123xyz', clarityUrl: 'https://clarity.microsoft.com/projects/view/abc123xyz/dashboard' });
		expect(h).not.toHaveProperty('otherProjectIds'); // the invalid id is dropped
		const [pricing, home] = (h as { recordings: { page: string; arguments: Record<string, unknown> }[] }).recordings;
		expect(pricing.arguments).toEqual({
			projectId: 'abc123xyz',
			filters: { visitedUrls: [{ url: '/pricing', operator: 'contains' }], deadClickPresent: true, date: { start: '2026-11-30T12:00:00.000Z', end: '2026-12-03T12:00:00.000Z' } },
			sortBy: 'SessionStart_DESC',
			count: 10
		});
		// "/" would match every URL with contains, so the home page is matched exactly; more rage than dead clicks picks the rage filter
		expect(home.arguments.filters).toMatchObject({ visitedUrls: [{ url: 'https://shop.example/', operator: 'isExactly' }], rageClickPresent: true });
	});

	it('names the other projects when the site carries more than one', () => {
		expect(clarityHandoff({ home: 'https://shop.example/', ids: ['abc123xyz', 'def456uvw'], connected: false, friction: [], pages: [], now })).toMatchObject({ projectId: 'abc123xyz', otherProjectIds: ['def456uvw'], recordings: [], recordingsHint: expect.stringMatching(/Connect a Clarity API token/) });
	});

	it('says how to find the project when no tag was seen', () => {
		const h = clarityHandoff({ home: 'https://shop.example/', ids: [], connected: true, friction, pages, now });
		expect(h).toMatchObject({ found: false, hint: expect.stringMatching(/list-projects/) });
		expect(h).not.toHaveProperty('projectId');
	});
});
