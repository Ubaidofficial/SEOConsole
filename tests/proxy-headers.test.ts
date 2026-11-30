import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dropPreloadHeader } from '../src/lib/server/headers';

/**
 * Signed-in pages answered 502 behind Openship's proxy ("upstream not responding"): SvelteKit's `Link` preload header pushed their
 * response headers past the proxy's 4 KB buffer. The preloads now live in each page's <head> and the header is dropped; these tests
 * keep the two halves of that fix together.
 */
describe('response headers stay small enough for a reverse proxy', () => {
	it('drops the Link preload header', () => {
		const h = new Headers({ link: '</_app/immutable/entry/start.js>; rel="modulepreload"', 'content-type': 'text/html' });
		dropPreloadHeader(h);
		expect(h.get('link')).toBeNull();
		expect(h.get('content-type')).toBe('text/html');
	});

	it('the hook drops it on every response', () => {
		expect(readFileSync('src/hooks.server.ts', 'utf8')).toMatch(/dropPreloadHeader\(res\.headers\)/);
	});

	it('preloads are written into <head> instead (preload-js), so dropping the header loses nothing', () => {
		expect(readFileSync('svelte.config.js', 'utf8')).toMatch(/preloadStrategy:\s*'preload-js'/);
	});
});
