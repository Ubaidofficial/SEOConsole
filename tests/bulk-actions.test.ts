import { beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../src/lib/server/db';
import { ensureDemoAccounts } from '../src/lib/server/accounts';
import { syncSite } from '../src/lib/server/sync';
import { DemoClient } from '../src/lib/server/demo';
import { getSite } from '../src/lib/server/clients';
import { actionsFor, actionStates, parsePicked, portfolioView, setActionStates, BULK_MAX } from '../src/lib/server/actions';
import { bulkMessage, pickId } from '../src/lib/bulk';
import { requiredRole } from '../src/lib/server/roles';

beforeAll(async () => {
	process.env.DEMO_MODE = '1';
	process.env.SCHEDULER = '0';
	globalThis.__openSiteConsoleDb = openDb(':memory:');
	await ensureDemoAccounts();
	const client = new DemoClient('demo-a');
	let guard = 0;
	await syncSite(1, { client, backfillChunkDays: 120 });
	while (!getSite(1)!.backfill_done && guard++ < 12) await syncSite(1, { client, backfillChunkDays: 120 });
}, 180_000);

describe('bulk Done / Snooze / Restore', () => {
	it('reads "siteId:key" pairs, keeping colons inside a key and dropping anything malformed', () => {
		expect(parsePicked(['1:page:https://x.example/a', 'x:1', ':k', '2:q'])).toEqual([{ siteId: 1, key: 'page:https://x.example/a' }, { siteId: 2, key: 'q' }]);
		expect(parsePicked(Array.from({ length: BULK_MAX + 5 }, (_, i) => `1:k${i}`))).toHaveLength(BULK_MAX);
	});

	it('marks every ticked finding, skips sites outside the scope or unknown, and restores them all', () => {
		const items = actionsFor(getSite(1)!).slice(0, 3).map((a) => ({ siteId: 1, key: a.key }));
		expect(items.length).toBe(3);
		expect(setActionStates([...items, { siteId: 999, key: 'x' }], 'done')).toBe(3);
		for (const it of items) expect(actionStates(1).get(it.key)?.state).toBe('done');
		const v = portfolioView(100);
		expect(v.hidden.filter((h) => items.some((it) => it.key === h.key)).map((h) => h.status)).toEqual(['done', 'done', 'done']);
		expect(v.open.some((a) => items.some((it) => it.key === a.key))).toBe(false);
		expect(setActionStates(items, 'open', [2])).toBe(0); // a person limited to another site changes nothing
		expect(setActionStates(items, 'open')).toBe(3);
		expect(items.every((it) => !actionStates(1).has(it.key))).toBe(true);
	});

	it('needs an editor, on the site page and across sites', () => {
		expect(requiredRole('POST', new URL('http://x/actions?/bulk'))).toBe('editor');
		expect(requiredRole('POST', new URL('http://x/sites/1/actions?/bulk'))).toBe('editor');
	});

	it('says what happened', () => {
		expect(bulkMessage(2, 'snoozed')).toBe('Snoozed 2 findings for 30 days.');
		expect(bulkMessage(0, 'done')).toMatch(/Nothing was changed/);
		expect(pickId({ siteId: 3, key: 'a:b' })).toBe('3:a:b');
	});
});

import { QUICK_FIX } from '../src/lib/actionfix';
import { FORM_ACTIONS } from '../src/lib/server/roles';
import { hiddenStates, setActionState } from '../src/lib/server/actions';

describe('one-click fixes and finding buttons', () => {
	it('every quick fix on an Actions row posts to a form action that exists and an editor may use', () => {
		for (const [type, f] of Object.entries(QUICK_FIX)) {
			const route = `/sites/[id]/${f!.path}`;
			expect(FORM_ACTIONS[route]?.[f!.action], `${type} → ${route}?/${f!.action}`).toBe('editor');
		}
	});

	it('a findings page sees which of its rows are done or snoozed', () => {
		setActionState(1, 'decay:https://x.example/a', 'snoozed');
		setActionState(1, 'cannibal:shoes', 'done');
		const h = hiddenStates(1);
		expect(h.get('decay:https://x.example/a')).toBe('snoozed');
		expect(h.get('cannibal:shoes')).toBe('done');
		setActionState(1, 'cannibal:shoes', 'open');
		expect(hiddenStates(1).has('cannibal:shoes')).toBe(false);
	});
});
