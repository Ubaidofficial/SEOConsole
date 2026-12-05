import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ENDPOINTS, FORM_ACTIONS, ROLES, allowedPosts, hasRole, requiredRole } from '../src/lib/server/roles';
import { postAllowed } from '../src/lib/rolegate';
import { matches, rankItems, typing } from '../src/lib/palette';

const ORIGIN = 'http://localhost';
const concrete = (route: string) => route.replace('[id]', '7');

describe('greying out the forms a role cannot use', () => {
	it('agrees with the server for every form action, endpoint and role', () => {
		for (const role of ROLES) {
			const posts = allowedPosts(role);
			const allowed = posts ? new Set(posts) : null;
			for (const [route, actions] of Object.entries(FORM_ACTIONS)) {
				if (route.includes('[token]')) continue;
				for (const name of Object.keys(actions)) {
					const url = new URL(`${ORIGIN}${concrete(route)}?/${name}`);
					expect(postAllowed(allowed, url), `${role} ${route} ${name}`).toBe(hasRole(role, requiredRole('POST', url)));
				}
				// an action nobody listed needs admin on the server; the page greys it out for everyone below admin too
				const unknown = new URL(`${ORIGIN}${concrete(route)}?/notAnAction`);
				expect(postAllowed(allowed, unknown), `${role} ${route} unknown`).toBe(hasRole(role, 'admin'));
			}
			for (const key of Object.keys(ENDPOINTS).filter((k) => k.startsWith('POST '))) {
				const url = new URL(ORIGIN + concrete(key.slice(5)));
				expect(postAllowed(allowed, url), `${role} ${key}`).toBe(hasRole(role, requiredRole('POST', url)));
			}
		}
	});
	it('a viewer keeps sign-out, the chat and their own account; an editor loses only admin things', () => {
		const viewer = new Set(allowedPosts('viewer'));
		expect(postAllowed(viewer, new URL(`${ORIGIN}/logout`))).toBe(true);
		expect(postAllowed(viewer, new URL(`${ORIGIN}/chat?/delete`))).toBe(true);
		expect(postAllowed(viewer, new URL(`${ORIGIN}/profile?/password`))).toBe(true);
		expect(postAllowed(viewer, new URL(`${ORIGIN}/sites/3/actions?/state`))).toBe(false);
		const editor = new Set(allowedPosts('editor'));
		expect(postAllowed(editor, new URL(`${ORIGIN}/sites/3/actions?/bulk`))).toBe(true);
		expect(postAllowed(editor, new URL(`${ORIGIN}/sites/3/sync`))).toBe(true);
		expect(postAllowed(editor, new URL(`${ORIGIN}/team?/invite`))).toBe(false);
		expect(postAllowed(editor, new URL(`${ORIGIN}/agent?/autoApprove`))).toBe(false);
		expect(allowedPosts('admin')).toBeNull();
		expect(allowedPosts('owner')).toBeNull();
	});
	it('the layout locks forms only from the list the server sends', () => {
		const layout = readFileSync('src/routes/+layout.svelte', 'utf8');
		expect(layout).toMatch(/postAllowed\(allowed, url\)/);
		expect(readFileSync('src/routes/+layout.server.ts', 'utf8')).toMatch(/posts: u \? allowedPosts\(u\.role\) : null/);
	});
});

describe('command palette', () => {
	const item = { group: 'On greenleaf.example', label: 'Quick wins', hint: '' };
	it('matches every word, in any order, ignoring case and accents', () => {
		expect(matches(item, '')).toBe(true);
		expect(matches(item, 'quick')).toBe(true);
		expect(matches(item, 'wins QUICK')).toBe(true);
		expect(matches(item, 'quick green')).toBe(true);
		expect(matches(item, 'quick bing')).toBe(false);
		expect(matches({ group: 'Sites', label: 'café.example' }, 'cafe')).toBe(true);
	});
	it('puts items named by the words first', () => {
		const items = [{ group: 'On greenleaf.example', label: 'Overview' }, { group: 'Sites', label: 'bluebird.example' }, { group: 'Sites', label: 'greenleaf.example' }];
		expect(rankItems(items, 'green').map((i) => i.label)).toEqual(['greenleaf.example', 'Overview']);
		expect(rankItems(items, '').length).toBe(3);
	});
	it('page shortcuts leave typing and modified keys alone', () => {
		const ev = (target: unknown, mods: Partial<KeyboardEvent> = {}) => ({ target, metaKey: false, ctrlKey: false, altKey: false, ...mods }) as unknown as KeyboardEvent;
		expect(typing(ev({ tagName: 'INPUT' }))).toBe(true);
		expect(typing(ev({ tagName: 'TEXTAREA' }))).toBe(true);
		expect(typing(ev({ tagName: 'DIV', isContentEditable: true }))).toBe(true);
		expect(typing(ev({ tagName: 'DIV' }))).toBe(false);
		expect(typing(ev({ tagName: 'DIV' }, { metaKey: true }))).toBe(true);
	});
	it('the Actions and Alerts lists take the row shortcuts', () => {
		for (const f of ['src/routes/actions/+page.svelte', 'src/routes/sites/[id]/actions/+page.svelte', 'src/lib/components/AlertList.svelte']) expect(readFileSync(f, 'utf8'), f).toMatch(/use:listKeys/);
		const row = readFileSync('src/lib/components/ActionRow.svelte', 'utf8');
		for (const k of ['d', 's', 'x', 'o', 'Enter']) expect(row).toContain(`data-key="${k}"`);
	});
});
