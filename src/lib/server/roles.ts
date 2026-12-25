import { error } from '@sveltejs/kit';
import { actionNameOf, routeOf } from '../routeof';

/**
 * Who may do what. One table, applied to every request in src/hooks.server.ts before any form action or endpoint runs, so a page that
 * forgets to check, or a button that is merely hidden, cannot open a hole.
 *
 *  - owner:  whoever knows ADMIN_PASSWORD (or, without a password, this machine). Everything. Not a database row, so it cannot be locked out.
 *  - admin:  everything, including the team, API keys and connections (Google accounts, Bing, GA4, Tag Manager, Clarity, OpenSEO, CrUX).
 *  - editor: uses the app: syncs, marks actions, runs tests and checks, submits URLs and sitemaps. Not connections, keys, the team or site settings.
 *  - viewer: reads every page; every request that changes something is refused.
 */
export const ROLES = ['owner', 'admin', 'editor', 'viewer'] as const;
export type Role = (typeof ROLES)[number];
export type MemberRole = Exclude<Role, 'owner'>;
export const MEMBER_ROLES: MemberRole[] = ['admin', 'editor', 'viewer'];
const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2, owner: 3 };

export const asMemberRole = (v: unknown): MemberRole | null => (v === 'admin' || v === 'editor' || v === 'viewer' ? v : null);
/** Whether someone with role `have` may do what needs `need`. */
export const hasRole = (have: Role | null | undefined, need: Role): boolean => !!have && Object.hasOwn(RANK, have) && RANK[have] >= RANK[need];

export interface CurrentUser {
	/** null for the owner */
	id: number | null;
	email: string | null;
	name: string;
	role: Role;
	/** the sites this person may see; null = all */
	siteIds: number[] | null;
}
export const OWNER: CurrentUser = Object.freeze({ id: null, email: null, name: 'Owner', role: 'owner', siteIds: null }) as CurrentUser;

export const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', admin: 'Admin', editor: 'Editor', viewer: 'Viewer' };

/** For use inside an action as a second line of defence; the hook has already applied the same rule. */
export function requireRole(locals: App.Locals, need: Role): CurrentUser {
	const u = locals.user;
	if (!u || !hasRole(u.role, need)) error(403, refusalText(need));
	return u;
}

export const canSeeSite = (u: CurrentUser | null | undefined, siteId: number): boolean => !!u && (u.siteIds === null || u.siteIds.includes(siteId));

export function refusalText(need: Role): string {
	return need === 'editor' ? 'Your role is Viewer: you can look at everything but not change anything. Ask an admin for the Editor role.' : 'Only the owner or an admin can do this (team, API keys, connections and site settings).';
}

export { routeOf, actionNameOf } from '../routeof';

const E: Role = 'editor';
const A: Role = 'admin';
/**
 * Every form action in src/routes, by page. tests/team.test.ts reads the route files and fails if an action is missing here, so a new
 * action cannot slip through unclassified; and anything not listed needs admin anyway (fail closed).
 */
export const FORM_ACTIONS: Record<string, Record<string, Role>> = {
	'/': { pin: E, restoreSite: A, deleteRemoved: A, syncAll: E, hideDuplicates: E, toggleHidden: E, purgeRemoved: A, hideOnboarding: A, showOnboarding: A, onboardIndexing: E, onboardBrand: A },
	'/accounts': { refresh: E, verifyToken: A, verifyNow: A, relabel: A, remove: A, addSite: A },
	'/agents': { create: A, permission: A, changes: A, remove: A },
	'/agent': { toggle: A, run: A, approve: E, decline: E, approveAll: E, autoApprove: A },
	'/connect': { ahrefsKey: A, ahrefsRemove: A, ahrefsRefresh: A, mozKeys: A, mozRemove: A, mozRefresh: A, automationDefault: A, automationApply: A, automationRecommended: A, resync: E, bingKey: A, bingRemove: A, ga4Auto: A, gtmAuto: A, clarity: A, manual: A, pick: A, unlink: A, openseo: A, crux: A, cruxRemove: A, openseoRemove: A, setupRun: A, setupTos: A, setupCheck: A, apiCheck: A, openseoCreate: A },
	'/chat': { delete: 'viewer', saveKey: A, removeKey: A },
	'/alerts': { resolve: E, dismiss: E, reopen: E, check: E },
	'/digest': { generate: E, send: E, monthly: E, sendMonthly: E, check: E },
	'/updates': { import: E, add: E, remove: E },
	'/sitemaps': { resubmitAll: E },
	'/oauth/authorize': { allow: A, deny: A },
	'/team': { invite: A, revoke: A, role: A, disable: A, enable: A, remove: A, sites: A, resetLink: A },
	// Everyone signed in may change their own account (each action checks the current password where it matters); the owner has no row to change.
	'/profile': { name: 'viewer', email: 'viewer', password: 'viewer', linkGoogle: 'viewer', unlinkGoogle: 'viewer' },
	'/sites/[id]': { addNote: E, makeTest: E, deleteNote: E, changelogAuto: E },
	'/sites/[id]/actions': { state: E, bulk: E },
	'/actions': { bulk: E },
	'/sites/[id]/alerts': { rule: E, addRule: E, deleteRule: E, webhook: A, emails: A, testWebhook: A, resolve: E, dismiss: E, reopen: E, check: E },
	'/sites/[id]/rank': { add: E, remove: E },
	'/sites/[id]/groups': { saveGroup: E, deleteGroup: E, suggest: E, acceptSuggestions: E, useBrand: A, toggleTrack: E },
	'/sites/[id]/pages': { saveView: E, deleteView: E },
	'/sites/[id]/bing': { refreshLinks: E, pageQueries: 'viewer' },
	'/sites/[id]/clarity': { check: E, plan: E, install: A },
	'/sites/[id]/ai': { addPrompts: E, deletePrompt: E, competitors: E, run: E },
	'/sites/[id]/links': { crawl: E, done: E },
	'/sites/[id]/health': { verifyLinks: E },
	'/sites/[id]/research': { serp: E, gap: E, backlinks: E },
	'/sites/[id]/indexing': { sitemapRefresh: E, sitemapAuto: E, bingAuto: E, watchAdd: E, watchRemove: E, toggle: E, check: E },
	'/sites/[id]/indexnow': { createKey: E, regenerate: A, verify: E, verifyAll: E, auto: E, submit: E, presetRecent: E, presetRemoved: E },
	'/sites/[id]/inspect': { submitSelected: E, addToRequests: E, inspect: E, top: E },
	'/sites/[id]/onpage': { top: E, urls: E, oseoAudit: E },
	'/sites/[id]/request': { build: E, requested: E, dismiss: E, auto: E },
	'/sites/[id]/settings': { save: A, resync: A, removeProperty: A },
	'/sites/[id]/queries': { oseoVolumes: E, saveView: E, deleteView: E, track: E },
	'/sites/[id]/opportunities': { oseoPreview: E, oseoTrack: E },
	'/sites/[id]/analytics': { realtime: 'viewer' },
	'/sites/[id]/tags': { repairPlan: E, repairApply: A, keyEventDiscover: E, keyEventPlan: E, keyEventApply: A, duplicatePlan: E, duplicateApply: A },
	'/sites/[id]/sitemaps': { lastmodCompare: E, check: E, robotsCheck: E, submit: E, delete: A },
	'/sites/[id]/submit': { preset: E, submit: E, sitemapSubmit: E, sitemapResubmit: E, sitemapCheck: E, refreshQuota: E, clearQueue: E, check: E },
	'/sites/[id]/tests': { create: E, remove: E }
};

/** +server endpoints, and the GET endpoints that change something (starting or finishing an account connection). */
export const ENDPOINTS: Record<string, Role> = {
	'POST /logout': 'viewer',
	// Chat acts as the person, with their role and sites (src/lib/server/chat.ts), so anyone signed in may use it.
	'POST /chat/stream': 'viewer',
	'POST /sites/[id]/sync': E,
	'GET /auth/connect': A,
	'GET /auth/callback': A,
	'GET /auth/bing/connect': A,
	'GET /auth/bing/callback': A,
	'GET /auth/openseo/connect': A,
	'GET /auth/openseo/callback': A
};

/**
 * The posts a role may make, for greying out the forms it cannot use: "route action" for form actions and "route *" for POST
 * endpoints. null for a role that may post anything (admin and owner). Unlisted actions need admin, as in requiredRole.
 */
export function allowedPosts(role: Role): string[] | null {
	if (hasRole(role, 'admin')) return null;
	const out: string[] = [];
	for (const [route, actions] of Object.entries(FORM_ACTIONS)) for (const [name, need] of Object.entries(actions)) if (hasRole(role, need)) out.push(`${route} ${name}`);
	for (const [key, need] of Object.entries(ENDPOINTS)) if (key.startsWith('POST ') && hasRole(role, need)) out.push(`${key.slice(5)} *`);
	return out;
}

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);
export const isRead = (method: string) => READS.has(method.toUpperCase());

/** The role a request needs. Reads need any signed-in role; a change not listed above needs admin. */
export function requiredRole(method: string, url: URL): Role {
	const m = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
	const route = routeOf(url.pathname);
	const key = `${m} ${route}`;
	if (Object.hasOwn(ENDPOINTS, key)) return ENDPOINTS[key];
	if (isRead(m)) return 'viewer';
	if (m === 'POST' && Object.hasOwn(FORM_ACTIONS, route)) {
		const actions = FORM_ACTIONS[route];
		const name = actionNameOf(url);
		if (Object.hasOwn(actions, name)) return actions[name];
	}
	return 'admin';
}

/** Pages a person limited to some sites may still open: they show nothing from other sites. Everything else covers every site. */
const SCOPED_READABLE = new Set(['/', '/team', '/updates', '/alerts', '/palette']);
/** Routes a person limited to some sites may also post to: the chat, whose tools only ever see that person's sites, and their own account page. */
const SCOPED_USABLE = new Set(['/chat', '/chat/stream', '/chat/models', '/profile', '/alerts']);

/**
 * Why a request is refused, or null. `not-found` for a site outside the person's scope (it is not even confirmed to exist),
 * `cross-site` for a page or change that spans every site, `role` when the role is too low.
 */
export function accessRefusal(user: CurrentUser, method: string, url: URL): { kind: 'not-found' | 'cross-site' | 'role'; need?: Role } | null {
	if (user.siteIds) {
		const site = /^\/sites\/(\d+)(?:\/|$)/.exec(url.pathname);
		const route = routeOf(url.pathname);
		if (site) {
			if (!user.siteIds.includes(Number(site[1]))) return { kind: 'not-found' };
		} else if (route !== '/logout' && !SCOPED_USABLE.has(route) && !(isRead(method) && SCOPED_READABLE.has(route))) return { kind: 'cross-site' };
	}
	const need = requiredRole(method, url);
	return hasRole(user.role, need) ? null : { kind: 'role', need };
}
