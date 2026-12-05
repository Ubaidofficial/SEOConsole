<script lang="ts">
	import { toast } from 'svelte-sonner';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import { FileText } from '@lucide/svelte';
	import { fmtInt } from '$lib/format';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	let { data } = $props();
	const b = $derived(data.brief);
	const verdictLabel = { create: 'Create a new page', optimize: 'Optimise the page that ranks', consolidate: 'Consolidate into one page', rework: 'Rework this page' } as const;
	const copyText = $derived(
		b
			? [`Content brief: ${b.query}`, `Verdict: ${verdictLabel[b.verdict]}${b.targetPage ? ` (${b.targetPage})` : ''}`, b.why, '', `H1: ${b.outline.h1}`, ...b.outline.sections.map((s) => `H2: ${s}`), ...(b.outline.faq.length ? ['', 'FAQ:', ...b.outline.faq.map((f) => `- ${f}`)] : []), ...(b.linkFrom.length ? ['', 'Link from:', ...b.linkFrom.map((l) => `- ${l.page}`)] : [])].join('\n')
			: ''
	);
	let copied = $state(false);
</script>

<PageHeader tab="/brief" title="Content brief" icon={FileText} lead="What to write or rewrite for one search, from your own Search Console data. No credits.">
	<p>The verdict says whether a page of yours already ranks for the search (optimise it), several split it (consolidate), or none does (create one). The searches to cover share the target's main words; it is word overlap, not meaning.</p>
</PageHeader>

<form method="GET" class="mb-4 flex flex-wrap gap-2">
	<input class="input pii min-w-0 flex-1" name="q" value={data.q} placeholder="A search, e.g. remote jobs over 100k" aria-label="Search to brief" required />
	{#if data.page}<input type="hidden" name="page" value={data.page} />{/if}
	<button class="btn btn-primary">Make the brief</button>
</form>
{#if data.page}
	<div class="mb-4 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
		<span>For <span class="pii font-medium text-foreground">{data.page.replace(/^https?:\/\/[^/]+/, '') || '/'}</span>{#if data.forPage.length}{data.picked ? ', from its top search. Its others:' : '. Its top searches:'}{:else}: no search shows this page in the last 90 days, so name one.{/if}</span>
		{#each data.forPage as f (f.query)}<a class="chip pii {f.query === data.q ? 'bg-accent' : ''}" href="?q={encodeURIComponent(f.query)}&page={encodeURIComponent(data.page)}" aria-current={f.query === data.q ? 'true' : undefined}>{f.query} <span class="tnum text-muted-foreground">{fmtInt(f.impressions)}</span></a>{/each}
	</div>
{/if}

{#if !b}
	<EmptyState icon={FileText} tone="blue" title="Name a search." text="Or open one on the Queries tab and press Content brief." />
{:else}
	<!-- The brief's own verdict opens the page: what to do with this search, and why (the reasoning already names the page). -->
	<Verdict tone="info"><b class="font-semibold">{verdictLabel[b.verdict]}.</b> <span class="pii">{b.why}</span></Verdict>
	{@const maxImpr = Math.max(1, ...b.related.slice(0, 12).map((r) => r.impressions))}
	<section class="card mb-4 p-4">
		<div class="flex flex-wrap items-center gap-2">
			<h2 class="pii text-lg font-semibold">{b.query}</h2>
			<span class="chip">{verdictLabel[b.verdict]}</span>
			{#if b.branded}<span class="chip">brand search</span>{/if}
			<button class="btn btn-sm ml-auto" onclick={async () => { try { await navigator.clipboard.writeText(copyText); copied = true; setTimeout(() => (copied = false), 1500); } catch { toast.error('The browser blocked copying', { description: 'Select the brief and copy it by hand, or allow clipboard access for this site.' }); } }}>{copied ? 'Copied' : 'Copy brief'}</button>
		</div>
		{#if b.current}<p class="pii mt-1 text-xs text-muted-foreground">Now: title “{b.current.title ?? '–'}”, H1 “{b.current.h1 ?? '–'}”</p>{/if}
		<div class="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
			{#snippet stat(value: string, label: string)}<div class="rounded-lg bg-muted/40 px-3 py-2"><div class="tnum text-lg font-semibold tracking-tight">{value}</div><div class="text-[11px] text-muted-foreground">{label}</div></div>{/snippet}
			{@render stat(fmtInt(b.stats.clicks), 'clicks · 90d')}
			{@render stat(fmtInt(b.stats.impressions), 'impressions · 90d')}
			{@render stat(b.stats.position != null ? String(b.stats.position) : '–', 'position')}
			{@render stat(b.volume?.searchesPerMonth != null ? fmtInt(b.volume.searchesPerMonth) : '–', 'searches a month')}
			{@render stat(b.volume?.difficulty != null ? String(b.volume.difficulty) : '–', 'difficulty')}
			{@render stat(String(b.related.length), 'related searches')}
		</div>
		<p class="mt-2 text-[11px] text-muted-foreground">Last 90 days to {b.window.end}.</p>
	</section>

	<div class="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
		<section class="card p-4">
			<h3 class="mb-2 font-medium">Outline</h3>
			<p class="pii text-sm"><b>H1</b> {b.outline.h1}</p>
			<ul class="pii mt-1 space-y-1 text-sm">{#each b.outline.sections as s}<li><b class="text-muted-foreground">H2</b> {s}</li>{/each}</ul>
			{#if b.outline.faq.length}<p class="mt-3 text-sm font-medium">FAQ</p><ul class="pii list-disc pl-5 text-sm">{#each b.outline.faq as f}<li>{f}</li>{/each}</ul>{/if}
		</section>
		<section class="card p-4">
			<h3 class="mb-2 font-medium">Searches to cover</h3>
			{#if b.related.length}
				<ShowMore items={b.related.slice(0, 12)} limit={8} noun="searches">
					{#snippet children(rows)}
						<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr><th class="th !h-8">Search</th><th class="th !h-8 text-right">Impr.</th><th class="th !h-8 text-right">Pos.</th></tr></thead>
							<tbody>{#each rows as r}<tr><td class="td pii !py-1.5">{r.query}</td><td class="td cellbar !py-1.5 text-right tabular-nums" style="--w:{r.impressions / maxImpr}">{fmtInt(r.impressions)}</td><td class="td !py-1.5 text-right tabular-nums {r.position <= 3 ? 'text-good' : r.position <= 10 ? '' : 'text-muted-foreground'}">{r.position}</td></tr>{/each}</tbody></table></div>
					{/snippet}
				</ShowMore>
			{:else}<p class="text-sm text-muted-foreground">No related searches with enough impressions yet.</p>{/if}
		</section>
		<div class="grid content-start gap-4 md:col-span-2 md:grid-cols-2 lg:col-span-1 lg:grid-cols-1">
			{#if b.pagesRanking.length}
				<section class="card p-4">
					<h3 class="mb-2 font-medium">Your pages shown for it</h3>
					<ul class="pii space-y-1 text-sm">{#each b.pagesRanking.slice(0, 6) as p}<li class="flex gap-2"><span class="min-w-0 flex-1 truncate" title={p.page}>{p.page}</span><span class="shrink-0 tabular-nums text-muted-foreground">pos {p.position} · {fmtInt(p.impressions)} impr.</span></li>{/each}</ul>
				</section>
			{/if}
			<section class="card min-w-0 p-4">
				<h3 class="mb-2 font-medium">Link to it from <span class="tnum text-xs font-normal text-muted-foreground">{b.linkFrom.length || ''}</span></h3>
				{#if b.linkFrom.length}
					<ShowMore items={b.linkFrom} limit={4} noun="pages">
						{#snippet children(rows)}<ul class="pii space-y-2 text-sm">{#each rows as l}<li><span class="block truncate font-medium" title={l.page}>{l.page.replace(/^https?:\/\/[^/]+/, '') || '/'}</span><span class="line-clamp-2 text-xs text-muted-foreground" title={l.sentence}>“{l.sentence}”</span></li>{/each}</ul>{/snippet}
					</ShowMore>
				{:else}<p class="text-sm text-muted-foreground">No crawled page mentions it yet.</p>{/if}
			</section>
		</div>
	</div>
	{#if b.notes.length}<ul class="mt-4 space-y-1 text-xs text-muted-foreground">{#each b.notes as n}<li>• {n}</li>{/each}</ul>{/if}
{/if}
