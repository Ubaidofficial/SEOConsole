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
	import { CircleCheck, FunnelX, ScanSearch, Plug, ChevronDown, ChevronUp } from '@lucide/svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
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
	const pickedNow = $derived(data.open.map(pickId).filter((id) => picked.has(id)));
	const pickedHiddenNow = $derived(data.hidden.map(pickId).filter((id) => pickedHidden.has(id)));
	const toggle = (set: SvelteSet<string>, id: string, on: boolean) => (on ? set.add(id) : set.delete(id));
	let type = $state('all');
	let family = $state<Family | 'all'>('all');
	let only = $state<'all' | 'blocking' | 'quick'>('all');
	let showAll = $state(false);
	/** The filters come back when you return with Back from a finding's page. */
	export const snapshot: Snapshot<{ type: string; family: typeof family; only: typeof only; showAll: boolean }> = {
		capture: () => ({ type, family, only, showAll }),
		restore: (v) => ((type = v.type), (family = v.family), (only = v.only), (showAll = v.showAll))
	};
	const types = $derived([...new Set(data.open.map((a) => a.type))]);
	const count = (f: (a: (typeof data.open)[number]) => boolean) => data.open.filter(f).length;
	const rows = $derived(data.open.filter((a) => (type === 'all' || a.type === type) && (family === 'all' || familyOf(a.type)[0] === family) && (only === 'all' || (only === 'blocking' ? a.blocking : a.effort === 'low' && !a.blocking))));
	const PAGE = 15;
	const shown = $derived(showAll ? rows : rows.slice(0, PAGE));
	/** One scale for every row's estimate bar: the biggest estimate in the whole queue. */
	const maxImpact = $derived(Math.max(1, ...data.open.map((a) => a.impact ?? 0)));
	const done = $derived(data.hidden.filter((a) => a.status === 'done').length);
	const snoozed = $derived(data.hidden.length - done);
	const byFamily = $derived(FAMILIES.map((f) => ({ ...f, value: count((a) => familyOf(a.type)[0] === f.key) })).filter((f) => f.value > 0));
	const best = $derived(data.open.reduce<(typeof data.open)[number] | null>((b, a) => ((a.impact ?? 0) > (b?.impact ?? 0) ? a : b), null));
	const clear = () => ((type = 'all'), (only = 'all'), (family = 'all'));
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
	/** The list is already in the order to do it (blocking first, then by weighted gain): the verdict names its first item. */
	const first = $derived(data.open[0] ?? null);
	const allShownPicked = $derived(shown.length > 0 && shown.every((a) => picked.has(pickId(a))));
</script>

<PageHeader tab="/actions" title="Actions" lead="Everything found for this site, in the order to do it: blocking items first, then by estimated gain.">
	<p><b>Blocking</b> items stop the site earning or stop you measuring it. The rest are ranked by estimated clicks per 28 days weighted by confidence. The estimates come from this site's own click-through curve and history; they are model figures, not promises, and are <b>not added up</b> because findings overlap (one page can be a CTR gap and a decay at once).</p>
</PageHeader>

{#if data.open.length === 0}
	<EmptyState icon={CircleCheck} tone="green" title="Nothing to do right now." text="Either the site is healthy, or there is not enough data yet. Connect GA4 and Tag Manager, read the sitemaps and run the on-page check to widen what is looked at.">
		<a class="btn btn-primary btn-sm" href="/sites/{data.site.id}/onpage"><ScanSearch class="size-3.5" />Run the on-page check</a>
		<a class="btn btn-sm" href="/connect"><Plug class="size-3.5" />Connect GA4 and Tag Manager</a>
	</EmptyState>
{:else}
	{#if first}
		<Verdict tone={blocking ? 'bad' : 'warn'}>
			{#if blocking}<b class="tnum">{blocking}</b> blocking item{blocking === 1 ? '' : 's'} to fix first. Start with:{:else}Nothing blocking. Start with:{/if}
			<span class={NAMES_TARGETS.has(first.type) ? 'pii' : ''}>{first.title}</span>{#if !blocking && first.impact}{' '}<span class="tnum whitespace-nowrap">(≈ {fmtCompact(Math.round(first.impact))} clicks / 28d)</span>{/if}
		</Verdict>
	{/if}
	<!-- At a glance: how far through the list you are, what kind of work it is, and how hard. Each part filters the list below. -->
	<div class="stagger snap-row relative mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
		<section class="card flex items-center gap-4 p-4" aria-label="Progress">
			<ScoreRing value={done} max={done + data.open.length} size={76} color="var(--good)" count={data.open.length} sub="open" title="{done} done of {done + data.open.length} findings" />
			<div class="min-w-0 text-sm">
				<div class="font-medium">To do</div>
				<div class="tnum mt-0.5 text-xs text-muted-foreground"><b class="text-foreground">{done}</b> done · {snoozed} snoozed{#if blocking} · <b class="text-bad">{blocking} blocking</b>{/if}</div>
				{#if best?.impact}<div class="tnum mt-2 text-xs text-muted-foreground">Biggest: <b class="text-foreground">≈ {fmtCompact(Math.round(best.impact))}</b> clicks / 28d</div>{/if}
			</div>
		</section>
		<section class="card p-4 sm:col-span-2" aria-labelledby="kind-h">
			<div class="mb-2 flex items-baseline gap-2"><h2 id="kind-h" class="text-sm font-medium">By kind</h2><span class="text-xs text-muted-foreground">click one to show only it</span></div>
			<SegBar title="Open findings by kind" format={(v) => `${v} finding${v === 1 ? '' : 's'}`} legend={false} parts={byFamily.map((f) => ({ label: f.label, value: f.value, color: f.color }))} />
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
		<span class="mr-1 text-sm"><b>{rows.length}</b> {rows.length === data.open.length ? 'open' : `of ${data.open.length}`}</span>
		<button class="chip {only === 'blocking' ? 'chip-on' : ''}" onclick={() => (only = only === 'blocking' ? 'all' : 'blocking')} disabled={!blocking}>Blocking ({blocking})</button>
		<button class="chip {only === 'quick' ? 'chip-on' : ''}" onclick={() => (only = only === 'quick' ? 'all' : 'quick')} disabled={!quick} title="Low-effort items that are not blocking: minutes each">Low effort ({quick})</button>
		{#if types.length > 1}
			<label class="ml-1 flex items-center gap-1.5 text-xs text-muted-foreground">Kind
				<select class="input !h-7 !py-0 text-xs" bind:value={type}>
					<option value="all">All kinds ({data.open.length})</option>
					{#each [...types].sort((x, y) => count((a) => a.type === y) - count((a) => a.type === x)) as t}<option value={t}>{TYPE_LABEL[t]} ({count((a) => a.type === t)})</option>{/each}
				</select>
			</label>
		{/if}
		{#if type !== 'all' || only !== 'all' || family !== 'all'}<button class="btn btn-ghost btn-xs" onclick={clear}><FunnelX class="size-3" />Clear</button>{/if}
		<span class="ml-auto"><CsvButton name="actions" header={['Title', 'Kind', 'Clicks at stake', 'Confidence', 'Effort', 'Blocking', 'Why', 'What to do', 'Evidence', 'Link']} rows={() => rows.map((a) => [a.title, TYPE_LABEL[a.type] ?? a.type, a.impact == null ? '' : Math.round(a.impact), a.confidence, a.effort, a.blocking ? 'yes' : 'no', a.why, a.how, a.evidence.join(' | '), new URL(a.href, location.origin).href])} title="Download the findings these filters show as CSV" /></span><span class="hidden text-xs text-muted-foreground sm:inline">Click a row for what to do</span><span class="hidden text-[11px] text-muted-foreground lg:inline" title="Keyboard: j and k move between rows; d marks Done, s snoozes, x selects, o opens, Enter shows what to do"><kbd class="kbd">j</kbd> <kbd class="kbd">k</kbd> <kbd class="kbd">d</kbd> <kbd class="kbd">s</kbd> <kbd class="kbd">x</kbd></span>
	</div>
	{#if rows.length === 0}<EmptyState icon={FunnelX} title="Nothing matches these filters."><button class="btn btn-sm" onclick={clear}><FunnelX class="size-3.5" />Clear them</button></EmptyState>
	{:else}
		<ol class="card divide-y overflow-hidden" use:listKeys>
			{#each shown as a, i (a.key)}<li animate:flip={{ duration: ms(260) }} in:fade={{ duration: ms(180) }} out:slide={{ duration: ms(260) }}><ActionRow {a} rank={i + 1} max={maxImpact} sameAs={sameAs[i]} picked={picked.has(pickId(a))} onpick={(on) => toggle(picked, pickId(a), on)} /></li>{/each}
		</ol>
		<BulkBar picked={pickedNow} action="?/bulk" onclear={() => picked.clear()} />
	{/if}
	{#if rows.length > PAGE}<button class="btn btn-sm mt-3" onclick={() => (showAll = !showAll)}>{#if showAll}<ChevronUp class="size-3.5" />Show fewer{:else}<ChevronDown class="size-3.5" />Show all {rows.length}{/if}</button>{/if}
{/if}

{#if data.outcomes.length}<OutcomesTable outcomes={data.outcomes} />{/if}

{#if data.hidden.length}
	<details class="mt-6">
		<summary class="cursor-pointer text-sm font-medium">Done or snoozed ({data.hidden.length})</summary>
		<ol class="card mt-3 divide-y overflow-hidden opacity-80">
			{#each data.hidden as a (a.key)}<li animate:flip={{ duration: ms(260) }} in:fade={{ duration: ms(180) }} out:slide={{ duration: ms(260) }}><ActionRow {a} rank={0} max={maxImpact} restore note="{a.status === 'done' ? 'Done' : 'Snoozed'}; back {new Date(a.until).toLocaleDateString()} if still detected" picked={pickedHidden.has(pickId(a))} onpick={(on) => toggle(pickedHidden, pickId(a), on)} /></li>{/each}
		</ol>
		<BulkBar picked={pickedHiddenNow} action="?/bulk" restore onclear={() => pickedHidden.clear()} />
	</details>
{/if}
