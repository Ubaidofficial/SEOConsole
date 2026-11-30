/** Response headers every page gets. Pure so it can be tested. */
export function securityHeaders(o: { https: boolean; hasCacheControl: boolean }): Record<string, string> {
	const h: Record<string, string> = {
		'x-frame-options': 'DENY',
		'referrer-policy': 'same-origin',
		'x-content-type-options': 'nosniff',
		'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
		'cross-origin-opener-policy': 'same-origin',
		'cross-origin-resource-policy': 'same-origin'
	};
	// Behind HTTPS only (HSTS over plain http is ignored by browsers and misleading). No includeSubDomains/preload: those are the
	// site owner's decision, not this app's.
	if (o.https) h['strict-transport-security'] = 'max-age=15552000';
	// Everything dynamic here is private (an owner's data, a login), so shared caches and the back button must not keep it.
	// Static assets from /_app already carry their own cache headers.
	if (!o.hasCacheControl) h['cache-control'] = 'private, no-store';
	return h;
}

/**
 * SvelteKit repeats every preload of a page as a `Link` response header (one entry per JS chunk and stylesheet). On the bigger
 * signed-in pages that header alone passed 3.5 KB (the dashboard's response headers came to about 4.4 KB, a site's Overview to
 * 5.6 KB), past the 4 KB a reverse proxy such as nginx reads for response headers by default, which then answers 502 and
 * Openship shows "upstream not responding" while the sign-in page still loads. The same preloads are also written into the
 * page's <head> (svelte.config.js sets output.preloadStrategy to 'preload-js' for that), so the header is dropped: the browser
 * fetches exactly the same files, found in the HTML instead.
 */
export function dropPreloadHeader(headers: Headers): void {
	headers.delete('link');
}
