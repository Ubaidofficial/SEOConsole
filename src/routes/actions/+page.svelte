<script lang="ts">
	import ActionCard from '$lib/components/ActionCard.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import { ChartLine, CircleCheck, FunnelX } from '@lucide/svelte';
	import { TYPE_LABEL } from '$lib/explain';
	let { data } = $props();
	let site = $state('all');
	let type = $state('all');
	let only = $state<'all' | 'blocking' | 'quick'>('all');
	let showAll = $state(false);
	const sites = $derived([...new Map(data.items.map((a) => [a.siteId, a.site])).entries()]);
	const types = $derived([...new Set(data.items.map((a) => a.type))]);
	const count = (f: (a: (typeof data.items)[number]) => boolean) => data.items.filter(f).length;
	const rows = $derived(
		data.items.filter((a) => (site === 'all' || String(a.siteId) === site) && (type === 'all' || a.type === type) && (only === 'all' || (only === 'blocking' ? a.blocking : a.effort === 'low' && !a.blocking)))
	);
	const shown = $derived(showAll ? rows : rows.slice(0, 10));
	/** Rank of the first card in this list with the same instructions: later ones point to it instead of repeating it. */
	const sameAs = $derived.by(() => {
		const first = new Map<string, number>();
		return shown.map((a, i) => {
			const at = first.get(a.how);
			if (at == null) first.set(a.how, i + 1);
			return at ?? null;
		});
	});
	const blocking = $derived(count((a) => a.blocking));
	const quick = $derived(count((a) => a.effort === 'low' && !a.blocking));
</script>

<PageHeader page="/actions" level={1} title="What to do first" lead="What to fix first across all your sites: blocking problems, then the biggest estimated gains.">
	<p>Open a site's <b>Actions</b> tab for its full list and to mark things done. Estimates are model figures from each site's own data, not promises, and larger sites naturally outrank smaller ones.</p>
	{#snippet actions()}<a class="btn btn-sm" href="/updates"><ChartLine class="size-3.5" />Google updates</a>{/snippet}
</PageHeader>
{#if data.items.length === 0}
	<EmptyState icon={CircleCheck} tone="green" title="Nothing to do across your sites right now." text="Or no data has synced yet: the list fills in after each site's first sync." />
{:else}
	<div class="card mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 p-3">
		<div class="seg" role="group" aria-label="Show">
			<button class="seg-item {only === 'all' ? 'seg-on' : ''}" aria-pressed={only === 'all'} onclick={() => (only = 'all')}>All ({data.items.length})</button>
			<button class="seg-item {only === 'blocking' ? 'seg-on' : ''}" aria-pressed={only === 'blocking'} onclick={() => (only = 'blocking')} disabled={!blocking} title="Things that stop a site earning or stop you measuring it">Blocking ({blocking})</button>
			<button class="seg-item {only === 'quick' ? 'seg-on' : ''}" aria-pressed={only === 'quick'} onclick={() => (only = 'quick')} disabled={!quick} title="Low-effort items that are not blocking">Quick SEO wins ({quick})</button>
		</div>
		{#if sites.length > 1}
			<select class="input pii max-w-64" bind:value={site} aria-label="Site">
				<option value="all">All sites</option>
				{#each sites as [id, name]}<option value={String(id)}>{name} ({count((a) => a.siteId === id)})</option>{/each}
			</select>
		{/if}
		<select class="input max-w-64" bind:value={type} aria-label="Kind of finding">
			<option value="all">All kinds</option>
			{#each types as t}<option value={t}>{TYPE_LABEL[t]} ({count((a) => a.type === t)})</option>{/each}
		</select>
		{#if site !== 'all' || type !== 'all' || only !== 'all'}<button class="btn btn-ghost btn-xs" onclick={() => ((site = 'all'), (type = 'all'), (only = 'all'))}>Clear filters</button>{/if}
	</div>
	<p class="mb-3 text-sm"><b>{shown.length}</b> of <b>{rows.length}</b> shown {#if blocking && only !== 'blocking'}· <StatusPill tone="bad">{blocking} blocking</StatusPill>{/if}</p>
	{#if rows.length === 0}
		<EmptyState icon={FunnelX} title="Nothing matches these filters.">
			<button class="btn btn-sm" onclick={() => ((site = 'all'), (type = 'all'), (only = 'all'))}>Clear them</button>
		</EmptyState>
	{:else}
		<div class="stagger space-y-3">
			{#each shown as a, i (a.siteId + ':' + a.key)}<ActionCard {a} rank={i + 1} sameAs={sameAs[i]} site={a.site} siteHref="/sites/{a.siteId}/actions" />{/each}
		</div>
		{#if rows.length > 10}<button class="btn mt-3" onclick={() => (showAll = !showAll)}>{showAll ? 'Show fewer' : `Show all ${rows.length}`}</button>{/if}
	{/if}
{/if}
