<script lang="ts">
	import { fmtInt, fmtPct, fmtPos, shortUrl } from '$lib/format';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { Swords } from '@lucide/svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import BarList from '$lib/components/viz/BarList.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import PositionLines from '$lib/components/viz/PositionLines.svelte';
	import { page as pg } from '$app/state';
	import FindingButtons from '$lib/components/FindingButtons.svelte';
	import CsvButton from '$lib/components/CsvButton.svelte';
	/** weekly positions per competing page, fetched the first time a query's history is opened */
	let hist = $state<Record<string, { weeks: string[]; pages: { page: string; positions: (number | null)[] }[] } | 'loading' | 'failed'>>({});
	async function loadHist(q: string, pages: string[]) {
		if (hist[q] && hist[q] !== 'failed') return;
		hist[q] = 'loading';
		const u = new URLSearchParams({ kind: 'split', value: q });
		for (const p of pages.slice(0, 4)) u.append('page', p);
		try {
			const r = await fetch(`/sites/${pg.params.id}/history?${u}`);
			if (!r.ok) throw new Error();
			hist[q] = await r.json();
		} catch {
			// shown in place of "Loading…", with a way to try again
			hist[q] = 'failed';
		}
	}
	/** each competing page keeps one colour within its query: the first three slots, then grey for any others */
	const swatch = (i: number) => (i < 3 ? `var(--chart-${i + 1})` : 'var(--muted-foreground)');
	let { data } = $props();
	let showAll = $state(false);
	const groups = $derived(showAll ? data.groups : data.groups.filter((g) => g.severity === 'high'));
	const high = $derived(data.groups.filter((g) => g.severity === 'high' && !g.state).length);
	/** close-position splits already marked Done or Snoozed: left out of the headline */
	const handled = $derived(data.groups.filter((g) => g.severity === 'high' && g.state).length);
	const maxStake = $derived(Math.max(1, ...groups.map((g) => g.potentialClicks)));
	const stakes = $derived(groups.map((g) => ({ label: g.query, value: g.potentialClicks, pii: g.branded})));
	/** Pages that compete in more than one of the listed searches: one fix (merge, re-point, retitle) can settle several at once. */
	const repeat = $derived.by(() => {
		const n = new Map<string, number>();
		for (const g of groups) for (const p of g.pages) n.set(p.page, (n.get(p.page) ?? 0) + 1);
		return [...n].sort((a, b) => b[1] - a[1]);
	});
	/** The leading page's average share of impressions: near 50% is a coin toss, near 100% means Google has mostly decided. */
	const winShare = $derived(groups.length ? Math.round((groups.reduce((a, g) => a + (g.pages[0]?.share ?? 0), 0) / groups.length) * 100) : 0);
	/** The close-position split with the most clicks at stake: the one to settle first. */
	const worst = $derived(data.groups.filter((g) => g.severity === 'high' && !g.state).reduce<(typeof data.groups)[number] | null>((b, g) => (g.potentialClicks > (b?.potentialClicks ?? -1) ? g : b), null));
	const sum = (k: 'totalClicks' | 'totalImpressions') => groups.reduce((a, g) => a + g[k], 0);
</script>

<PageHeader tab="/cannibalization" title="Cannibalization" lead="Queries where two or more of your pages each hold a real share of impressions.">
	<p>URL variants (www, trailing slash, tracking params) are merged first, so they are not reported as conflicts.</p>
	{#snippet actions()}
		<label class="flex items-center gap-2 text-xs whitespace-nowrap"><input type="checkbox" bind:checked={showAll} /> include lower-severity ({data.groups.length} total)</label>
	{/snippet}
</PageHeader>

{#if worst}
	<Verdict tone="bad" detail={handled ? `${fmtInt(handled)} more already done or snoozed` : ""}>
		<b class="tnum">{fmtInt(high)}</b> search{high === 1 ? '' : 'es'} split between pages close in position; start with “<span class:pii={worst.branded}>{worst.query}</span>”, up to <span class="tnum">~{fmtInt(worst.potentialClicks)}</span> clicks at stake.
	</Verdict>
{:else if handled}
	<Verdict tone="good" text="Every search split between pages close in position is marked done or snoozed." detail="{fmtInt(handled)} search{handled === 1 ? '' : 'es'}; they come back on the Actions list if still detected later." />
{:else if data.groups.length}
	<Verdict tone="good" text="No search is split between pages close in position; in the {fmtInt(data.groups.length)} found, one page already dominates." />
{/if}

{#if groups.length}
	<!-- At a glance: how many searches are split and how badly, which hold the most clicks, and which pages keep turning up. -->
	<div class="stagger snap-row relative mb-4 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
		<section class="card flex items-center gap-4 p-4" aria-labelledby="cn-sev-h">
			<ScoreRing value={winShare} size={76} color="var(--chart-1)" label="{winShare}%" sub="top page" title="On average the leading page gets {winShare}% of a split search's impressions" />
			<div class="min-w-0 flex-1">
				<div class="flex items-baseline gap-2"><h2 id="cn-sev-h" class="text-sm font-medium">{fmtInt(groups.length)} split search{groups.length === 1 ? '' : 'es'}</h2></div>
				<p class="tnum mb-2 text-[11px] text-muted-foreground">{fmtInt(sum('totalClicks'))} clicks · {fmtInt(sum('totalImpressions'))} impr. between them</p>
				<SegBar tall={false} title="Searches by severity" format={(v) => `${v} search${v === 1 ? '' : 'es'}`} parts={[{ label: 'Pages close in position', value: high, color: 'var(--bad)' }, { label: 'One page dominates', value: data.groups.length - high, color: 'var(--warn)' }]} />
				{#if !showAll && data.groups.length > high}<button type="button" class="btn btn-xs mt-2" onclick={() => (showAll = true)}>Show the {data.groups.length - high} lower-severity too</button>{/if}
			</div>
		</section>
		<section class="card p-4" aria-labelledby="cn-stake-h">
			<div class="mb-2.5 flex flex-wrap items-baseline gap-x-2"><h2 id="cn-stake-h" class="text-sm font-medium">Clicks at stake</h2><span class="text-xs text-muted-foreground">up to, per search</span></div>
			<BarList items={stakes} limit={4} color="var(--bad)" format={(v) => `~${fmtInt(v)}`} />
		</section>
		<section class="card p-4 md:col-span-2 lg:col-span-1" aria-labelledby="cn-rep-h">
			<div class="mb-2.5 flex flex-wrap items-baseline gap-x-2"><h2 id="cn-rep-h" class="text-sm font-medium">Pages involved</h2><span class="tnum text-xs text-muted-foreground">{repeat.length} pages, most-shared first</span></div>
			<ul class="space-y-1.5 text-sm">
				{#each repeat.slice(0, 4) as [p, n] (p)}
					<li class="flex items-center gap-2"><a class="pii min-w-0 flex-1 truncate hover:underline" href={p} target="_blank" rel="noreferrer noopener" title={p}>{shortUrl(p)}</a><span class="flex shrink-0 gap-0.5" aria-hidden="true">{#each Array(Math.min(n, 6)) as _}<span class="h-3 w-1.5 rounded-sm" style="background:var(--chart-2)"></span>{/each}</span><span class="tnum shrink-0 text-right text-xs whitespace-nowrap text-muted-foreground">in {n} search{n === 1 ? '' : 'es'}</span></li>
				{/each}
			</ul>
		</section>
	</div>
{/if}

{#if groups.length}
	<div class="mb-2 flex items-center gap-2 text-sm"><b class="tnum">{fmtInt(groups.length)}</b> search{groups.length === 1 ? '' : 'es'}, most clicks at stake first<span class="ml-auto"><CsvButton name="cannibalization" header={['Search', 'Severity', 'Page', 'Share of impressions', 'Position', 'Clicks', 'Impressions', 'Clicks at stake', 'Done or snoozed']} rows={() => groups.flatMap((g) => g.pages.map((x) => [g.query, g.severity === 'high' ? 'pages close in position' : 'one page dominates', x.page, x.share.toFixed(3), x.position.toFixed(1), x.clicks, x.impressions, Math.round(g.potentialClicks), g.state ?? '']))} title="Download the searches listed here, one row per competing page, as CSV" /></span></div>
	<ShowMore items={groups} limit={6} step={2} noun="searches">
		{#snippet children(shown)}
			<div class="stagger grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
				{#each shown as g (g.query)}
					<section class="card p-3.5">
						<div class="flex flex-wrap items-center gap-x-2 gap-y-1">
							<span class="min-w-0 truncate font-medium" class:pii={g.branded} title={g.query}>{g.query}</span>
							<StatusPill tone={g.severity === 'high' ? 'bad' : 'warn'}>{g.severity === 'high' ? 'pages close in position' : 'one page dominates'}</StatusPill>
							<span class="ml-auto"><FindingButtons siteId={Number(pg.params.id)} key={g.key} status={g.state} query={g.query} page={g.pages[0]?.page ?? null} title="{g.pages.length} pages compete for “{g.query}”" /></span>
						</div>
						<div class="mt-1.5 flex items-center gap-2">
							<span class="tnum text-xs text-muted-foreground">{fmtInt(g.totalClicks)} clicks · {fmtInt(g.totalImpressions)} impr.</span>
							<span class="tnum ml-auto shrink-0 text-xs" title="Up to this many clicks at stake">up to <b>~{fmtInt(g.potentialClicks)}</b> at stake</span>
							<span class="hidden h-1.5 w-16 shrink-0 rounded-full bg-muted sm:block" aria-hidden="true"><span class="block h-full rounded-full" style="width:{Math.max(4, (g.potentialClicks / maxStake) * 100)}%; background:var(--bad)"></span></span>
						</div>
						<div class="my-2"><SegBar tall={false} legend={false} title="Share of impressions for “{g.query}”" format={(v) => `${fmtInt(v)} impressions`} parts={g.pages.map((p, i) => ({ label: shortUrl(p.page), value: p.impressions, color: swatch(i) }))} /></div>
						<ul class="space-y-1 text-[13px]">
							{#each g.pages as p, i}
								<li class="flex flex-wrap items-center gap-x-3 gap-y-0.5">
									<span class="flex min-w-0 flex-1 basis-48 items-center gap-1.5">
										<span class="size-2 shrink-0 rounded-full" style="background:{swatch(i)}" aria-hidden="true"></span>
										<a class="pii min-w-0 truncate hover:underline" href={p.page} target="_blank" rel="noreferrer noopener" title={p.page}>{shortUrl(p.page)}</a>
										{#if i === 0}<StatusPill tone="good">winner</StatusPill>{/if}
									</span>
									<span class="tnum ml-auto flex shrink-0 gap-3 text-xs text-muted-foreground">
										<span>{fmtInt(p.clicks)} clk</span><span>{fmtInt(p.impressions)} impr</span><span class="font-medium text-foreground">{fmtPct(p.share, 0)} share</span><span>pos {fmtPos(p.position)}</span>
									</span>
								</li>
							{/each}
						</ul>
						<details class="mt-2 text-xs" ontoggle={(e) => (e.currentTarget as HTMLDetailsElement).open && loadHist(g.query, g.pages.map((p) => p.page))}>
							<summary class="cursor-pointer text-muted-foreground select-none">Position over time, last 16 weeks</summary>
							<div class="mt-2">
								{#if hist[g.query] === 'failed'}<p class="text-bad">Could not load the history. <button type="button" class="underline underline-offset-2" onclick={() => loadHist(g.query, g.pages.map((x) => x.page))}>Try again</button></p>
								{:else if hist[g.query] === 'loading' || !hist[g.query]}<p class="text-muted-foreground">Loading…</p>
								{:else}{@const h = hist[g.query] as { weeks: string[]; pages: { page: string; positions: (number | null)[] }[] }}
									<PositionLines weeks={h.weeks} pages={h.pages} colors={h.pages.map((_, i) => swatch(i))} />
									<p class="mt-1 text-muted-foreground">Lines that keep swapping places mean Google cannot decide which page answers this search; one steady line on top means it has.</p>
								{/if}
							</div>
						</details>
					</section>
				{/each}
			</div>
		{/snippet}
	</ShowMore>
{:else}
	<EmptyState icon={Swords} tone="green" title="No cannibalization at this severity." text="Try “include lower-severity” or a longer period.">
		{#if !showAll && data.groups.length}<button type="button" class="btn btn-primary btn-sm" onclick={() => (showAll = true)}>Include lower-severity</button>{/if}
	</EmptyState>
{/if}
