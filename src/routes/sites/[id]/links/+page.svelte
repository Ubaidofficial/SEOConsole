<script lang="ts">
	import InfoTip from '$lib/components/InfoTip.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import FindingButtons from '$lib/components/FindingButtons.svelte';
	import CsvButton from '$lib/components/CsvButton.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import BarList from '$lib/components/viz/BarList.svelte';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { Copy, Check, Undo2, Network, LoaderCircle, Unlink, Link, Eye, FileText } from '@lucide/svelte';
	import { page as pg } from '$app/state';
	import { ago, fmtInt, shortUrl } from '$lib/format';
	let { data, form } = $props();

	const running = $derived(data.crawl?.status === 'running');
	$effect(() => {
		if (!running) return;
		const t = setInterval(() => invalidateAll(), 2500);
		return () => clearInterval(t);
	});
	const path = (u: string) => {
		try {
			const x = new URL(u);
			return (x.pathname || '/') + x.search;
		} catch {
			return u;
		}
	};
	const copy = (text: string, what: string) => navigator.clipboard?.writeText(text).then(() => toast.success(`${what} copied`), () => toast.error('Could not copy'));
	/** The sentence split around the anchor, so the words to link stand out. */
	const parts = (snippet: string, anchor: string) => {
		const i = snippet.indexOf(anchor);
		return i < 0 ? [snippet, '', ''] : [snippet.slice(0, i), anchor, snippet.slice(i + anchor.length)];
	};
	const maxOrphanImpr = $derived(Math.max(1, ...data.orphans.map((o) => o.impressions)));
	const tiles = $derived([
		{ l: 'Pages crawled', v: data.summary.pagesCrawled, n: data.summary.pagesFailed ? `${fmtInt(data.summary.pagesFailed)} could not be read` : '', href: '' },
		{ l: 'Internal links found', v: data.summary.linksFound, n: 'same-site links on the crawled pages', href: '' },
		{ l: 'Pages nothing links to', v: data.summary.orphans, n: 'pages with impressions, no link in', href: data.orphans.length ? '#orphans' : '' }
	]);
	const maxPrize = $derived(Math.max(1, ...data.groups.map((g) => g.prize)));
	/** The page to link to with the most clicks at stake (the top bar of the chart below). */
	const topPrize = $derived(data.groups.reduce<(typeof data.groups)[number] | null>((b, g) => (g.prize > (b?.prize ?? -1) ? g : b), null));
	const prizes = $derived(data.groups.map((g) => ({ label: path(g.target), value: g.prize, note: `${g.rows.length} to link from`, pii: true })));
</script>

<PageHeader tab="/links" title="Internal links" lead="Which of your pages should link to a page that is close to ranking better, and with which words.">
	<p>The crawl fetches up to {data.maxPages} pages that Search Console showed in the last 90 days (most impressions first), four at a time, from this site only, and reads the main text and the links of each. It runs weekly, or when you press Crawl now. Free, with no credits.</p>
	<p>Targets are pages with searches at positions 4 to 20, ordered by the extra clicks reaching position 3 would bring on this site's own click curve (the same estimate as Opportunities). For each, the crawled pages that mention one of its searches (whole words, any case; the exact phrase first, or all its main words close together) and do not link to it yet are listed, best first: the prize, how exact the mention is, and the linking page's own clicks and impressions.</p>
	<p>The anchor is the words exactly as the page writes them. A link helps Google find a page and understand it; it does not guarantee the prize. JavaScript is not run, so a page that builds its text in the browser reads as empty.</p>
	{#snippet meta()}
		{#if running}<StatusPill tone="info" pulse>Crawling up to {data.maxPages} pages…</StatusPill>
		{:else if data.crawl?.error}<StatusPill tone="bad" title={data.crawl.error}>last crawl failed</StatusPill>
		{:else if data.crawl?.finishedAt}<span class="text-xs text-muted-foreground">Crawled {ago(data.crawl.finishedAt)}</span>
		{:else}<StatusPill tone="muted">Not crawled yet</StatusPill>{/if}
	{/snippet}
	{#snippet actions()}
		<form method="POST" action="?/crawl" use:enhance><button class="btn btn-primary btn-sm" disabled={running}>{#if running}<LoaderCircle class="size-3.5 animate-spin" />Crawling…{:else}<Network class="size-3.5" />Crawl now{/if}</button></form>
	{/snippet}
</PageHeader>

{#if form?.error}<p class="mb-3 text-sm text-bad">{form.error}</p>{/if}
{#if data.crawl?.error && !running}<p class="mb-3 text-xs text-bad">{data.crawl.error}</p>{/if}
{#if data.crawl?.finishedAt || data.summary.pagesCrawled}
	{#if topPrize}
		<Verdict tone="warn">
			<b class="tnum">{fmtInt(data.summary.suggestions)}</b> link{data.summary.suggestions === 1 ? '' : 's'} to add; the biggest prize is a link to <span class="pii">{path(topPrize.target)}</span>, <span class="tnum">≈ {fmtInt(Math.round(topPrize.prize))}</span> clicks at stake.
		</Verdict>
	{:else if data.summary.orphans}
		<Verdict tone="warn" text="No links to add, but {fmtInt(data.summary.orphans)} page{data.summary.orphans === 1 ? '' : 's'} with impressions have no link in." />
	{:else if data.summary.pagesCrawled}
		<Verdict tone="good" text="No links to add: pages that mention a nearby search already link to it." />
	{/if}
	<!-- At a glance: how much of the shortlist has a page to link from, which targets are worth most, and what the crawl saw. -->
	<div class="stagger snap-row relative mb-4 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
		<section class="card flex items-center gap-4 p-4" aria-labelledby="ln-cov-h">
			<ScoreRing value={data.groups.length} max={Math.max(1, data.summary.targets)} size={76} color="var(--good)" label="{data.groups.length}/{data.summary.targets}" sub="pages" title="{fmtInt(data.summary.suggestions)} suggestions for {fmtInt(data.groups.length)} of {fmtInt(data.summary.targets)} pages close to ranking better" />
			<div class="min-w-0 text-sm">
				<h2 id="ln-cov-h" class="font-medium"><span class="tnum">{fmtInt(data.summary.suggestions)}</span> suggestions</h2>
				<div class="tnum mt-0.5 text-xs text-muted-foreground">for <b class="text-foreground">{fmtInt(data.groups.length)}</b> of {fmtInt(data.summary.targets)} pages close to ranking better</div>
				{#if data.done.length}<div class="tnum mt-1 text-xs text-muted-foreground">{fmtInt(data.done.length)} marked done</div>{/if}
			</div>
		</section>
		<section class="card p-4 md:col-span-2" aria-labelledby="ln-prize-h">
			<div class="mb-2.5 flex flex-wrap items-baseline gap-x-2"><h2 id="ln-prize-h" class="text-sm font-medium">Clicks at stake per page to link to</h2><span class="text-xs text-muted-foreground">≈ / {data.days}d at position 3</span></div>
			{#if prizes.length}<BarList items={prizes} limit={4} format={(v) => `≈ ${fmtInt(Math.round(v))}`} />{:else}<p class="text-sm text-muted-foreground">No suggestions yet.</p>{/if}
		</section>
		<section class="card p-4" aria-labelledby="ln-crawl-h">
			<h2 id="ln-crawl-h" class="mb-2 text-sm font-medium">The crawl</h2>
			<dl class="tnum grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-sm">
				{#each tiles as t}<dt class="min-w-0 text-muted-foreground" title={t.n}>{t.l}{#if t.n}<span class="block truncate text-[11px]">{t.n}</span>{/if}</dt><dd class="text-right font-semibold">{#if t.href}<a class="hover:underline" href={t.href}>{fmtInt(t.v)}</a>{:else}{fmtInt(t.v)}{/if}</dd>{/each}
			</dl>
		</section>
	</div>
{/if}

{#if data.groups.length}
	<div class="mb-2 flex items-center gap-2 text-sm"><b>{fmtInt(data.groups.length)}</b> pages to link to, best suggestion first<span class="ml-auto hidden text-xs text-muted-foreground sm:inline">Copy the anchor, add the link, press Done</span><CsvButton name="internal-links" header={['Link to', 'Link from', 'Anchor text', 'Search', 'Target position', 'Clicks at stake', 'Sentence']} rows={() => data.groups.flatMap((g) => g.rows.map((s) => [s.target, s.source, s.anchor, s.query, s.position.toFixed(1), Math.round(s.prize), s.snippet]))} title="Download every suggestion as CSV" /></div>
	<ShowMore items={data.groups} limit={4} step={1} noun="pages to link to">
	{#snippet children(groups)}
	<div class="stagger grid grid-cols-1 items-start gap-3 xl:grid-cols-2">
		{#each groups as g (g.target)}
			<section class="card p-4">
				<div class="flex flex-wrap items-center gap-2">
					<h3 class="pii min-w-0 truncate text-sm font-medium" title={g.target}>Link to <a class="hover:underline" href={g.target} target="_blank" rel="noreferrer noopener">{path(g.target)}</a></h3>
					<span class="chip ml-auto" title="Estimated extra clicks per {data.days} days if this page reached position 3 for its best search. A link alone will not do that.">≈ {fmtInt(Math.round(g.prize))} clicks at stake</span>
				</div>
				<div class="mt-2 flex items-center gap-2"><div class="h-1.5 flex-1 rounded-full bg-muted" aria-hidden="true"><div class="h-full rounded-full" style="width:{Math.max(3, (g.prize / maxPrize) * 100)}%; background:var(--chart-1)"></div></div><span class="shrink-0 text-xs text-muted-foreground">{g.rows.length} page{g.rows.length === 1 ? '' : 's'} to link from</span></div>
				<ShowMore items={g.rows} limit={2} step={1} noun="pages to link from">
				{#snippet children(rows)}
				<ul class="mt-2 divide-y">
					{#each rows as s (s.key)}
						{@const [before, hit, after] = parts(s.snippet, s.anchor)}
						<li class="py-2.5">
							<div class="flex items-start gap-2">
								<div class="pii min-w-0 flex-1 text-sm">
									<div class="flex items-center gap-1"><span class="shrink-0 text-[11px] text-muted-foreground">From</span><a class="truncate hover:underline" href={s.source} target="_blank" rel="noreferrer noopener" title={s.source}>{path(s.source)}</a><button class="tap shrink-0 text-muted-foreground hover:text-foreground" title="Copy the page URL" aria-label="Copy the page URL" onclick={() => copy(s.source, 'URL')}><Copy class="size-3.5" /></button></div>
									<div class="tnum mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground" title="The search, position and clicks at stake are the linked-to page's; the page you link from had {fmtInt(s.sourceClicks)} clicks and {fmtInt(s.sourceImpressions)} impressions this period">{#if s.query.toLowerCase() !== s.anchor.toLowerCase()}<span class="pill pill-info max-w-full truncate" title="The search the target page is close to ranking better for">“{s.query}”</span>{/if}<span>target at pos {s.position.toFixed(1)}</span><span>≈ {fmtInt(Math.round(s.prize))} clicks at stake</span><span>· this page {fmtInt(s.sourceClicks)} clicks</span></div>
								</div>
								<form method="POST" action="?/done" use:enhance class="shrink-0"><input type="hidden" name="key" value={s.key} /><button class="btn btn-xs !px-2.5" title="Hide it: the link is in place (the next crawl will see it too)"><Check class="size-3" />Done</button></form>
							</div>
							<div class="pii mt-1.5 text-xs leading-relaxed">
								<div class="mb-1 flex flex-wrap items-center gap-1.5"><span class="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">{s.anchor}</span><button class="btn !h-6 !px-2 text-[11px]" onclick={() => copy(s.anchor, 'Anchor text')}><Copy class="size-3" />Copy</button>{#if s.match === 'words'}<span class="text-muted-foreground" title="All the main words of the search, close together but not as one phrase">words, not the exact phrase</span>{/if}</div>
								<span class="text-muted-foreground">{before}<b class="text-foreground underline decoration-[color:var(--link)] decoration-2 underline-offset-2">{hit}</b>{after}</span>
							</div>
						</li>
					{/each}
				</ul>
				{/snippet}
				</ShowMore>
			</section>
		{/each}
	</div>
	{/snippet}
	</ShowMore>
{:else if data.summary.pagesCrawled}
	<EmptyState icon={Link} tone="green" title="No suggestions" text="None of the crawled pages mentions the searches of pages at positions 4 to 20 without already linking to them." />
{:else if !running}
	<EmptyState icon={Network} tone="amber" title="Nothing crawled yet." text="Press “Crawl now” to read up to {data.maxPages} of your pages.">
		<form method="POST" action="?/crawl" use:enhance><button class="btn btn-primary btn-sm"><Network class="size-3.5" />Crawl now</button></form>
	</EmptyState>
{/if}

{#if data.onActions.length}
	<details class="card mt-4 p-4 text-sm">
		<summary class="cursor-pointer select-none font-medium">Done or snoozed on the Actions list ({data.onActions.length})</summary>
		<p class="mt-1 text-xs text-muted-foreground">Pages whose link suggestions were marked done or snoozed as one finding. Undo puts them back here and on Actions.</p>
		<ul class="mt-2 space-y-1">
			{#each data.onActions as g (g.key)}
				<li class="flex flex-wrap items-center gap-2 text-xs"><span class="pii min-w-0 flex-1 truncate">{path(g.target)} <span class="text-muted-foreground">· {g.count} to link from</span></span><FindingButtons siteId={Number(pg.params.id)} key={g.key} status={g.state} title="Link to {path(g.target)}" /></li>
			{/each}
		</ul>
	</details>
{/if}

{#if data.done.length}
	<details class="card mt-4 p-4 text-sm">
		<summary class="cursor-pointer select-none font-medium">Marked done ({data.done.length})</summary>
		<p class="mt-1 text-xs text-muted-foreground">The next crawl drops a suggestion for good once it sees the link.</p>
		<ul class="mt-2 space-y-1">
			{#each data.done as s (s.key)}
				<li class="flex flex-wrap items-center gap-2 text-xs"><span class="pii min-w-0 flex-1 truncate">{path(s.source)} → {path(s.target)}: “{s.anchor}”</span><form method="POST" action="?/done" use:enhance><input type="hidden" name="key" value={s.key} /><input type="hidden" name="undo" value="1" /><button class="btn !h-6 !px-2 text-[11px]"><Undo2 class="size-3" />Undo</button></form></li>
			{/each}
		</ul>
	</details>
{/if}

{#if data.orphans.length}
	<section id="orphans" class="card mt-4 scroll-mt-20 p-4">
		<h3 class="flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-amber" aria-hidden="true"><Unlink class="size-3.5" /></span>Pages nothing links to</h3>
		<p class="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">Shown in Google, but none of the {fmtInt(data.summary.pagesCrawled)} crawled pages links to them <InfoTip label="What to do" text="Link to them from a related page, or check they are meant to exist." /></p>
		<ShowMore items={data.orphans} limit={10} noun="pages">
		{#snippet children(rows)}
		<div class="mt-3 overflow-x-auto">
			<table class="w-full text-sm">
				<thead><tr><th class="th">Page</th><th class="th text-right">Impressions</th><th class="th text-right">Clicks</th><th class="th">Crawled</th><th class="th relative"><span class="sr-only">Actions</span></th></tr></thead>
				<tbody>
					{#each rows as o (o.page)}
						<tr><td class="td pii max-w-96 truncate" title={o.page}>{shortUrl(o.page)}</td><td class="td tnum cellbar text-right" style="--w:{o.impressions / maxOrphanImpr}">{fmtInt(o.impressions)}</td><td class="td tnum text-right">{fmtInt(o.clicks)}</td><td class="td text-xs text-muted-foreground">{o.crawled ? 'yes' : 'no'}</td>
							<td class="td w-px whitespace-nowrap"><span class="inline-flex gap-1">
								<form method="POST" action="/sites/{pg.params.id}/indexing?/watchAdd" use:enhance><input type="hidden" name="urls" value={o.page} /><button class="btn btn-ghost btn-xs !px-2" title="Watch it: the indexing monitor checks it with Google before anything else"><Eye class="size-3" /><span class="hidden lg:inline">Watch</span></button></form>
								<a class="btn btn-ghost btn-xs !px-2" href="/sites/{pg.params.id}/brief?page={encodeURIComponent(o.page)}" title="A content brief for this page, with the searches it shows for: useful anchor text for links to it"><FileText class="size-3" /><span class="hidden lg:inline">Brief</span></a>
							</span></td></tr>
					{/each}
				</tbody>
			</table>
		</div>
		{/snippet}
		</ShowMore>
		{#if data.summary.orphans > data.orphans.length}<p class="mt-2 text-xs text-muted-foreground">The {data.orphans.length} with the most impressions of {fmtInt(data.summary.orphans)}.</p>{/if}
	</section>
{/if}

{#if form?.ok && !form?.error}<span class="sr-only" role="status">{form.ok}</span>{/if}
