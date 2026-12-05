<script lang="ts">
	import { enhance } from '$app/forms';
	import { AlarmClock, Check, FileText } from '@lucide/svelte';
	/**
	 * The next step on a findings page, right on the row: Done and Snooze (stored on the Actions list exactly like its own buttons,
	 * so the finding leaves the queue) and a content brief for the search or page. `key` is the finding's Actions key; without one,
	 * only the brief is offered. `status` is the finding's current state, when it has one.
	 */
	let { siteId, key = null, status = null, query = null, page = null }: { siteId: number; key?: string | null; status?: string | null; query?: string | null; page?: string | null } = $props();
	let sent = $state<string | null>(null);
	const brief = $derived(query || page ? `/sites/${siteId}/brief?${new URLSearchParams({ ...(query ? { q: query } : {}), ...(page ? { page } : {}) })}` : null);
</script>

<span class="inline-flex items-center gap-1">
	{#if key}
		{#if sent ?? status}
			<span class="text-xs text-muted-foreground">{(sent ?? status) === 'done' ? 'done' : 'snoozed'}</span>
		{:else}
			<form method="POST" action="/sites/{siteId}/actions?/state" class="inline-flex gap-1" use:enhance={({ submitter }) => { const v = (submitter as HTMLButtonElement | null)?.value ?? 'done'; return async ({ result }) => { if (result.type === 'success') sent = v; }; }}>
				<input type="hidden" name="key" value={key} />
				<button class="btn btn-xs !px-2" name="state" value="done" title="Mark done: it leaves the Actions list, and comes back if still detected in 90 days"><Check class="size-3" /><span class="hidden lg:inline">Done</span></button>
				<button class="btn btn-ghost btn-xs !px-1.5 text-muted-foreground" name="state" value="snoozed" title="Snooze for 30 days" aria-label="Snooze"><AlarmClock class="size-3" /></button>
			</form>
		{/if}
	{/if}
	{#if brief}<a class="btn btn-ghost btn-xs !px-2" href={brief} title="Write a content brief for this"><FileText class="size-3" /><span class="hidden lg:inline">Brief</span></a>{/if}
</span>
