<script lang="ts">
	import { periodQuery } from '$lib/periodlink';
	import InfoTip from '$lib/components/InfoTip.svelte';
	import DataTable from '$lib/components/DataTable.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import Delta from '$lib/components/Delta.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import BarList from '$lib/components/viz/BarList.svelte';
	import { TrendingUp, TrendingDown, Sparkle, Ghost, ChartLine, MessageCircleQuestion, FunnelX } from '@lucide/svelte';
	import type { Icon } from '$lib/icons';
	import LineChart from '$lib/components/LineChart.svelte';
	import { fmtInt, fmtSigned } from '$lib/format';
	import { isBranded } from '$lib/analytics';
	import { trendOf } from '$lib/alerts';
	import { page } from '$app/state';
	let { data } = $props();
	/**
	 * The site as a whole, judged as Overview and the dashboard judge it: pages losing clicks on a site that is steady or growing are
	 * worth a look (amber), not an emergency (red); red is kept for a site whose clicks really fell.
	 */
	const siteTrend = $derived(trendOf({ comparable: !!data.kpis?.comparable, now: { clicks: data.kpis?.clicks ?? 0 }, prev: { clicks: data.kpis?.prev?.clicks ?? 0 } }));
	const siteLine = $derived(siteTrend === 'declining' ? 'Site-wide clicks fell' : siteTrend === 'growing' ? 'Site-wide clicks grew' : siteTrend === 'steady' ? 'Site-wide clicks are steady' : '');
	const views = [['movers', 'Winners & losers'], ['new', 'New & lost queries'], ['bands', 'Position bands'], ['questions', 'Questions'], ['trajectories', 'Trajectories'], ['forecast', 'Projection']] as const;
	const href = (v: string) => `?days=${data.days}&view=${v}`;
	const brand = (q: string) => isBranded(q, data.brandTerms ?? []);
	const moverCols = (key: 'query' | 'page') => [
		{ key, label: key === 'query' ? 'Query' : 'Page', type: key === 'page' ? ('link' as const) : ('text' as const), pii: key === 'page' ? true : (r: any) => brand(r.query) },
		{ key: 'clicks', label: 'Clicks', type: 'int' as const, bar: true },
		{ key: 'prevClicks', label: 'Before', type: 'int' as const },
		{ key: 'change', label: 'Change', type: 'int' as const, title: 'Clicks now minus clicks in the previous period. Only changes bigger than normal noise are listed.' },
		{ key: 'deltaPct', label: 'Δ %', type: 'delta' as const },
		{ key: 'position', label: 'Position', type: 'pos' as const }
	];
	const shape = (rows: { key: string }[], name: 'query' | 'page') => rows.map((r) => ({ ...r, [name]: r.key }));
	const dir: Record<string, string> = { rising: '▲ rising', falling: '▼ falling', flat: '– flat', volatile: '≈ volatile', 'too-little-data': 'too little data' };
	const dirTone: Record<string, 'good' | 'bad' | 'muted' | 'warn'> = { rising: 'good', falling: 'bad', flat: 'muted', volatile: 'warn', 'too-little-data': 'muted' };
	const dirColor: Record<string, string> = { rising: 'var(--good)', falling: 'var(--bad)', flat: 'color-mix(in oklab, var(--muted-foreground) 40%, transparent)', volatile: 'var(--warn)', 'too-little-data': 'var(--muted)' };
	const bandRows = $derived(data.bands ? data.bands.now.map((b, i) => ({ band: b.label, queries: b.queries, prevQueries: data.bands!.prev ? data.bands!.prev[i].queries : null, qDelta: data.bands!.prev ? b.queries - data.bands!.prev[i].queries : null, clicks: b.clicks, impressions: b.impressions })) : []);
	const BAND_COLORS = ['var(--ord-1)', 'var(--ord-2)', 'var(--ord-3)', 'var(--ord-4)', 'var(--muted-foreground)'];
	const BAND_INK = ['var(--ord-ink-1)', 'var(--ord-ink-2)', 'var(--ord-ink-3)', 'var(--ord-ink-4)', '#ffffff'];
	const bandParts = (which: 'now' | 'prev') => (data.bands?.[which] ?? []).map((b, i) => ({ label: b.label, value: b.queries, color: BAND_COLORS[i] ?? 'var(--muted-foreground)', ink: BAND_INK[i] }));
	const fc = $derived(data.forecast);
	const xs = $derived(fc?.projection ? [...fc.weekly.slice(-12).map((w) => w.weekEnd), ...fc.projection.points.map((p) => p.weekEnd)] : []);

	type Mover = { key: string; change: number };
	const sum = (rows: { change: number }[]) => rows.reduce((a, r) => a + r.change, 0);
	const moverSummary = $derived(
		data.movers
			? ([
					['Queries', data.movers.queries],
					['Pages', data.movers.pages]
				] as const).map(([label, m]) => {
					// Counts and sums over every mover, not just the rows sent to the page.
					const t = data.totals && (label === 'Queries' ? { w: data.totals.queryWinners, l: data.totals.queryLosers } : { w: data.totals.pageWinners, l: data.totals.pageLosers });
					return { label, winners: t ? t.w.n : m.winners.length, losers: t ? t.l.n : m.losers.length, gained: t ? t.w.clicks : sum(m.winners), lost: t ? -t.l.clicks : -sum(m.losers) };
				})
			: []
	);
	const biggest = (rows: Mover[], pick: (a: Mover, b: Mover) => boolean) => rows.reduce<Mover | null>((b, r) => (!b || pick(r, b) ? r : b), null);
	const topMoves = $derived(
		data.movers
			? [
					{ kind: 'query', up: true, r: biggest(data.movers.queries.winners, (a, b) => a.change > b.change) },
					{ kind: 'query', up: false, r: biggest(data.movers.queries.losers, (a, b) => a.change < b.change) },
					{ kind: 'page', up: true, r: biggest(data.movers.pages.winners, (a, b) => a.change > b.change) },
					{ kind: 'page', up: false, r: biggest(data.movers.pages.losers, (a, b) => a.change < b.change) }
				].filter((m) => m.r)
			: []
	);
	let traj = $state<string>('all');
	const trajCounts = $derived(Object.keys(dir).map((k) => ({ k, n: (data.trajectories ?? []).filter((t) => t.direction === k).length })).filter((c) => c.n));
	const trajRows = $derived((data.trajectories ?? []).filter((t) => traj === 'all' || t.direction === traj));
	const trajMax = $derived(Math.max(1, ...(data.trajectories ?? []).map((t) => t.clicks)));
	/** The opening sentence of each view, from the rows it shows (movers already passed the page's noise test). */
	const pathOf = (u: string) => {
		try {
			return new URL(u).pathname;
		} catch {
			return u;
		}
	};
	const pageLoss = $derived(data.movers ? { n: data.totals?.pageLosers.n ?? data.movers.pages.losers.length, lost: -(data.totals?.pageLosers.clicks ?? sum(data.movers.pages.losers)), worst: biggest(data.movers.pages.losers, (a, b) => a.change < b.change) } : null);
	const queryLoss = $derived(data.movers ? { n: data.totals?.queryLosers.n ?? data.movers.queries.losers.length, lost: -(data.totals?.queryLosers.clicks ?? sum(data.movers.queries.losers)), worst: biggest(data.movers.queries.losers, (a, b) => a.change < b.change) } : null);
	const winners = $derived(data.totals ? data.totals.queryWinners.n + data.totals.pageWinners.n : 0);
	const pageOne = $derived(bandRows.length > 1 ? { now: bandRows[0].queries + bandRows[1].queries, diff: bandRows[0].qDelta == null || bandRows[1].qDelta == null ? null : bandRows[0].qDelta + bandRows[1].qDelta } : null);
	const trajN = (k: string) => (data.trajectories ?? []).filter((t) => t.direction === k).length;
	const addedN = $derived(data.totals?.added.n ?? data.added?.length ?? 0);
	const lostN = $derived(data.totals?.lost.n ?? data.lost?.length ?? 0);
	const addedClicks = $derived(data.totals?.added.clicks ?? (data.added ?? []).reduce((a, r) => a + r.clicks, 0));
	const lostClicks = $derived(data.totals?.lost.clicks ?? (data.lost ?? []).reduce((a, r) => a + r.clicks, 0));
</script>

{#snippet head(title: string, G: Icon, tone: string, n: number | null = null)}
	<h3 class="mb-1 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-{tone}" aria-hidden="true"><G class="size-3.5" /></span>{title}{#if n != null}<span class="tnum text-xs font-normal text-muted-foreground">{n}</span>{/if}</h3>
{/snippet}

{#snippet quiet(title: string, G: Icon, text: string)}
	<div class="flex items-center gap-2.5 rounded-lg border border-dashed px-3 py-2.5">
		<span class="ibadge ibadge-sm tone-gray" aria-hidden="true"><G class="size-3.5" /></span>
		<span class="min-w-0"><span class="block text-sm font-medium">{title}</span><span class="block text-xs text-muted-foreground">{text}</span></span>
	</div>
{/snippet}

<PageHeader tab="/trends" title="Trends" lead="Queries and pages whose clicks changed by more than normal day-to-day noise, against the previous period." />

<nav class="seg mb-4 max-w-full overflow-x-auto" aria-label="Trend views">
	{#each views as [v, label]}<a class="seg-item whitespace-nowrap {data.view === v ? 'seg-on' : ''}" aria-current={data.view === v ? 'page' : undefined} href={href(v)} data-sveltekit-noscroll>{label}</a>{/each}
</nav>

{#if (data.view === 'movers' || data.view === 'new') && data.comparable === false}
	<EmptyState icon={ChartLine} tone="amber" title="No comparison yet" text={data.reason ?? ''} />
{:else if data.view === 'movers' && data.movers}
	{#if pageLoss && pageLoss.n && pageLoss.worst}
		<Verdict tone={siteTrend === 'declining' ? 'bad' : 'warn'} detail={siteLine}>{pageLoss.n} page{pageLoss.n === 1 ? '' : 's'} lost {fmtInt(pageLoss.lost)} clicks; start with <a class="pii underline" href="/sites/{page.params.id}/pages?{periodQuery(page.url, data.days)}&q={encodeURIComponent(pathOf(pageLoss.worst.key))}">{pathOf(pageLoss.worst.key)}</a>.</Verdict>
	{:else if queryLoss && queryLoss.n && queryLoss.worst}
		<Verdict tone="warn" detail={siteLine}>{queryLoss.n} quer{queryLoss.n === 1 ? 'y' : 'ies'} lost {fmtInt(queryLoss.lost)} clicks, the most on “<span class={brand(queryLoss.worst.key) ? 'pii' : ''}>{queryLoss.worst.key}</span>”; no page lost beyond noise.</Verdict>
	{:else if winners}
		<Verdict tone="good" text="Nothing lost clicks beyond noise; {winners} quer{winners === 1 ? 'y or page' : 'ies and pages'} gained." />
	{:else}
		<Verdict tone="good" text="Nothing moved by more than noise: change nothing." />
	{/if}
	<div class="stagger snap-row mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
		{#each moverSummary as s (s.label)}
			<section class="card p-4" aria-label="{s.label} that moved">
				<div class="flex items-baseline gap-2"><h2 class="text-sm font-medium">{s.label}</h2><span class="tnum ml-auto text-xs text-muted-foreground"><b class="text-good">{s.winners}</b> up · <b class="text-bad">{s.losers}</b> down</span></div>
				<div class="tnum mt-1 text-2xl font-semibold tracking-tight {s.gained - s.lost < 0 ? 'text-bad' : s.gained - s.lost > 0 ? 'text-good' : ''}"><CountUp value={s.gained - s.lost} format={(n) => `${Math.round(n) > 0 ? '+' : ''}${fmtInt(n)}`} /></div>
				<div class="mb-2 text-xs text-muted-foreground">net clicks across these rows</div>
				<SegBar tall={false} title="{s.label}: clicks gained and lost" format={(v) => `${fmtInt(v)} clicks`} parts={[{ label: 'Gained', value: s.gained, color: 'var(--good)' }, { label: 'Lost', value: s.lost, color: 'var(--bad)' }]} />
			</section>
		{/each}
		<section class="card p-4 sm:col-span-2" aria-labelledby="big-h">
			<h2 id="big-h" class="mb-2 text-sm font-medium">Biggest single moves</h2>
			{#if topMoves.length}
				<ul class="space-y-1.5 text-sm">
					{#each topMoves as m}
						<li class="flex items-center gap-2">
							{#if m.up}<TrendingUp class="size-3.5 shrink-0 text-good" aria-label="up" />{:else}<TrendingDown class="size-3.5 shrink-0 text-bad" aria-label="down" />{/if}
							<span class="w-11 shrink-0 text-[11px] text-muted-foreground">{m.kind}</span>
							<span class="min-w-0 flex-1 truncate" class:pii={m.kind === 'page' || brand(m.r!.key)} title={m.r!.key}>{m.r!.key}</span>
							<b class="tnum shrink-0 {m.up ? 'text-good' : 'text-bad'}">{m.r!.change > 0 ? '+' : ''}{fmtInt(m.r!.change)}</b>
						</li>
					{/each}
				</ul>
			{:else}<p class="text-sm text-muted-foreground">Nothing moved by more than noise.</p>{/if}
		</section>
	</div>
	<p class="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground">vs the previous {data.days} days · real changes only <InfoTip label="Which rows appear" text="A row appears only if clicks changed by at least 10 and by more than normal day-to-day noise (a Poisson test, the same one the Decay tab uses), so a handful of clicks either way never shows." /></p>
	{@const blocks = [
		{ title: 'Query winners', n: data.totals?.queryWinners.n, icon: TrendingUp, tone: 'green', rows: data.movers.queries.winners, kind: 'query' as const, asc: false, empty: 'No query moved by more than noise.' },
		{ title: 'Query losers', n: data.totals?.queryLosers.n, icon: TrendingDown, tone: 'red', rows: data.movers.queries.losers, kind: 'query' as const, asc: true, empty: 'No query moved by more than noise.' },
		{ title: 'Page winners', n: data.totals?.pageWinners.n, icon: TrendingUp, tone: 'green', rows: data.movers.pages.winners, kind: 'page' as const, asc: false, empty: 'No page moved by more than noise.' },
		{ title: 'Page losers', n: data.totals?.pageLosers.n, icon: TrendingDown, tone: 'red', rows: data.movers.pages.losers, kind: 'page' as const, asc: true, empty: 'No page moved by more than noise.' }
	]}
	<div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
		{#each blocks.filter((b) => b.rows.length) as b (b.title)}
			<section class="min-w-0 {b.kind === 'page' ? 'xl:col-span-2 2xl:col-span-1' : ''}">{@render head(b.title, b.icon, b.tone, b.n ?? b.rows.length)}<DataTable rows={shape(b.rows, b.kind)} cols={moverCols(b.kind)} sortKey="change" sortDir={b.asc ? 'asc' : 'desc'} filterable={false} pageSize={8} empty={b.empty} /></section>
		{/each}
	</div>
	{#if blocks.some((b) => !b.rows.length)}
		<div class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
			{#each blocks.filter((b) => !b.rows.length) as b (b.title)}{@render quiet(b.title, b.icon, b.empty)}{/each}
		</div>
	{/if}
{:else if data.view === 'new' && data.added}
	{#if data.added.length || data.lost.length}<Verdict tone={addedClicks >= lostClicks ? 'info' : 'warn'} text="{fmtInt(addedN)} new and {fmtInt(lostN)} lost queries: the new ones bring {fmtInt(addedClicks)} clicks, the lost ones brought {fmtInt(lostClicks)}." /><div class="stagger snap-row mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
		<section class="card p-4" aria-label="New and lost queries">
			<div class="flex items-baseline gap-2"><h2 class="text-sm font-medium">Queries</h2><span class="tnum ml-auto text-xs text-muted-foreground"><b class="text-good">{fmtInt(addedN)}</b> new · <b class="text-foreground">{fmtInt(lostN)}</b> lost</span></div>
			<div class="mt-2"><SegBar tall={false} title="New and lost queries" format={(v) => `${fmtInt(v)} queries`} parts={[{ label: 'New', value: addedN, color: 'var(--good)' }, { label: 'Lost', value: lostN, color: 'var(--muted-foreground)' }]} legend={false} /></div>
		</section>
		<section class="card p-4" aria-label="Clicks on new and lost queries">
			<div class="flex items-baseline gap-2"><h2 class="text-sm font-medium">Clicks on them</h2><span class="tnum ml-auto text-xs text-muted-foreground"><b class="text-good">{fmtInt(addedClicks)}</b> now · <b class="text-foreground">{fmtInt(lostClicks)}</b> before</span></div>
			<div class="mt-2"><SegBar tall={false} title="Clicks on new and lost queries" format={(v) => `${fmtInt(v)} clicks`} parts={[{ label: 'New queries, now', value: addedClicks, color: 'var(--good)' }, { label: 'Lost queries, before', value: lostClicks, color: 'var(--muted-foreground)' }]} legend={false} /></div>
		</section>
	</div>{/if}
	<p class="mb-3 text-xs text-muted-foreground">Queries with at least 10 impressions in one period and none at all in the other. Google hides some queries entirely, so a query can appear here without being truly new.</p>
	<div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
		{#if data.added.length}
			<section class="min-w-0">{@render head('New queries', Sparkle, 'green', addedN)}<DataTable rows={data.added.map((r) => ({ query: r.key, clicks: r.clicks, impressions: r.impressions, position: r.position }))} cols={[{ key: 'query', label: 'Query', type: 'text', pii: (r: { query: string }) => brand(r.query) }, { key: 'clicks', label: 'Clicks', type: 'int', bar: true }, { key: 'impressions', label: 'Impressions', type: 'int' }, { key: 'position', label: 'Position', type: 'pos' }]} sortKey="clicks" filterable={false} pageSize={10} empty="No new queries this period." /></section>
		{:else}{@render quiet('New queries', Sparkle, 'No new queries this period.')}{/if}
		{#if data.lost.length}
			<section class="min-w-0">{@render head('Lost queries', Ghost, 'gray', lostN)}<DataTable rows={data.lost.map((r) => ({ query: r.key, clicks: r.clicks, impressions: r.impressions, position: r.position }))} cols={[{ key: 'query', label: 'Query', type: 'text', pii: (r: { query: string }) => brand(r.query) }, { key: 'clicks', label: 'Clicks before', type: 'int', bar: true }, { key: 'impressions', label: 'Impressions before', type: 'int' }, { key: 'position', label: 'Position before', type: 'pos' }]} sortKey="clicks" filterable={false} pageSize={10} empty="No queries disappeared." /></section>
		{:else}{@render quiet('Lost queries', Ghost, 'No queries disappeared.')}{/if}
	</div>
{:else if data.view === 'bands'}
	{#if data.comparable === false}<p class="mb-3 text-xs text-warn">Comparison with the previous period is hidden: {data.reason}</p>{/if}
	{#if bandRows.length}
		{#if pageOne}
			{#if pageOne.diff == null}<Verdict tone="info" text="{fmtInt(pageOne.now)} non-branded queries are on page one (positions 1–10)." />
			{:else}<Verdict tone={pageOne.diff > 0 ? 'good' : pageOne.diff < 0 ? 'warn' : 'info'} text="{fmtInt(pageOne.now)} non-branded queries are on page one, {pageOne.diff === 0 ? 'the same as' : `${fmtInt(Math.abs(pageOne.diff))} ${pageOne.diff > 0 ? 'more' : 'fewer'} than`} the period before." />{/if}
		{/if}
		<div class="stagger snap-row mb-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
			<section class="card p-4 lg:col-span-2" aria-labelledby="bands-h">
				<h2 id="bands-h" class="mb-3 text-sm font-medium">Non-branded queries by position band</h2>
				<div class="space-y-3">
					<div><div class="mb-1 text-xs text-muted-foreground">This period · <b class="tnum text-foreground">{fmtInt(bandRows.reduce((a, r) => a + r.queries, 0))}</b> queries</div><SegBar title="Queries by position band, this period" format={(v) => `${fmtInt(v)} queries`} legend={!data.bands?.prev} parts={bandParts('now')} /></div>
					{#if data.bands?.prev}<div><div class="mb-1 text-xs text-muted-foreground">Previous period · <b class="tnum text-foreground">{fmtInt(data.bands.prev.reduce((a, b) => a + b.queries, 0))}</b> queries</div><SegBar title="Queries by position band, previous period" format={(v) => `${fmtInt(v)} queries`} parts={bandParts('prev')} /></div>{/if}
				</div>
			</section>
			<section class="card p-4" aria-labelledby="bandclicks-h">
				<h2 id="bandclicks-h" class="mb-3 text-sm font-medium">Clicks by band</h2>
				<BarList items={bandRows.map((r) => ({ label: r.band, value: r.clicks, note: r.qDelta == null ? undefined : `${r.qDelta > 0 ? '+' : ''}${r.qDelta} queries` }))} limit={5} format={fmtInt} />
			</section>
		</div>
	{/if}
	<p class="mb-3 text-xs text-muted-foreground">Non-branded queries counted by average position. Growth in the top bands means more queries reaching page one; growth only in 51+ usually means more long-tail impressions.</p>
	<details class="group">
		<summary class="mb-2 cursor-pointer text-sm font-medium">All the numbers, with impressions</summary>
		<DataTable rows={bandRows} cols={[{ key: 'band', label: 'Position band', type: 'text' }, { key: 'queries', label: 'Queries', type: 'int', bar: true }, { key: 'prevQueries', label: 'Previous', type: 'int' }, { key: 'qDelta', label: 'Change', type: 'int' }, { key: 'clicks', label: 'Clicks', type: 'int' }, { key: 'impressions', label: 'Impressions', type: 'int' }]} sortKey="band" sortDir="asc" filterable={false} />
	</details>
{:else if data.view === 'questions' && data.questions}
	<div class="stagger snap-row mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
		<section class="card p-4" aria-label="Question-style queries">
			<div class="flex items-center gap-1.5 text-xs text-muted-foreground"><span class="ibadge ibadge-sm tone-violet" aria-hidden="true"><MessageCircleQuestion class="size-3.5" /></span>Question-style queries</div>
			<div class="tnum mt-1 text-2xl font-semibold tracking-tight"><CountUp value={data.questions.count} format={fmtInt} /></div>
			<div class="text-xs text-muted-foreground">English only, a heuristic</div>
		</section>
		{#each [['Share of clicks', data.questions.clickShare], ['Share of impressions', data.questions.impressionShare]] as const as [label, v]}
			<section class="card flex items-center gap-3 p-4" aria-label={label}>
				<ScoreRing value={v * 100} size={56} color="var(--violet)" label="{(v * 100).toFixed(1)}%" title="{label}: {(v * 100).toFixed(1)}%" />
				<div class="text-sm font-medium">{label}<div class="text-xs font-normal text-muted-foreground">of the whole site</div></div>
			</section>
		{/each}
	</div>
	<p class="mb-3 text-xs text-muted-foreground">Queries that start with how, what, why, can… or contain “?”. These hint at the prompts people also put to AI assistants.</p>
	<DataTable rows={data.questions.rows} cols={[{ key: 'query', label: 'Question', type: 'text', pii: (r: { query: string }) => brand(r.query) }, { key: 'clicks', label: 'Clicks', type: 'int', bar: true }, { key: 'clicksDelta', label: 'Δ clicks', type: 'delta' }, { key: 'impressions', label: 'Impressions', type: 'int' }, { key: 'ctr', label: 'CTR', type: 'pct' }, { key: 'position', label: 'Position', type: 'pos' }]} sortKey="clicks" filterable={false} pageSize={15} empty="No question-style queries yet." />
{:else if data.view === 'trajectories' && data.trajectories}
	{#if trajCounts.length}
		<Verdict tone={trajN('falling') > trajN('rising') ? 'warn' : 'info'} text="Of the {data.trajectories.length} biggest queries, {trajN('rising')} are rising and {trajN('falling')} falling over 12 weeks." />
		<section class="card mb-4 p-4" aria-labelledby="dir-h">
			<div class="mb-2 flex flex-wrap items-baseline gap-2"><h2 id="dir-h" class="text-sm font-medium">Direction of the {data.trajectories.length} biggest queries</h2><span class="text-xs text-muted-foreground">click one to show only it</span></div>
			<SegBar title="Queries by direction" format={(v) => `${v} quer${v === 1 ? 'y' : 'ies'}`} legend={false} parts={trajCounts.map((c) => ({ label: dir[c.k], value: c.n, color: dirColor[c.k], ink: c.k === 'flat' || c.k === 'too-little-data' ? 'var(--foreground)' : undefined }))} />
			<div class="mt-2.5 flex flex-wrap gap-1.5">
				{#each trajCounts as c (c.k)}
					<button class="chip gap-1.5 {traj === c.k ? 'chip-on' : ''}" aria-pressed={traj === c.k} onclick={() => (traj = traj === c.k ? 'all' : c.k)}><span class="size-2 rounded-full" style="background:{dirColor[c.k]}" aria-hidden="true"></span>{dir[c.k]} <span class="tnum text-muted-foreground">{c.n}</span></button>
				{/each}
				{#if traj !== 'all'}<button class="btn btn-ghost btn-xs" onclick={() => (traj = 'all')}><FunnelX class="size-3" />Clear</button>{/if}
			</div>
		</section>
	{/if}
	<p class="mb-3 text-xs text-muted-foreground">Direction of weekly clicks over the last 12 complete weeks for the 25 biggest queries. The thresholds (±3% of the average per week, “volatile” when weeks swing by more than their average) are my own heuristics.</p>
	<ShowMore items={trajRows} limit={10} noun="queries">
		{#snippet children(rows)}
			<div class="card overflow-x-auto">
				<table class="w-full text-sm"><thead><tr><th class="th">Query</th><th class="th text-right">Clicks (12 w)</th><th class="th">Direction</th><th class="th text-right">Weekly change</th><th class="th">Weekly clicks</th></tr></thead>
					<tbody>
						{#each rows as t (t.query)}
							{@const max = Math.max(1, ...t.weekly)}
							<tr>
								<td class="td" class:pii={brand(t.query)}>{t.query}</td><td class="td tnum cellbar text-right" style="--w:{t.clicks / trajMax}">{fmtInt(t.clicks)}</td>
								<td class="td text-xs"><StatusPill tone={dirTone[t.direction] ?? 'muted'}>{dir[t.direction]}</StatusPill></td>
								<td class="td tnum text-right text-xs"><Delta value={t.weeklyChangePct == null ? null : t.weeklyChangePct / 100} /></td>
								<td class="td"><svg width="96" height="22" role="img" aria-label="weekly clicks">{#each t.weekly as v, i}<rect class="grow-bar" style="--i:{i}" x={i * 8} y={22 - (v / max) * 20} width="6" height={Math.max(1, (v / max) * 20)} fill="var(--c-clicks)" opacity="0.7" />{/each}</svg></td>
							</tr>
						{:else}<tr><td class="td" colspan="5"><EmptyState compact icon={ChartLine} title="No query data yet." /></td></tr>{/each}
					</tbody></table>
			</div>
		{/snippet}
	</ShowMore>
{:else if data.view === 'forecast' && fc}
	{#if !fc.projection}
		<EmptyState icon={ChartLine} title="A projection needs at least 8 complete weeks of stored history." text="This site has fewer so far." />
	{:else}
		{@const h = fc.weekly.slice(-12)}
		{@const last = h[h.length - 1].clicks}
		<Verdict tone="info" detail="Range {fmtInt(fc.projection.points[7].low)}–{fmtInt(fc.projection.points[7].high)}, a trend of {fmtSigned(fc.projection.weeklyTrendPct)} per week. Not a forecast: see the note under the chart.">
			If recent behaviour continues, weekly clicks go from about <b>{fmtInt(last)}</b> to <b>{fmtInt(fc.projection.points[7].clicks)}</b> in 8 weeks.
		</Verdict>
		<div class="card mb-3 p-4">
			<LineChart
				{xs}
				series={[
					{ label: 'Weekly clicks', color: 'var(--c-clicks)', values: [...h.map((w) => w.clicks), ...fc.projection.points.map(() => null)] },
					{ label: 'Projection', color: 'var(--c-clicks)', dashed: true, values: [...h.map((_, i) => (i === h.length - 1 ? last : null)), ...fc.projection.points.map((p) => p.clicks)], lo: [...h.map(() => null), ...fc.projection.points.map((p) => p.low)], hi: [...h.map(() => null), ...fc.projection.points.map((p) => p.high)] },
					...(fc.lastYear ? [{ label: 'Same weeks last year', color: 'var(--muted-foreground)', values: [...h.map(() => null), ...fc.lastYear.map((p) => p.clicks)] }] : [])
				]}
			/>
		</div>
		<p class="text-xs text-muted-foreground">{fc.projection.method} The shaded band is about an 80% range if weekly clicks were normally distributed, which they are not exactly. <b>This is not a forecast</b>: it does not know about seasonality, planned changes or Google updates{fc.lastYear ? '; the grey line shows what the same weeks did last year, as a rough guide to seasonality' : ''}.</p>
	{/if}
{/if}
