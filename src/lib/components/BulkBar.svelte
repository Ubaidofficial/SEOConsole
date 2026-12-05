<script lang="ts">
	import { enhance } from '$app/forms';
	import { AlarmClock, Check, RotateCcw, X } from '@lucide/svelte';
	/**
	 * The bar that appears while findings are ticked: Done and Snooze (or Restore, for the done-or-snoozed list) for all of them in one
	 * request. It stays at the bottom of the screen while the list scrolls. `onclear` empties the selection, also after a success.
	 */
	let { picked, action, restore = false, onclear }: { picked: string[]; action: string; restore?: boolean; onclear: () => void } = $props();
	let busy = $state(false);
</script>

{#if picked.length}
	<div class="pointer-events-none sticky bottom-3 z-20 mt-3 flex justify-center" role="region" aria-label="Bulk actions">
		<form
			method="POST"
			{action}
			class="card pointer-events-auto flex flex-wrap items-center gap-2 px-3 py-2 shadow-lg"
			use:enhance={() => {
				busy = true;
				return async ({ result, update }) => {
					busy = false;
					if (result.type === 'success') onclear();
					await update();
				};
			}}
		>
			{#each picked as p (p)}<input type="hidden" name="item" value={p} />{/each}
			<span class="text-sm"><b class="tnum">{picked.length}</b> selected</span>
			{#if restore}
				<button class="btn btn-sm" name="state" value="open" disabled={busy}><RotateCcw class="size-3.5" />Restore</button>
			{:else}
				<button class="btn btn-primary btn-sm" name="state" value="done" disabled={busy}><Check class="size-3.5" />Done</button>
				<button class="btn btn-sm" name="state" value="snoozed" disabled={busy}><AlarmClock class="size-3.5" />Snooze 30 days</button>
			{/if}
			<button type="button" class="btn btn-ghost btn-sm" onclick={onclear} disabled={busy}><X class="size-3.5" />Clear</button>
		</form>
	</div>
{/if}
