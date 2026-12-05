<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { KeyRound } from '@lucide/svelte';

	/**
	 * Paste the chat provider's API key in the app (admins only), for when editing the server's environment is not practical. The
	 * key is stored encrypted and never shown again; a key in the environment always wins. Posts to the Ask page's actions.
	 */
	let { provider, saved = null }: { provider: { id: string; label: string } | null; saved?: { savedAt: number } | null } = $props();
	let msg = $state<{ ok?: string; error?: string } | null>(null);
	const done = () => async ({ result }: { result: { type: string; data?: Record<string, unknown> } }) => {
		msg = result.type === 'success' ? { ok: String(result.data?.ok ?? 'Saved.') } : { error: String(result.data?.error ?? 'That did not work.') };
		await invalidateAll();
	};
</script>

{#if saved}
	<form method="POST" action="/chat?/removeKey" use:enhance={done} class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
		<KeyRound class="size-3.5" aria-hidden="true" />Using the API key saved in the app on {new Date(saved.savedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}.
		<button class="btn btn-ghost btn-xs">Remove it</button>
	</form>
{:else if provider}
	<form method="POST" action="/chat?/saveKey" use:enhance={done} class="mt-3 flex flex-wrap items-center gap-2">
		<label class="sr-only" for="chat-key">{provider.label} API key</label>
		<input id="chat-key" class="input !h-8 min-w-0 flex-1 text-sm" type="password" name="key" autocomplete="off" spellcheck="false" placeholder="Paste the {provider.label} API key" required />
		<button class="btn btn-primary btn-sm">Save key</button>
	</form>
	<p class="mt-1 text-[11px] text-muted-foreground">Stored encrypted on this server and never shown again. A key in the environment takes priority.</p>
{/if}
{#if msg}<p class="mt-1 text-xs {msg.ok ? 'text-good' : 'text-bad'}" role="status">{msg.ok ?? msg.error}</p>{/if}
