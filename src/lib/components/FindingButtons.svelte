<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { AlarmClock, Check, FileText, Undo2 } from '@lucide/svelte';
	/**
	 * The next step on a findings page, right on the row: Done and Snooze (stored on the Actions list exactly like its own buttons,
	 * so the finding leaves the queue) and a content brief for the search or page. `key` is the finding's Actions key; without one,
	 * only the brief is offered. `status` is the finding's current state, when it has one. `title` names the finding in the
	 * change log and the outcome when the Actions list does not hold it. Done and Snooze can be undone from the row or the toast.
	 */
	let { siteId, key = null, status = null, query = null, page = null, title = null }: { siteId: number; key?: string | null; status?: string | null; query?: string | null; page?: string | null; title?: string | null } = $props();
	/** what this row did since the page loaded: 'open' after an undo */
	let sent = $state<string | null>(null);
	let busy = $state(false);
	const now = $derived(sent ?? status);
	const brief = $derived(query || page ? `/sites/${siteId}/brief?${new URLSearchParams({ ...(query ? { q: query } : {}), ...(page ? { page } : {}) })}` : null);
	const name = $derived(title ?? query ?? page ?? null);

	async function post(state: string): Promise<boolean> {
		const fd = new FormData();
		fd.set('key', key!);
		fd.set('state', state);
		if (name) fd.set('title', name);
		busy = true;
		try {
			const r = await fetch(`/sites/${siteId}/actions?/state`, { method: 'POST', body: fd, headers: { 'x-sveltekit-action': 'true' } });
			const body = (await r.json().catch(() => null)) as { type?: string } | null;
			if (!r.ok || body?.type !== 'success') throw new Error();
			return true;
		} catch {
			toast.error('Could not save that. Try again.');
			return false;
		} finally {
			busy = false;
		}
	}
	async function undo() {
		if (!(await post('open'))) return;
		sent = 'open';
		toast('Back on the Actions list');
		await invalidateAll();
	}
</script>

<span class="inline-flex items-center gap-1">
	{#if key}
		{#if now === 'done' || now === 'snoozed'}
			<span class="text-xs text-muted-foreground">{now === 'done' ? 'done' : 'snoozed'}</span>
			<button type="button" class="btn btn-ghost btn-xs tap !px-1.5" disabled={busy} onclick={undo} title="Undo: put it back on the Actions list" aria-label="Undo {now === 'done' ? 'done' : 'snooze'}"><Undo2 class="size-3" /></button>
		{:else}
			<form
				method="POST"
				action="/sites/{siteId}/actions?/state"
				class="inline-flex gap-1"
				use:enhance={({ submitter }) => {
					const v = (submitter as HTMLButtonElement | null)?.value ?? 'done';
					busy = true;
					return async ({ result }) => {
						busy = false;
						if (result.type !== 'success') return void toast.error('Could not save that. Try again.');
						sent = v;
						toast(v === 'done' ? 'Marked done' : 'Snoozed for 30 days', {
							description: v === 'done' ? 'It leaves the Actions list, and comes back in 90 days if still detected.' : 'It comes back on the Actions list in 30 days.',
							action: { label: 'Undo', onClick: () => void undo() }
						});
						// The page's headline and counts name the open findings: reload them so this one leaves them too.
						await invalidateAll();
					};
				}}
			>
				<input type="hidden" name="key" value={key} />
				{#if name}<input type="hidden" name="title" value={name} />{/if}
				<button class="btn btn-xs !px-2" name="state" value="done" disabled={busy} title="Mark done: it leaves the Actions list, and comes back if still detected in 90 days"><Check class="size-3" /><span class="hidden lg:inline">Done</span></button>
				<button class="btn btn-ghost btn-xs tap !px-1.5 text-muted-foreground" name="state" value="snoozed" disabled={busy} title="Snooze for 30 days" aria-label="Snooze"><AlarmClock class="size-3" /></button>
			</form>
		{/if}
	{/if}
	{#if brief}<a class="btn btn-ghost btn-xs !px-2" href={brief} title="Write a content brief for this"><FileText class="size-3" /><span class="hidden lg:inline">Brief</span></a>{/if}
</span>
