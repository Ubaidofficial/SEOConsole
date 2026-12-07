import { describe, expect, it } from 'vitest';

/** The seventh sweep: what production showed that it should not have. */
const { classifyIntent } = await import('../src/lib/trends');
const { rejudge } = await import('../src/lib/server/onpage');
const { parseOnPage } = await import('../src/lib/onpage');

describe('search intent', () => {
	it('"account executive" is a job title, not a login', () => {
		expect(classifyIntent('average salary account executive')).not.toBe('navigational');
		expect(classifyIntent('account executive salaries')).not.toBe('navigational');
		expect(classifyIntent('my account login')).toBe('navigational');
		expect(classifyIntent('solventum careers')).toBe('navigational');
	});
	it('operator searches and pasted prompts are left unclassified', () => {
		expect(classifyIntent('(intitle:"ams staffing" or "ams staffing") -"stock price" -site:youtube.com -site:reddit.com')).toBe('unclassified');
		expect(classifyIntent('i am a head of people analytics in the technology industry what should you look for when evaluating a platform')).toBe('unclassified');
		expect(classifyIntent('hire backend engineer')).toBe('transactional');
	});
});

describe('stored on-page checks are judged by today\'s rules', () => {
	it('an old check that flagged a zero-click "top query" no longer does', () => {
		const parsed = parseOnPage('<html lang="en"><head><title>Zero to One by Peter Thiel: Recommended by 54 People</title><meta name="description" content="Zero to One by Peter Thiel is recommended by 54 people."><meta name="viewport" content="width=device-width"></head><body><h1>Zero to One</h1></body></html>');
		const old = {
			status: 200, finalUrl: 'https://bookmentions.net/books/zero-to-one-peter-thiel', score: 90, parsed,
			queries: [{ query: 'nat eliason net worth', clicks: 0, title: 'none' as const, description: 'some-words' as const, h1: 'none' as const }],
			issues: [{ id: 'top-query-missing', severity: 'warn' as const, message: 'Its top query "nat eliason net worth" appears in neither the title nor the H1.' }]
		};
		const now = rejudge(old);
		expect(now.issues!.map((i) => i.id)).not.toContain('top-query-missing');
		expect(now.score).toBeGreaterThan(90);
		// a failed fetch has nothing to judge and is left as stored
		expect(rejudge({ status: 404, finalUrl: 'https://x.test/a', error: 'Not found', score: null })).toMatchObject({ error: 'Not found' });
	});
});
