<script lang="ts">
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import BarList from '$lib/components/viz/BarList.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	import { Zap, ArrowRight } from '@lucide/svelte';
	import { page } from '$app/state';
	import FindingButtons from '$lib/components/FindingButtons.svelte';
	import { fmtInt, fmtCompact } from '$lib/format';
	let { data } = $props();
	const base = $derived(`/sites/${page.params.id}`);
	const tabLabel: Record<string, string> = { opportunities: 'Opportunities', queries: 'Queries', sitemaps: 'Sitemaps', onpage: 'On-page', request: 'Request' };
	/** One colour per group, the same on the summary bar, its chips and the dot on each group's card. */
	const COLOR: Record<string, string> = { ctr: 'var(--chart-1)', 'page-one': 'var(--chart-2)', questions: 'var(--chart-3)', sitemap: 'var(--violet)', onpage: 'var(--warn)', indexing: 'var(--ord-2)' };
	/** Short names for the summary cards (each group's card keeps its full title). */
	const SHORT: Record<string, string> = { ctr: 'Rewrite snippets', 'page-one': 'Push onto page 1', questions: 'Answer questions', sitemap: 'Fix sitemaps', onpage: 'On-page fixes', indexing: 'Get indexed' };
	/** Rows not yet marked Done or Snoozed: the only ones counted, ranked or named in the summary. */
	const open = (g: (typeof data.groups)[number]) => g.rows.filter((r) => !r.state);
	const best = (g: (typeof data.groups)[number]) => Math.max(0, ...open(g).map((r) => r.gain ?? 0));
	/** One scale for every row's bar: the biggest single estimate on the page. */
	const maxGain = $derived(Math.max(1, ...data.groups.map(best)));
	const found = $derived(data.groups.reduce((a, g) => a + g.total, 0));
	const gains = $derived(data.groups.filter((g) => best(g) > 0).map((g) => ({ label: SHORT[g.key] ?? g.title, value: best(g), href: `#qw-${g.key}`, note: `${fmtInt(g.total)} found` })));
	const top = $derived(data.groups.flatMap((g) => open(g).map((r) => ({ ...r, group: g }))).reduce<{ label: string; gain: number | null; group: (typeof data.groups)[number] } | null>((b, r) => ((r.gain ?? 0) > (b?.gain ?? 0) ? r : b), null));
	/** An instruction split into its sentences: the ones that tell you what to do, and the ones that only describe ("It is a ten-minute edit"). */
	function howParts(how: string) {
		const parts = how.split(/(?<=[.!?])\s+(?=[A-Z])/);
		const note = (t: string) => /^(It|This|That)\b/.test(t);
		return { steps: parts.filter((t) => !note(t)), notes: parts.filter(note) };
	}
</script>

<PageHeader tab="/quickwins" title="Quick wins" lead="The easiest improvements first, with an estimate of the extra clicks.">
	<p>The easiest improvements first: the cheapest part of each finding, grouped by what you would actually do. Gains are estimated extra clicks per {data.days} days from this site's own click-through curve. They are model figures, not promises, and they are <b>not added up</b>, because one query can sit in two groups.</p>
</PageHeader>

{#if data.groups.length === 0}
	<EmptyState icon={Zap} tone="green" title="No easy wins found right now." text="Either the site is already in good shape, or there is not enough data yet. Let the first sync finish, read the sitemaps (Indexing tab) and run the on-page check.">
		<a class="btn btn-sm" href="/sites/{data.site.id}/onpage">Run the on-page check</a>
	</EmptyState>
{:else}
	<Verdict tone="warn">
		<b class="tnum">{fmtInt(found)}</b> low-effort fix{found === 1 ? '' : 'es'}{#if top?.gain}; start with “<span class="pii">{top.label}</span>”, <span class="tnum">≈ +{fmtInt(top.gain)}</span> clicks / {data.days}d{/if}.
	</Verdict>
	<!-- At a glance: how many low-effort findings of each kind, and which kind holds the biggest single gain. -->
	<div class="stagger snap-row relative mb-4 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
		<section class="card p-4" aria-labelledby="qw-count-h">
			<div class="flex items-baseline gap-2"><h2 id="qw-count-h" class="text-sm font-medium">Low-effort findings</h2><span class="tnum ml-auto text-2xl font-semibold tracking-tight"><CountUp value={found} format={fmtInt} /></span></div>
			<p class="mb-2.5 text-[11px] text-muted-foreground">in {data.groups.length} group{data.groups.length === 1 ? '' : 's'}; one query can sit in two</p>
			<SegBar tall={false} title="Findings by group" format={(v) => `${fmtInt(v)} found`} legend={false} parts={data.groups.map((g) => ({ label: SHORT[g.key] ?? g.title, value: g.total, color: COLOR[g.key] ?? 'var(--chart-1)' }))} />
			<div class="mt-2.5 flex flex-wrap gap-1.5">
				{#each data.groups as g (g.key)}<a class="chip gap-1.5" href="#qw-{g.key}"><span class="size-2 rounded-full" style="background:{COLOR[g.key] ?? 'var(--chart-1)'}" aria-hidden="true"></span>{SHORT[g.key] ?? g.title} <span class="tnum text-muted-foreground">{fmtInt(g.total)}</span></a>{/each}
			</div>
			{#if top?.gain}<p class="mt-3 border-t pt-2.5 text-xs text-muted-foreground" style="border-color:var(--border)">Biggest single item: <b class="pii text-foreground">{top.label}</b> · ≈ {fmtInt(top.gain)} clicks <span class="whitespace-nowrap">({SHORT[top.group.key] ?? top.group.title})</span></p>{/if}
		</section>
		<section class="card p-4 lg:col-span-2" aria-labelledby="qw-gain-h">
			<div class="mb-2.5 flex flex-wrap items-baseline gap-x-2"><h2 id="qw-gain-h" class="text-sm font-medium">Biggest single gain per group</h2><span class="text-xs text-muted-foreground">≈ extra clicks / {data.days}d from its largest item, not a sum</span></div>
			{#if gains.length}
				<BarList items={gains} limit={4} format={(v) => `≈ +${fmtCompact(v)}`} />
			{:else}<p class="text-sm text-muted-foreground">No item here has a click estimate.</p>{/if}
		</section>
	</div>

	<div class="stagger grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
		{#each data.groups as g (g.key)}
			<section id="qw-{g.key}" class="card scroll-mt-20 p-4" aria-labelledby="qw-h-{g.key}">
				<div class="flex flex-wrap items-center gap-2">
					<h2 id="qw-h-{g.key}" class="font-medium"><span class="mr-2 inline-block size-2.5 rounded-full align-[0.05em]" style="background:{COLOR[g.key] ?? 'var(--chart-1)'}" aria-hidden="true"></span>{g.title}</h2>
					<span class="chip">{fmtInt(g.total)} found</span><span class="chip">low effort</span>
				</div>
				<!-- the instruction as short numbered steps, one sentence each, so it scans instead of reading as a paragraph; a sentence that
				     describes rather than instructs ("It is a ten-minute edit") is a plain note under them -->
				{#each [howParts(g.how)] as { steps, notes }}
				<ol class="mt-2 space-y-1.5 text-sm" aria-label="What to do">
					{#each steps as step, i}
						<li class="flex gap-2">{#if steps.length > 1}<span class="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold tnum" style="background:color-mix(in oklab, {COLOR[g.key] ?? 'var(--chart-1)'} 14%, transparent); color:{COLOR[g.key] ?? 'var(--chart-1)'}" aria-hidden="true">{i + 1}</span>{:else}<ArrowRight class="mt-1 size-3.5 shrink-0" style="color:{COLOR[g.key] ?? 'var(--chart-1)'}" aria-hidden="true" />{/if}<span class="min-w-0">{step}</span></li>
					{/each}
				</ol>
				{#if notes.length}<p class="mt-1 text-xs text-muted-foreground">{notes.join(' ')}</p>{/if}
				{/each}
				<div class="mt-1 flex flex-wrap items-center gap-2">
					<details class="min-w-0 flex-1 text-xs text-muted-foreground"><summary class="cursor-pointer select-none">Why this works</summary><p class="mt-1 leading-relaxed">{g.why}</p></details>
					<a class="btn btn-xs ml-auto self-start" href="{base}/{g.tab}?days={data.days}{g.tabQuery ? `&${g.tabQuery}` : ''}">All of them in {tabLabel[g.tab] ?? g.tab}<ArrowRight class="size-3" /></a>
				</div>
				<div class="mt-2 flex items-baseline border-b pb-1 text-[11px] text-muted-foreground" style="border-color:var(--border)"><span>What{#if g.hidden}<span class="ml-1">· {g.hidden} done or snoozed, listed last</span>{/if}</span><span class="ml-auto">≈ extra clicks</span></div>
				<ShowMore items={g.rows} limit={3} step={1} noun="items">
					{#snippet children(rows)}
						<ul class="divide-y">
							{#each rows as r, i (r.label + i)}
								<li class="flex items-center gap-3 py-1.5" class:opacity-60={r.state}>
									<div class="min-w-0 flex-1">
										<div class="pii truncate text-sm" title={r.label}>{r.label}</div>
										<div class="pii truncate text-[11px] text-muted-foreground" title={r.detail}>{r.detail}</div>
									</div>
									{#if r.key || r.query}<FindingButtons siteId={Number(page.params.id)} key={r.key ?? null} status={r.state} query={r.query ?? null} page={r.href ?? null} />{/if}
									<div class="w-24 shrink-0 text-right sm:w-28">
										<div class="tnum text-sm font-medium">{r.gain == null ? '–' : fmtInt(r.gain)}</div>
										{#if r.gain != null}<div class="mt-0.5 h-1.5 w-full rounded-full bg-muted" aria-hidden="true"><div class="ml-auto h-full rounded-full" style="width:{Math.max(3, (r.gain / maxGain) * 100)}%; background:{COLOR[g.key] ?? 'var(--chart-1)'}"></div></div>{/if}
									</div>
								</li>
							{/each}
						</ul>
					{/snippet}
				</ShowMore>
			</section>
		{/each}
	</div>
{/if}
