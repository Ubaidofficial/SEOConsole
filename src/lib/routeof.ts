/**
 * Route and form-action names, shared by the server's role table (src/lib/server/roles.ts) and the page, which greys out the forms
 * the signed-in role cannot use (src/lib/rolegate.ts). One copy, so the two cannot disagree about which action a form posts to.
 */

/** The route a path belongs to: site ids become [id], SvelteKit's data requests count as their page, trailing slashes go. */
export function routeOf(pathname: string): string {
	let p = pathname.replace(/\/__data\.json$/, '');
	if (p.length > 1) p = p.replace(/\/+$/, '');
	p = p.replace(/^\/sites\/\d+(?=\/|$)/, '/sites/[id]').replace(/^\/invite\/[^/]+$/, '/invite/[token]').replace(/^\/reset\/[^/]+$/, '/reset/[token]');
	return p || '/';
}

/** The form action a POST runs, worked out exactly as SvelteKit does (the first query key that starts with "/", else "default"). */
export function actionNameOf(url: URL): string {
	for (const [k] of url.searchParams) if (k.startsWith('/')) return k.slice(1);
	return 'default';
}
