<script lang="ts">
	import { page } from '$app/state';
	import { Bookmark } from '@lucide/svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import { SITE_PRIMARY_TABS, SITE_SOURCE_TABS, SITE_TABS, SITE_TAB_GROUPS } from '$lib/explain';
	import { TAB_ICON, TAB_TONE } from '$lib/icons';
	import { fmtCompact } from '$lib/format';
	import Donut from '$lib/components/viz/Donut.svelte';
	import BarList from '$lib/components/viz/BarList.svelte';
	import Verdict from '$lib/components/Verdict.svelte';

	let { data } = $props();
	const base = $derived(`/sites/${page.params.id}`);
	/** the period to open each tab with: a start date (`from`) when the page has one, the number of days otherwise */
	const pq = $derived(page.url.searchParams.get('from') ? `from=${encodeURIComponent(page.url.searchParams.get('from')!)}` : `days=${page.url.searchParams.get('days') ?? '28'}`);
	/** One line each, short enough for a card (the tab's longer description is its hover text). */
	const SHORT: Record<string, string> = {
		'/quickwins': 'The easiest edits first',
		'/opportunities': 'Searches close to the top, and clicks your titles leave behind',
		'/cannibalization': 'Pages splitting one search',
		'/decay': 'Pages losing clicks over time',
		'/diagnose': 'Why clicks changed, checked in order',
		'/health': 'What you publish, what wins, and broken links',
		'/research': 'Results pages, competitors and backlinks (OpenSEO)',
		'/onpage': 'Titles, descriptions and headings against the searches',
		'/links': 'Internal links to add, with the anchor text',
		'/vitals': 'Speed and stability for real visitors',
		'/tests': 'Did a change work? Before/after against control pages',
		'/trends': 'Searches and pages moving more than noise',
		'/groups': 'Your keyword buckets and page groups',
		'/segments': 'Clicks by device and country',
		'/types': 'Web, image, video, news and Discover',
		'/submit': 'Send new or changed pages to search engines',
		'/request': "Today's short list for Google's Request Indexing",
		'/indexnow': 'Tell Bing and others the moment a page changes',
		'/sitemaps': 'Your sitemaps, as Google reads them',
		'/inspect': "Google's index status for any URL"
	};
	const ROW = new Set<string>([...(SITE_PRIMARY_TABS as readonly string[]), ...(SITE_SOURCE_TABS as readonly string[]), '/settings', '/insights']);
	const sections = $derived(SITE_TAB_GROUPS.map(([caption, paths]) => [caption, (paths as readonly string[]).filter((t) => !ROW.has(t))] as const).filter(([, paths]) => paths.length));
	const labelOf = (t: string) => SITE_TABS.find(([p]) => p === t)?.[1] ?? t;
	const aboutOf = (t: string) => SITE_TABS.find(([p]) => p === t)?.[2] ?? '';
	/** The card's big number and the line under it. */
	function headline(t: string): [string, string] {
		const c = data.byTab[t];
		const what = t === '/quickwins' ? 'low-effort finding' : 'finding';
		if (c?.best) return [`≈ +${fmtCompact(Math.round(c.best))}`, `est. clicks / 28d from the biggest of ${c.findings} ${what}${c.findings === 1 ? '' : 's'}`];
		if (c?.findings) return [String(c.findings), `open ${what}${c.findings === 1 ? '' : 's'}`];
		if (t === '/tests') return [String(data.extra.tests), data.extra.tests === 1 ? 'test' : 'tests'];
		if (t === '/groups') return [String(data.extra.buckets + data.extra.pageGroups), `${data.extra.buckets} bucket${data.extra.buckets === 1 ? '' : 's'} · ${data.extra.pageGroups} page group${data.extra.pageGroups === 1 ? '' : 's'}`];
		return ['', 'Nothing flagged right now'];
	}
	const total = $derived(Object.entries(data.byTab).reduce((a, [t, c]) => (t === '/quickwins' ? a : a + c.findings), 0));
	/** Every report tab on this page (Quick wins re-counts findings from the others, so it is left out of the shares). */
	const allPaths = $derived(sections.flatMap(([, paths]) => paths));
	const counted = $derived(allPaths.filter((t) => t !== '/quickwins' && (data.byTab[t]?.findings ?? 0) > 0).sort((a, b) => data.byTab[b].findings - data.byTab[a].findings));
	const SHARE_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--violet)', 'var(--warn)'];
	const shares = $derived([
		...counted.slice(0, 5).map((t, i) => ({ label: labelOf(t), value: data.byTab[t].findings, color: SHARE_COLORS[i] })),
		...(counted.length > 5 ? [{ label: 'Other reports', value: counted.slice(5).reduce((a, t) => a + data.byTab[t].findings, 0), color: 'var(--muted-foreground)' }] : [])
	]);
	const gains = $derived(allPaths.filter((t) => t !== '/quickwins' && data.byTab[t]?.best).map((t) => ({ label: labelOf(t), value: data.byTab[t].best!, href: `${base}${t}?${pq}`, note: `${data.byTab[t].findings} finding${data.byTab[t].findings === 1 ? '' : 's'}` })));
	const maxBest = $derived(Math.max(1, ...allPaths.map((t) => data.byTab[t]?.best ?? 0)));
	/** The report whose largest finding is worth the most (the top bar of the gains chart). */
	const top = $derived(gains.reduce<(typeof gains)[number] | null>((b, g) => (g.value > (b?.value ?? 0) ? g : b), null));
	const active = (t: string) => !!headline(t)[0] && headline(t)[0] !== '0';
</script>

<PageHeader tab="/insights" title="Insights" lead="Every report for this site on one page, each with its headline number. Numbers come from the open findings on the Actions tab.">
	{#snippet meta()}<span class="text-xs text-muted-foreground">{total} open finding{total === 1 ? '' : 's'}</span>{/snippet}
	<p>A card's big number is the largest click estimate of any one finding on that report, not a sum: findings overlap (one search can sit in two of them), so adding them up would overstate. A report with nothing flagged can still be worth opening; the card then says so.</p>
</PageHeader>

{#if total}
	<Verdict tone="warn">
		<b class="tnum">{total}</b> open finding{total === 1 ? '' : 's'}{#if top}; the biggest single gain is in <a class="underline underline-offset-2 hover:text-foreground" href={top.href}>{top.label}</a>, <span class="tnum">≈ +{fmtCompact(top.value)}</span> clicks / 28d{/if}.
	</Verdict>
{/if}

{#if data.views.length}
	<h3 class="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Saved</h3>
	<div class="card mb-6 divide-y" style="border-color:var(--border)">
		{#each data.views as v (v.id)}
			<a class="flex items-center gap-3 px-4 py-2.5 hover:bg-accent/50" href="{base}{v.tab}?{v.params}&{pq}">
				<span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><Bookmark class="size-3.5" /></span>
				<span class="min-w-0 flex-1"><span class="block truncate text-sm font-medium">{v.name}</span><span class="block text-xs text-muted-foreground">{labelOf(v.tab)} · saved {new Date(v.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}</span></span>
			</a>
		{/each}
	</div>
{/if}

{#if shares.length || gains.length}
	<div class="stagger snap-row relative mb-6 grid grid-cols-1 gap-3 lg:grid-cols-3">
		<section class="card p-4" aria-labelledby="share-h">
			<h2 id="share-h" class="mb-3 text-sm font-medium">Where the findings are</h2>
			{#if shares.length}<Donut size={128} capitalize={false} center={String(total)} sub="findings" parts={shares} />{:else}<p class="text-sm text-muted-foreground">No open findings.</p>{/if}
		</section>
		<section class="card p-4 lg:col-span-2" aria-labelledby="gain-h">
			<div class="mb-3 flex flex-wrap items-baseline gap-x-2"><h2 id="gain-h" class="text-sm font-medium">Biggest single gain per report</h2><span class="text-xs text-muted-foreground">est. clicks / 28d from its largest finding, not a sum</span></div>
			{#if gains.length}<BarList items={gains} limit={6} format={(v) => `≈ +${fmtCompact(v)}`} />{:else}<p class="text-sm text-muted-foreground">No finding has a click estimate yet.</p>{/if}
		</section>
	</div>
{/if}

{#each sections as [caption, paths]}
	{@const on = paths.filter(active)}
	{@const quiet = paths.filter((t) => !active(t))}
	<div class="mb-2 flex items-baseline gap-2"><h3 class="text-xs font-medium tracking-wide text-muted-foreground uppercase">{caption}</h3>{#if on.length}<span class="text-xs text-muted-foreground">{on.length} of {paths.length} with something to look at</span>{/if}</div>
	{#if on.length}
		<div class="stagger mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
			{#each on as t}
				{@const Icon = TAB_ICON[t]}
				{@const [big, line] = headline(t)}
				{@const c = data.byTab[t]}
				<a href="{base}{t}?{pq}" title={aboutOf(t)} class="card group flex flex-col p-4 transition-colors hover:border-foreground/25 hover:bg-accent/30">
					<div class="flex items-center gap-2.5">
						{#if Icon}<span class="ibadge ibadge-sm tone-{TAB_TONE[caption]}" aria-hidden="true"><Icon class="size-3.5" /></span>{/if}
						<span class="truncate text-sm font-medium">{labelOf(t)}</span>
						{#if c?.blocking}<span class="ml-auto"><StatusPill tone="bad">{c.blocking} blocking</StatusPill></span>{/if}
					</div>
					<div class="tnum mt-3 text-2xl font-semibold tracking-tight">{big}</div>
					<div class="text-xs text-muted-foreground">{line}</div>
					{#if c?.best}<div class="mt-2.5 h-1.5 rounded-full bg-muted" aria-hidden="true"><div class="h-full rounded-full" style="width:{Math.max(4, (c.best / maxBest) * 100)}%; background:var(--chart-1)"></div></div>{/if}
				</a>
			{/each}
		</div>
	{/if}
	{#if quiet.length}
		<div class="mb-7 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
			{#each quiet as t}
				{@const Icon = TAB_ICON[t]}
				<a href="{base}{t}?{pq}" title={aboutOf(t)} class="flex items-center gap-2.5 rounded-lg border border-dashed px-3 py-2 transition-colors hover:border-solid hover:bg-card">
					{#if Icon}<span class="ibadge ibadge-sm tone-gray" aria-hidden="true"><Icon class="size-3.5" /></span>{/if}
					<span class="min-w-0"><span class="block truncate text-sm">{labelOf(t)}</span><span class="block truncate text-[11px] text-muted-foreground">{SHORT[t] ?? 'Nothing flagged right now'}</span></span>
				</a>
			{/each}
		</div>
	{:else}<div class="mb-4"></div>{/if}
{/each}
