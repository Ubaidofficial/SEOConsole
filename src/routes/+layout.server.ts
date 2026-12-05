import type { LayoutServerLoad } from './$types';
import { config } from '$lib/server/config';
import { db } from '$lib/server/db';
import { queueDepth } from '$lib/server/jobs';
import { ROLE_LABEL, allowedPosts } from '$lib/server/roles';
import { openAlertCount } from '$lib/server/alerts';

export const load: LayoutServerLoad = ({ locals, url }) => {
	// Read so SvelteKit runs this again on every page change: otherwise the "lost access" banner and the queue count keep the values
	// from the first page load, and an account that loses access while a tab is open is never announced. Two small counts.
	void url?.pathname;
	// Before sign-in the login page gets nothing about the installation (account counts, queue depth, whether Google is set up).
	if (config.hasPassword && !locals.authed) return { demo: false, readOnly: false, hasPassword: true, authed: false, user: null, posts: null, accounts: 0, revoked: 0, googleConfigured: false, queue: { waiting: 0, active: 0 }, alerts: { open: 0, problems: 0 } };
	const u = locals.user;
	const accounts = (db().prepare('SELECT COUNT(*) n FROM accounts').get() as { n: number }).n;
	const revoked = (db().prepare("SELECT COUNT(*) n FROM accounts WHERE status = 'revoked'").get() as { n: number }).n;
	return {
		demo: config.demo,
		readOnly: config.readOnly,
		hasPassword: config.hasPassword,
		authed: locals.authed,
		/** Who is signed in, for the header and for leaving out links a role or a site limit cannot use (the server refuses them anyway). */
		user: u ? { name: u.name, email: u.email, role: u.role, roleLabel: ROLE_LABEL[u.role], scoped: u.siteIds !== null } : null,
		/** The forms this role may post (null: all), so the page can grey out the rest instead of letting them fail. */
		posts: u ? allowedPosts(u.role) : null,
		accounts,
		revoked,
		googleConfigured: !!(config.googleClientId && config.googleClientSecret),
		queue: queueDepth(),
		/** open alerts on the sites this person may see, for the header badge */
		alerts: u ? openAlertCount(u.siteIds) : { open: 0, problems: 0 }
	};
};
