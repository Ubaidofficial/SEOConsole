import { beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { db, openDb } from '../src/lib/server/db';
import { createApiKey } from '../src/lib/server/apikeys';
import { actions as agents } from '../src/routes/agents/+page.server';
import { actions as accounts } from '../src/routes/accounts/+page.server';

/** The third page sweep's last part: every button says it is working and what happened, and the keyboard reaches everything. */
beforeEach(() => {
	process.env.SCHEDULER = '0';
	globalThis.__openSiteConsoleDb = openDb(':memory:');
});

const post = (fields: Record<string, string>) => {
	const body = new FormData();
	for (const [k, v] of Object.entries(fields)) body.set(k, v);
	return { request: new Request('http://x/', { method: 'POST', body }) } as never;
};

describe('Agents and Accounts say what they did', () => {
	it('changing or removing a key answers with a message', async () => {
		const { id } = createApiKey('ci', null);
		expect(await agents.permission!(post({ id: String(id), level: 'submit' }))).toEqual({ ok: 'Key updated: changes allowed.' });
		expect(await agents.changes!(post({ id: String(id), on: '0' }))).toEqual({ ok: 'Key updated: read-only.' });
		expect(await agents.remove!(post({ id: String(id) }))).toEqual({ ok: 'Key removed: anything using it stops working now.' });
		const gone = (await agents.permission!(post({ id: String(id), level: 'read' }))) as { status: number; data: { error: string } };
		expect(gone.status).toBe(404);
		expect(gone.data.error).toMatch(/no longer exists/);
	});
	it('renaming and removing an account answers with a message', async () => {
		db().prepare("INSERT INTO accounts (id, google_sub, email, created_at) VALUES (5, 'sub5', 'b@example.com', 0)").run();
		expect(await accounts.relabel!(post({ id: '5', label: 'Agency' }))).toEqual({ ok: 'Renamed to “Agency”.' });
		expect(await accounts.relabel!(post({ id: '5', label: '' }))).toEqual({ ok: 'Name cleared: the account shows its email again.' });
		expect(await accounts.remove!(post({ id: '5', confirm: 'yes' }))).toEqual({ ok: 'Account removed.' });
	});
});

describe('page wiring', () => {
	const src = (p: string) => readFileSync(p, 'utf8');
	it('Inspect cannot send twice and shows its result next to the buttons', () => {
		const s = src('src/routes/sites/[id]/inspect/+page.svelte');
		expect(s).toMatch(/if \(sending\) return cancel\(\)/);
		expect(s).toMatch(/bind:this=\{resultEl\} aria-live="polite"/);
	});
	it('slow buttons show they are working', () => {
		expect(src('src/lib/busy.ts')).toMatch(/classList\.add\('is-busy'\)/);
		expect(src('src/app.css')).toMatch(/\.btn\.is-busy > svg:first-child/);
		expect(src('src/routes/sites/[id]/indexing/+page.svelte').match(/use:enhance=\{busy\}/g)).toHaveLength(3);
		expect(src('src/routes/sites/[id]/sitemaps/+page.svelte').match(/use:enhance=\{sending\}/g)).toHaveLength(4);
		expect(src('src/routes/sites/[id]/tests/+page.svelte')).toMatch(/action="\?\/create" use:enhance=\{busy\}/);
		expect(src('src/routes/sites/[id]/health/+page.svelte')).toMatch(/action="\?\/verifyLinks" use:enhance=\{busy\}/);
	});
	it('a result is shown once, by the toast', () => {
		for (const f of ['src/routes/digest/+page.svelte', 'src/routes/updates/+page.svelte', 'src/routes/agent/+page.svelte', 'src/routes/accounts/+page.svelte', 'src/routes/sites/[id]/sitemaps/+page.svelte']) expect(src(f)).not.toMatch(/\{#if form\?\.ok\}/);
	});
	it('failures are said out loud', () => {
		expect(src('src/routes/sites/[id]/onpage/+page.server.ts')).toMatch(/Only the first 25 of the/);
		expect(src('src/routes/sites/[id]/brief/+page.svelte')).toMatch(/toast\.error\('The browser blocked copying'/);
		expect(src('src/routes/sites/[id]/cannibalization/+page.svelte')).toMatch(/hist\[g\.query\] === 'failed'/);
		expect(src('src/routes/agent/+page.svelte')).toMatch(/busy === 'approve' \? 'Running…'/);
	});
	it('the keyboard reaches table rows, chat delete and the dropdowns', () => {
		const t = src('src/lib/components/DataTable.svelte');
		expect(t).toMatch(/tabindex=\{onRowClick \? 0 : undefined\}/);
		expect(t).toMatch(/e\.key !== 'Enter' && e\.key !== ' '/);
		expect(src('src/routes/chat/+page.svelte')).toMatch(/group-focus-within:w-auto/);
		for (const f of ['src/routes/+layout.svelte', 'src/routes/sites/[id]/+layout.svelte']) {
			const s = src(f);
			expect(s).toMatch(/<details use:menuKeys/);
			expect(s).not.toMatch(/role="menu/);
		}
		const m = src('src/lib/menukeys.ts');
		expect(m).toMatch(/summary\?\.focus\(\)/);
		expect(m).toMatch(/'ArrowDown', 'ArrowUp', 'Home', 'End'/);
	});
	it('icon-only buttons get a finger-sized hit area', () => {
		expect(src('src/routes/connect/+page.svelte')).toMatch(/<button class="tap text-muted-foreground hover:text-\[color:var\(--bad\)\]"/);
		expect(src('src/routes/sites/[id]/rank/+page.svelte')).toMatch(/<button class="tap /);
		expect(src('src/routes/sites/[id]/indexing/+page.svelte')).toMatch(/<button class="tap /);
		expect(src('src/lib/components/SavedViews.svelte')).toMatch(/<button class="tap /);
		expect(src('src/lib/components/GetStarted.svelte')).toMatch(/class="tap ml-auto/);
	});
});
