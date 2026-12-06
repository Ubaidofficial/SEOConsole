<script lang="ts">
	import InfoTip from '$lib/components/InfoTip.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import { FileText, Shapes, Sparkles, RefreshCw, Globe, Image, Video, Newspaper, Compass, Rss } from '@lucide/svelte';
	import type { Icon } from '$lib/icons';
	import AreaSpark from '$lib/components/AreaSpark.svelte';
	import Delta from '$lib/components/Delta.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	import { trendOf as clicksTrendOf } from '$lib/alerts';
	import DataTable from '$lib/components/DataTable.svelte';
	import Donut from '$lib/components/viz/Donut.svelte';
	import { trendOf } from '$lib/trend';
	import { fmtInt, fmtPct, fmtPos } from '$lib/format';
	import { TYPE_HINT, TYPE_LABEL, appearanceLabel } from '$lib/searchTypes';

	let { data } = $props();
	const active = $derived(data.types.filter((t) => t.has));
	const empty = $derived(data.types.filter((t) => !t.has));
	const maxAppearClicks = $derived(Math.max(1, ...data.appearance.rows.map((r) => r.clicks)));
	const pageTypes = $derived(active.filter((t) => t.type !== 'web' && data.typePages.types[t.type]?.rows.length));
	const COLOR: Record<string, string> = { web: 'var(--chart-1)', image: 'var(--chart-2)', video: 'var(--chart-3)', news: 'var(--violet)', discover: 'var(--warn)', googleNews: 'var(--ord-3)' };
	const ICON: Record<string, Icon> = { web: Globe, image: Image, video: Video, news: Newspaper, discover: Compass, googleNews: Rss };
	/**
	 * The opening sentence: the biggest search type by share of clicks, and the type whose clicks fell most among those falling by
	 * the dashboard's Declining rule (clicksTrendOf, from alerts.ts: beyond noise and 5% or more; the previous figure is recovered from the change).
	 */
	const biggest = $derived(active.reduce<(typeof active)[number] | null>((b, t) => (!b || t.clicks > b.clicks ? t : b), null));
	const trendOfType = (t: (typeof active)[number]) => (t.clicksDelta == null || t.clicksDelta <= -1 ? null : clicksTrendOf({ comparable: true, now: { clicks: t.clicks }, prev: { clicks: t.clicks / (1 + t.clicksDelta) } }));
	const fallen = $derived(active.filter((t) => trendOfType(t) === 'declining').sort((a, b) => (a.clicksDelta ?? 0) - (b.clicksDelta ?? 0))[0] ?? null);
	let pick = $state<string | null>(null);
	/** The search type whose pages are shown: the one picked, else the biggest. */
	const shownType = $derived(pageTypes.find((t) => t.type === pick) ?? pageTypes[0]);
</script>

<PageHeader tab="/types" title="Search types" lead="Google reports each kind of search separately; the numbers are not added up.">
	<p>Google reports each kind of search separately. The Clicks, Impressions, CTR and Position cards on Overview are <b>Web</b> only, which is also what Search Console shows by default; the other types add to your reach but are not in those totals.</p>
</PageHeader>

{#if !data.typesPulled}
	<EmptyState icon={RefreshCw} tone="blue" title="Search types are fetched on the next sync of this site." text="Press Sync (top right) to fetch them now." />
{:else}
	{#if biggest && biggest.clicks}
		<Verdict tone={fallen ? 'warn' : 'info'}>{TYPE_LABEL[biggest.type]} brings {fmtPct(biggest.share, 0)} of clicks{#if fallen}; {TYPE_LABEL[fallen.type]} is falling <Delta value={fallen.clicksDelta} />{:else if active.some((t) => trendOfType(t))}; no search type is falling beyond noise{/if}.</Verdict>
	{/if}
	<div class="stagger snap-row grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
		{#if active.length}
			<section class="card p-4" aria-labelledby="share-h">
				<h2 id="share-h" class="mb-3 text-sm font-medium">Share of clicks</h2>
				<Donut size={104} capitalize={false} center={String(active.length)} sub={active.length === 1 ? 'type' : 'types'} parts={active.map((t) => ({ label: TYPE_LABEL[t.type], value: t.clicks, color: COLOR[t.type] ?? 'var(--muted-foreground)', note: fmtInt(t.clicks) }))} />
				<p class="mt-3 text-[11px] text-muted-foreground">Of all clicks across search types.</p>
			</section>
		{/if}
		{#each active as t (t.type)}
			{@const G = ICON[t.type] ?? Shapes}
			<div class="card flex flex-col p-4">
				<div class="flex items-start justify-between gap-3">
					<div class="min-w-0">
						<div class="flex items-center gap-2 font-semibold tracking-tight"><span class="size-2.5 shrink-0 rounded-sm" style="background:{COLOR[t.type]}" aria-hidden="true"></span><G class="size-3.5 text-muted-foreground" aria-hidden="true" />{TYPE_LABEL[t.type]}</div>
						<div class="truncate text-xs text-muted-foreground" title={TYPE_HINT[t.type]}>{TYPE_HINT[t.type]}</div>
					</div>
					<Delta value={t.clicksDelta} why="Needs 10+ clicks in the previous period" />
				</div>
				<div class="tnum mt-2 text-2xl font-semibold tracking-tight"><CountUp value={t.clicks} format={fmtInt} /> <span class="text-xs font-normal text-muted-foreground">clicks</span></div>
				<AreaSpark values={t.spark} trend={trendOf(t.clicksDelta, t.spark)} height={48} class="mt-2" />
				<div class="tnum mt-2 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
					<span>Impr. <b class="font-medium text-foreground">{fmtInt(t.impressions)}</b></span>
					<span>CTR <b class="font-medium text-foreground">{fmtPct(t.ctr)}</b></span>
					<span>Pos. <b class="font-medium text-foreground">{fmtPos(t.position)}</b></span>
				</div>
				<div class="mt-auto pt-2.5">
					<div class="h-1.5 overflow-hidden rounded-full bg-muted"><div class="h-full rounded-full" style="width:{Math.max(1, t.share * 100)}%; background:{COLOR[t.type] ?? 'var(--muted-foreground)'}"></div></div>
					<div class="mt-1 text-[11px] text-muted-foreground">{fmtPct(t.share, 0)} of all clicks across search types</div>
				</div>
			</div>
		{/each}
		{#if empty.length}
			<section class="card p-4" aria-labelledby="none-h">
				<h2 id="none-h" class="mb-2 text-sm font-medium">No traffic this period</h2>
				<ul class="grid grid-cols-2 gap-1.5">
					{#each empty as t (t.type)}
						{@const G = ICON[t.type] ?? Shapes}
						<li class="flex min-w-0 items-center gap-2 rounded-lg border border-dashed px-2 py-1.5 text-sm" title={TYPE_HINT[t.type]}><span class="ibadge ibadge-sm tone-gray" aria-hidden="true"><G class="size-3.5" /></span><span class="truncate">{TYPE_LABEL[t.type]}</span></li>
					{/each}
				</ul>
				<p class="mt-2.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground">
					<span class="sr-only">No traffic in this period from: {empty.map((t) => TYPE_LABEL[t.type]).join(', ')}.</span>
					Expected one of these? <InfoTip label="Missing traffic" text="If you expect Discover, News or Image traffic and it is missing here, check that this property receives it in Search Console itself." />
				</p>
			</section>
		{/if}
	</div>

	{#if active.some((t) => t.type !== 'web')}
		<section class="mt-6" aria-labelledby="bytype-h">
			<div class="mb-1 flex flex-wrap items-center gap-2">
				<h3 id="bytype-h" class="flex items-center gap-2 text-base font-semibold"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><FileText class="size-3.5" /></span>Pages by search type</h3>
				{#if pageTypes.length > 1}
					<div class="flex flex-wrap gap-1.5 sm:ml-auto" role="group" aria-label="Search type">
						{#each pageTypes as t (t.type)}
							<button class="chip gap-1.5 {shownType?.type === t.type ? 'chip-on' : ''}" aria-pressed={shownType?.type === t.type} onclick={() => (pick = t.type)}><span class="size-2 rounded-full" style="background:{COLOR[t.type]}" aria-hidden="true"></span>{TYPE_LABEL[t.type]} <span class="tnum text-muted-foreground">{data.typePages.types[t.type]?.rows.length}</span></button>
						{/each}
					</div>
				{/if}
			</div>
			{#if !data.pageWindows}
				<EmptyState compact icon={Shapes} title="Pages per search type are kept for the 7d, 28d, 3m, 6m and 16m periods." text="Pick one of those periods to see them." />
			{:else if !pageTypes.length}
				<EmptyState compact icon={RefreshCw} title="Which pages earn this traffic is read once a day." text="It appears after the next sync." />
			{:else if shownType}
				{@const t = shownType}
				{@const tp = data.typePages.types[t.type]!}
				<p class="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground">The articles behind each type · {data.days} days ending {data.typePages.endsOn} <InfoTip label="Tip" text="A Discover rise or drop is usually a few pages: sort by Δ to find them." /></p>
				{#if pageTypes.length === 1}<h4 class="mb-1 text-sm font-medium">{TYPE_LABEL[t.type]}</h4>{/if}
				{#key t.type}
					<DataTable
						rows={tp.rows}
						cols={[
							{ key: 'page', label: 'Page', type: 'link', href: (r) => r.page },
							{ key: 'clicks', label: 'Clicks', type: 'int', bar: true },
							...(tp.hasPrev ? [{ key: 'clicksDelta', label: 'Δ clicks', title: 'Against the same number of days just before. Empty for a page with fewer than 5 clicks then.', type: 'delta' as const }, { key: 'prevClicks', label: 'Before', type: 'int' as const }] : []),
							{ key: 'impressions', label: 'Impressions', type: 'int' },
							{ key: 'ctr', label: 'CTR', type: 'pct' },
							...(t.type === 'discover' ? [] : [{ key: 'position', label: 'Position', type: 'pos' as const }])
						]}
						sortKey="clicks"
						pageSize={6}
					/>
				{/key}
			{/if}
		</section>
	{/if}

	<section class="mt-6" aria-labelledby="appear-h">
		<h3 id="appear-h" class="mb-1 flex items-center gap-2 text-base font-semibold"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><Sparkles class="size-3.5" /></span>Search appearance</h3>
		<p class="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
			Rich results, snippets and similar · {data.appearance.pulledOn ? `${data.days} days ending ${data.appearance.endsOn}` : 'selected period'} <InfoTip label="About search appearance" text="Google reports this on its own: it cannot be split by query, page or country." />
		</p>
		{#if data.appearance.rows.length}
			<div class="card overflow-x-auto">
				<table class="w-full text-sm">
					<thead><tr><th class="th">Appearance</th><th class="th text-right">Clicks</th><th class="th text-right">Impressions</th><th class="th text-right">CTR</th><th class="th text-right">Position</th></tr></thead>
					<tbody>
						{#each data.appearance.rows as r (r.appearance)}
							<tr>
								<td class="td" title={r.appearance}>{appearanceLabel(r.appearance)}</td>
								<td class="td tnum cellbar text-right" style="--w:{r.clicks / maxAppearClicks}">{fmtInt(r.clicks)}</td>
								<td class="td tnum text-right">{fmtInt(r.impressions)}</td>
								<td class="td tnum text-right">{fmtPct(r.impressions ? r.clicks / r.impressions : 0)}</td>
								<td class="td tnum text-right">{fmtPos(r.position)}</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<div class="flex items-center gap-2.5 rounded-lg border border-dashed px-3 py-2.5">
				<span class="ibadge ibadge-sm tone-gray" aria-hidden="true"><Sparkles class="size-3.5" /></span>
				<span class="min-w-0"><span class="block text-sm font-medium">No search-appearance data for this window.</span><span class="block text-xs text-muted-foreground">Google only lists appearances where your pages were shown with a special treatment.</span></span>
			</div>
		{/if}
	</section>
{/if}
