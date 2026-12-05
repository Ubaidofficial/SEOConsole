<script lang="ts">
	import type { Snapshot } from '@sveltejs/kit';
	import ActionRow from '$lib/components/ActionRow.svelte';
	import { listKeys } from '$lib/listkeys';
	import { flip } from 'svelte/animate';
	import { fade, slide } from 'svelte/transition';
	import { ms } from '$lib/motion';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import { NAMES_TARGETS } from '$lib/actions';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import { ChartLine, ChevronDown, ChevronUp, CircleCheck, FunnelX } from '@lucide/svelte';
	import { TYPE_LABEL } from '$lib/explain';
	import { FAMILIES, familyOf, type Family } from '$lib/actionfamily';
	import { fmtCompact } from '$lib/format';
	import BulkBar from '$lib/components/BulkBar.svelte';
	import CsvButton from '$lib/components/CsvButton.svelte';
	import OutcomesTable from '$lib/components/OutcomesTable.svelte';
	import { pickId } from '$lib/bulk';
	import { SvelteSet } from 'svelte/reactivity';
	let { data } = $props();
	/** Findings ticked for the bulk bar (open list) and for Restore (done or snoozed list), as "siteId:key". */
	const picked = new SvelteSet<string>();
	const pickedHidden = new SvelteSet<string>();
	/** Only ids still in the data: after a refresh, a finding that left the list is no longer counted. */
	const pickedNow = $derived(data.items.map(pickId).filter((id) => picked.has(id)));
	const pickedHiddenNow = $derived(data.hidden.map(pickId).filter((id) => pickedHidden.has(id)));
	const toggle = (set: SvelteSet<string>, id: string, on: boolean) => (on ? set.add(id) : set.delete(id));
	type Item = (typeof data.items)[number];
	let site = $state('all');
	let type = $state('all');
	let family = $state<Family | 'all'>('all');
	let only = $state<'all' | 'blocking' | 'quick'>('all');
	let showAll = $state(false);
	/** The filters come back when you return with Back from a finding's page. */
	export const snapshot: Snapshot<{ site: string; type: string; family: typeof family; only: typeof only; showAll: boolean }> = {
		capture: () => ({ site, type, family, only, showAll }),
		restore: (v) => ((site = v.site), (type = v.type), (family = v.family), (only = v.only), (showAll = v.showAll))
	};
	const count = (f: (a: Item) => boolean) => data.items.filter(f).length;
	const sites = $derived([...new Map([...data.sites.map((x) => [x.id, x.name] as [number, string]), ...data.items.map((a) => [a.siteId, a.site] as [number, string])]).entries()]);
	const types = $derived([...new Set(data.items.map((a) => a.type))]);
	const rows = $derived(
		data.items.filter(
			(a) =>
				(site === 'all' || String(a.siteId) === site) &&
				(type === 'all' || a.type === type) &&
				(family === 'all' || familyOf(a.type)[0] === family) &&
				(only === 'all' || (only === 'blocking' ? a.blocking : a.effort === 'low' && !a.blocking))
		)
	);
	const PAGE = 15;
	const shown = $derived(showAll ? rows : rows.slice(0, PAGE));
	/** One scale for every row's estimate bar: the biggest estimate across all sites. */
	const maxImpact = $derived(Math.max(1, ...data.items.map((a) => a.impact ?? 0)));
	/** Rank of the first row in this list with the same instructions: later ones point to it instead of repeating it. */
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
	/** Each site's share of the list, with how many of its items block it: the biggest to-do list first. */
	const bySite = $derived(
		sites
			.map(([id, name]) => ({ id, name, n: count((a) => a.siteId === id), blocking: count((a) => a.siteId === id && a.blocking) }))
			.sort((x, y) => y.blocking - x.blocking || y.n - x.n)
	);
	const maxSite = $derived(Math.max(1, ...bySite.map((s) => s.n)));
	const clearSites = $derived(bySite.filter((s) => !s.blocking).length);
	const byFamily = $derived(FAMILIES.map((f) => ({ ...f, value: count((a) => familyOf(a.type)[0] === f.key) })).filter((f) => f.value > 0));
	const best = $derived(data.items.reduce<Item | null>((b, a) => ((a.impact ?? 0) > (b?.impact ?? 0) ? a : b), null));
	const filtered = $derived(site !== 'all' || type !== 'all' || only !== 'all' || family !== 'all');
	const allShownPicked = $derived(shown.length > 0 && shown.every((a) => picked.has(pickId(a))));
	const clear = () => ((site = 'all'), (type = 'all'), (only = 'all'), (family = 'all'));
	/** Sites with something blocking, and the first item of the list (already blocking first, then by gain). */
	const blockedSites = $derived(bySite.length - clearSites);
	const first = $derived(data.items[0] ?? null);
</script>

<PageHeader page="/actions" level={1} title="What to do first" lead="What to fix first across all your sites: blocking problems, then the biggest estimated gains.">
	<p>Open a site's <b>Actions</b> tab for its full list and to mark things done. Estimates are model figures from each site's own data, not promises, and larger sites naturally outrank smaller ones.</p>
	{#snippet actions()}<a class="btn btn-sm" href="/updates"><ChartLine class="size-3.5" />Google updates</a>{/snippet}
</PageHeader>
{#if data.items.length === 0}
	<EmptyState icon={CircleCheck} tone="green" title="Nothing to do across your sites right now." text="Or no data has synced yet: the list fills in after each site's first sync." />
{:else}
	{#if first}
		<Verdict tone={blocking ? 'bad' : 'warn'}>
			{#if blocking}<b class="tnum">{blocking}</b> blocking item{blocking === 1 ? '' : 's'} on <b class="tnum">{blockedSites}</b> site{blockedSites === 1 ? '' : 's'}. Start with:{:else}Nothing blocking on any site. Start with:{/if}
			<span class={NAMES_TARGETS.has(first.type) ? 'pii' : ''}>{first.title}</span>, on <span class="pii">{first.site}</span>
		</Verdict>
	{/if}
	<!-- At a glance: how many sites are free of blockers, which sites hold the work, what kind of work and how hard. The sites and kinds filter the list. -->
	<div class="stagger snap-row relative mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
		<section class="card flex items-center gap-4 p-4" aria-label="Overview">
			<ScoreRing value={clearSites} max={bySite.length} size={76} color="var(--good)" label="{clearSites}/{bySite.length}" sub="clear" title="{clearSites} of {bySite.length} sites have nothing blocking" />
			<div class="min-w-0 text-sm">
				<div class="font-medium"><span class="tnum">{data.items.length}</span> to do</div>
				<div class="tnum mt-0.5 text-xs text-muted-foreground">{#if blocking}<b class="text-bad">{blocking} blocking</b>{:else}nothing blocking{/if} · {quick} low effort</div>
				{#if best?.impact}<div class="tnum mt-2 text-xs text-muted-foreground">Biggest: <b class="text-foreground">≈ {fmtCompact(Math.round(best.impact))}</b> clicks / 28d</div>{/if}
			</div>
		</section>
		<section class="card p-4" aria-labelledby="site-h">
			<div class="mb-2 flex items-baseline gap-2"><h2 id="site-h" class="text-sm font-medium">By site</h2><span class="text-xs text-muted-foreground">red: blocking</span></div>
			<ul class="-mx-1">
				{#each bySite.slice(0, 6) as s (s.id)}
					<li>
						<button class="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_4.5rem_2.5rem] items-center gap-2 rounded px-1 py-0.5 text-left text-xs hover:bg-accent {site === String(s.id) ? 'bg-accent font-medium' : ''}" aria-pressed={site === String(s.id)} onclick={() => (site = site === String(s.id) ? 'all' : String(s.id))} title="{s.name}: {s.n} items, {s.blocking} blocking">
							<span class="pii truncate">{s.name}</span>
							<span class="flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
								<span class="h-full" style="width:{(s.blocking / maxSite) * 100}%; background:var(--bad)"></span>
								<span class="h-full" style="width:{((s.n - s.blocking) / maxSite) * 100}%; background:var(--chart-1)"></span>
							</span>
							<span class="tnum text-right text-muted-foreground">{#if s.blocking}<b class="text-bad">{s.blocking}</b>/{/if}{s.n}</span>
						</button>
					</li>
				{/each}
			</ul>
			{#if bySite.length > 6}<p class="mt-1 text-[11px] text-muted-foreground">+{bySite.length - 6} more in the Site menu below</p>{/if}
		</section>
		<section class="card p-4" aria-labelledby="kind-h">
			<div class="mb-2 flex items-baseline gap-2"><h2 id="kind-h" class="text-sm font-medium">By kind</h2><span class="text-xs text-muted-foreground">click to filter</span></div>
			<SegBar tall={false} title="Findings by kind" format={(v) => `${v} finding${v === 1 ? '' : 's'}`} legend={false} parts={byFamily.map((f) => ({ label: f.label, value: f.value, color: f.color }))} />
			<div class="mt-2.5 flex flex-wrap gap-1.5">
				{#each byFamily as f (f.key)}
					<button class="chip gap-1.5 {family === f.key ? 'chip-on' : ''}" aria-pressed={family === f.key} onclick={() => (family = family === f.key ? 'all' : f.key)}><span class="size-2 rounded-full" style="background:{f.color}" aria-hidden="true"></span>{f.label} <span class="tnum text-muted-foreground">{f.value}</span></button>
				{/each}
			</div>
		</section>
		<section class="card p-4" aria-labelledby="effort-h">
			<h2 id="effort-h" class="mb-2 text-sm font-medium">Effort and confidence</h2>
			<div class="space-y-2.5">
				<SegBar tall={false} title="Effort" parts={[{ label: 'Low', value: count((a) => a.effort === 'low'), color: 'var(--good)' }, { label: 'Medium', value: count((a) => a.effort === 'medium'), color: 'var(--warn)' }, { label: 'High', value: count((a) => a.effort === 'high'), color: 'var(--bad)' }]} />
				<SegBar tall={false} title="Confidence" parts={[{ label: 'Sure', value: count((a) => a.confidence === 'high'), color: 'var(--ord-1)' }, { label: 'Likely', value: count((a) => a.confidence === 'medium'), color: 'var(--ord-3)' }, { label: 'Maybe', value: count((a) => a.confidence === 'low'), color: 'var(--ord-4)' }]} />
			</div>
		</section>
	</div>

	<div class="mb-2 flex flex-wrap items-center gap-1.5">
		<input type="checkbox" class="size-4 cursor-pointer" checked={allShownPicked} indeterminate={!allShownPicked && shown.some((a) => picked.has(pickId(a)))} onchange={(e) => shown.forEach((a) => toggle(picked, pickId(a), e.currentTarget.checked))} aria-label="Select all shown" title="Select all shown" />
		<span class="mr-1 text-sm"><b>{shown.length}</b> of <b>{rows.length}</b>{rows.length === data.items.length ? '' : ` (${data.items.length} in all)`}</span>
		<button class="chip {only === 'blocking' ? 'chip-on' : ''}" aria-pressed={only === 'blocking'} onclick={() => (only = only === 'blocking' ? 'all' : 'blocking')} disabled={!blocking} title="Things that stop a site earning or stop you measuring it">Blocking ({blocking})</button>
		<button class="chip {only === 'quick' ? 'chip-on' : ''}" aria-pressed={only === 'quick'} onclick={() => (only = only === 'quick' ? 'all' : 'quick')} disabled={!quick} title="Low-effort items that are not blocking: minutes each">Low effort ({quick})</button>
		{#if sites.length > 1}
			<select class="input pii !h-7 max-w-52 !py-0 text-xs" bind:value={site} aria-label="Site">
				<option value="all">All sites ({data.items.length})</option>
				{#each bySite as s (s.id)}<option value={String(s.id)}>{s.name} ({s.n})</option>{/each}
			</select>
		{/if}
		<select class="input !h-7 max-w-52 !py-0 text-xs" bind:value={type} aria-label="Kind of finding">
			<option value="all">All kinds</option>
			{#each [...types].sort((x, y) => count((a) => a.type === y) - count((a) => a.type === x)) as t}<option value={t}>{TYPE_LABEL[t]} ({count((a) => a.type === t)})</option>{/each}
		</select>
		{#if filtered}<button class="btn btn-ghost btn-xs" onclick={clear}><FunnelX class="size-3" />Clear filters</button>{/if}
		<span class="ml-auto"><CsvButton name="actions" header={['Site', 'Title', 'Kind', 'Clicks at stake', 'Confidence', 'Effort', 'Blocking', 'Why', 'What to do', 'Evidence', 'Link']} rows={() => rows.map((a) => [a.site, a.title, TYPE_LABEL[a.type] ?? a.type, a.impact == null ? '' : Math.round(a.impact), a.confidence, a.effort, a.blocking ? 'yes' : 'no', a.why, a.how, a.evidence.join(' | '), new URL(a.href, location.origin).href])} title="Download the findings these filters show as CSV" /></span><span class="hidden text-xs text-muted-foreground sm:inline">Click a row for what to do</span><span class="hidden text-[11px] text-muted-foreground lg:inline" title="Keyboard: j and k move between rows; d marks Done, s snoozes, x selects, o opens, Enter shows what to do"><kbd class="kbd">j</kbd> <kbd class="kbd">k</kbd> <kbd class="kbd">d</kbd> <kbd class="kbd">s</kbd> <kbd class="kbd">x</kbd></span>
	</div>
	{#if rows.length === 0}
		<EmptyState icon={FunnelX} title="Nothing matches these filters."><button class="btn btn-sm" onclick={clear}>Clear them</button></EmptyState>
	{:else}
		<ol class="card divide-y overflow-hidden" use:listKeys>
			{#each shown as a, i (a.siteId + ':' + a.key)}<li animate:flip={{ duration: ms(260) }} in:fade={{ duration: ms(180) }} out:slide={{ duration: ms(260) }}><ActionRow {a} rank={i + 1} max={maxImpact} sameAs={sameAs[i]} site={a.site} siteHref="/sites/{a.siteId}/actions" picked={picked.has(pickId(a))} onpick={(on) => toggle(picked, pickId(a), on)} /></li>{/each}
		</ol>
		<BulkBar picked={pickedNow} action="?/bulk" onclear={() => picked.clear()} />
		{#if rows.length > PAGE}<button class="btn btn-sm mt-3" onclick={() => (showAll = !showAll)}>{#if showAll}<ChevronUp class="size-3.5" />Show fewer{:else}<ChevronDown class="size-3.5" />Show all {rows.length}{/if}</button>{/if}
	{/if}
{/if}

{#if data.outcomes.length}<OutcomesTable outcomes={data.outcomes} site />{/if}

{#if data.hidden.length}
	<details class="mt-6">
		<summary class="cursor-pointer text-sm font-medium">Done or snoozed ({data.hidden.length})</summary>
		<ol class="card mt-3 divide-y overflow-hidden opacity-80">
			{#each data.hidden as a (pickId(a))}<li out:slide={{ duration: ms(260) }}><ActionRow {a} rank={0} restore site={a.site} siteHref="/sites/{a.siteId}/actions" note="{a.status === 'done' ? 'Done' : 'Snoozed'}; back {new Date(a.until).toLocaleDateString()} if still detected" picked={pickedHidden.has(pickId(a))} onpick={(on) => toggle(pickedHidden, pickId(a), on)} /></li>{/each}
		</ol>
		<BulkBar picked={pickedHiddenNow} action="?/bulk" restore onclear={() => pickedHidden.clear()} />
	</details>
{/if}
