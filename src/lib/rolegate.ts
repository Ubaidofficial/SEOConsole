import { actionNameOf, routeOf } from './routeof';

/**
 * Whether a form that posts to `action` is one the signed-in role may use. `allowed` holds "route action" pairs, and "route *" for
 * plain POST endpoints (src/lib/server/roles.ts, allowedPosts); null means every form (owner and admin). Only for greying out
 * buttons: the server applies the same table to every request whatever the page shows.
 */
export function postAllowed(allowed: ReadonlySet<string> | null, action: URL): boolean {
	if (!allowed) return true;
	const route = routeOf(action.pathname);
	return allowed.has(`${route} ${actionNameOf(action)}`) || allowed.has(`${route} *`);
}

/** The tooltip on a greyed-out form. */
export const lockedText = (role: string) => (role === 'viewer' ? 'Your role is Viewer: you can look but not change anything. Ask an admin for the Editor role.' : 'Only the owner or an admin can do this.');
