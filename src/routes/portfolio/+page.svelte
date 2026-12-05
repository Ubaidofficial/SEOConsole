<script lang="ts">
	import InfoTip from '$lib/components/InfoTip.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import PeriodPicker from '$lib/components/PeriodPicker.svelte';
	import DataTable from '$lib/components/DataTable.svelte';
	import BarList from '$lib/components/viz/BarList.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	import { Tip } from '$lib/components/ui/tooltip';
	import { fmtCompact } from '$lib/format';
	import { PORTFOLIO_INTRO, PORTFOLIO_TAB_EXPLAIN } from '$lib/explain';
	let { data } = $props();

	const tabs = [
		['striking', 'Striking distance'],
		['cannibalization', 'Cannibalization'],
		['decay', 'Content decay'],
		['anomalies', 'Anomalies']
	];
	const siteCol = { key: 'site', label: 'Site', type: 'text' as const, siteId: (r: { siteId?: number }) => r.siteId };
	const colsByTab: Record<string, any[]> = {
		striking: [siteCol, { key: 'query', label: 'Query', type: 'text' }, { key: 'expectedGain', label: 'Est. +clicks', type: 'int', bar: true }, { key: 'impressions', label: 'Impressions', type: 'int', phone: false }, { key: 'ctr', label: 'CTR', type: 'pct', phone: false }, { key: 'position', label: 'Position', type: 'pos' }],
		cannibalization: [siteCol, { key: 'query', label: 'Query', type: 'text', pii: (r: { branded?: boolean }) => !!r.branded }, { key: 'potentialClicks', label: 'Clicks at stake', type: 'int', bar: true }, { key: 'pageCount', label: 'Pages', type: 'int' }, { key: 'totalClicks', label: 'Clicks', type: 'int', phone: false }, { key: 'totalImpressions', label: 'Impressions', type: 'int', phone: false }, { key: 'positionGap', label: 'Pos gap', type: 'pos', phone: false }],
		decay: [siteCol, { key: 'page', label: 'Page', type: 'link' }, { key: 'lostClicks', label: 'Lost clicks', type: 'int', bar: true }, { key: 'deltaPct', label: 'Δ', type: 'delta' }, { key: 'relativeDeltaPct', label: 'vs site', type: 'delta', phone: false }, { key: 'scope', label: 'Scope', type: 'text', phone: false }],
		anomalies: [siteCol, { key: 'date', label: 'Date', type: 'text' }, { key: 'direction', label: 'Type', type: 'text', phone: false }, { key: 'deltaPct', label: 'Δ', type: 'delta', title: 'How far clicks that day were from the expected level, as a percentage.' }, { key: 'value', label: 'Clicks', type: 'int' }, { key: 'expected', label: 'Expected', type: 'int', phone: false, title: 'The normal number of clicks for that weekday on this site.' }]
	};
	const sortKeyByTab: Record<string, string> = { striking: 'expectedGain', cannibalization: 'potentialClicks', decay: 'lostClicks', anomalies: 'date' };

	/** The summary row reads the same rows as the table: the tab's main number, how it splits by site, and one tab-specific split. */
	type Row = Record<string, any>;
	const rows = $derived(data.rows as Row[]);
	const metric = $derived(
		({ striking: { key: 'expectedGain', label: 'est. extra clicks', short: 'Est. +clicks' }, cannibalization: { key: 'potentialClicks', label: 'clicks at stake', short: 'Clicks at stake' }, decay: { key: 'lostClicks', label: 'clicks lost', short: 'Lost clicks' }, anomalies: { key: '', label: 'unusual days', short: 'Days' } } as Record<string, { key: string; label: string; short: string }>)[data.tab]
	);
	const val = (r: Row) => (metric.key ? Number(r[metric.key]) || 0 : 1);
	const total = $derived(rows.reduce((s, r) => s + val(r), 0));
	const bySite = $derived.by(() => {
		const m = new Map<number, { label: string; value: number; n: number; href: string }>();
		for (const r of rows) {
			const e = m.get(r.siteId) ?? { label: r.site, value: 0, n: 0, href: `/sites/${r.siteId}` };
			e.value += val(r);
			e.n++;
			m.set(r.siteId, e);
		}
		return [...m.values()].map((e) => ({ label: e.label, value: e.value, href: e.href, pii: true, note: metric.key ? `${e.n} rows` : undefined }));
	});
	const topSite = $derived(bySite.reduce<(typeof bySite)[number] | null>((b, s) => (s.value > (b?.value ?? -1) ? s : b), null));
	const topShare = $derived(total ? Math.round(((topSite?.value ?? 0) / total) * 100) : 0);
	const count = (f: (r: Row) => boolean) => rows.filter(f).length;
	/** The tab's own split: how far from the top for striking, pages per search for cannibalization, the cause for decay, the direction for anomalies. */
	const split = $derived.by((): { title: string; parts: { label: string; value: number; color: string; ink?: string }[] } => {
		switch (data.tab) {
			case 'striking':
				return { title: 'Current position', parts: [{ label: 'Pos 4–10', value: count((r) => r.position <= 10.5), color: 'var(--ord-2)', ink: 'var(--ord-ink-2)' }, { label: 'Pos 11–20', value: count((r) => r.position > 10.5 && r.position <= 20.5), color: 'var(--ord-3)', ink: 'var(--ord-ink-3)' }, { label: 'Below 20', value: count((r) => r.position > 20.5), color: 'var(--ord-4)', ink: 'var(--ord-ink-4)' }] };
			case 'cannibalization':
				return { title: 'Pages competing', parts: [{ label: '2 pages', value: count((r) => r.pageCount <= 2), color: 'var(--ord-2)', ink: 'var(--ord-ink-2)' }, { label: '3 pages', value: count((r) => r.pageCount === 3), color: 'var(--ord-3)', ink: 'var(--ord-ink-3)' }, { label: '4 or more', value: count((r) => r.pageCount >= 4), color: 'var(--ord-4)', ink: 'var(--ord-ink-4)' }] };
			case 'decay':
				return { title: 'Cause', parts: [{ label: 'This page', value: count((r) => r.scope === 'page-specific'), color: 'var(--warn)' }, { label: 'Whole site', value: count((r) => r.scope === 'site-wide'), color: 'var(--muted-foreground)' }] };
			default:
				return { title: 'Direction', parts: [{ label: 'Drops', value: count((r) => r.direction === 'drop'), color: 'var(--bad)' }, { label: 'Spikes', value: count((r) => r.direction === 'spike'), color: 'var(--good)' }] };
		}
	});
	const splitTotal = $derived(split.parts.reduce((s, p) => s + p.value, 0));
	/** The opening sentence for the tab, from the rows above: the total, how many rows, and the site that holds the most. */
	const verdict = $derived.by((): { tone: 'good' | 'warn' | 'bad' | 'info'; lead: string } | null => {
		if (!rows.length) return null;
		const n = rows.length.toLocaleString('en-US');
		const sum = fmtCompact(Math.round(total));
		if (data.tab === 'striking') return { tone: 'info', lead: `About ${sum} extra clicks are within reach on ${n} searches; most on` };
		if (data.tab === 'cannibalization') return { tone: 'warn', lead: `${n} search${rows.length === 1 ? ' is' : 'es are'} split between pages, about ${sum} clicks at stake; most on` };
		if (data.tab === 'decay') {
			const own = split.parts[0].value;
			return { tone: own ? 'bad' : 'warn', lead: `${n} page${rows.length === 1 ? '' : 's'} lost ${sum} clicks, ${own} more than ${own === 1 ? 'its' : 'their'} site did; most on` };
		}
		const drops = split.parts[0].value;
		return { tone: drops ? 'warn' : 'good', lead: `${drops} of ${n} unusual day${rows.length === 1 ? ' was a drop' : 's were drops'}; most on` };
	});
</script>

<PageHeader page="/portfolio" level={1} title="Portfolio" lead="One list of the same findings across all your sites.">
	<p>{PORTFOLIO_INTRO}</p>
	{#snippet actions()}<PeriodPicker days={data.days} latest={data.latest} />{/snippet}
</PageHeader>
<nav class="mb-3 flex flex-wrap gap-1 border-b" style="border-color:var(--border)">
	{#each tabs as [t, label]}
		<Tip interactive text={PORTFOLIO_TAB_EXPLAIN[t]}><a href="?tab={t}&days={data.days}" class="-mb-px border-b-2 px-3 py-2 text-[13px] {data.tab === t ? 'border-[color:var(--link)] font-medium' : 'border-transparent text-muted-foreground hover:text-foreground'}">{label}</a></Tip>
	{/each}
</nav>
{#if rows.length}
	{#if verdict}<Verdict tone={verdict.tone}>{verdict.lead} <span class="pii">{topSite?.label}</span>.</Verdict>{/if}
	<div class="stagger snap-row mb-3 grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.1fr)_minmax(0,1.1fr)]">
		<section class="card flex items-center gap-4 p-4" aria-label="Total">
			{#if data.tab === 'anomalies'}
				<ScoreRing value={split.parts[0].value} max={splitTotal || 1} size={72} color="var(--bad)" count={split.parts[0].value} sub="drops" title="{split.parts[0].value} of {splitTotal} unusual days were drops" />
			{:else}
				<ScoreRing value={topSite?.value ?? 0} max={total || 1} size={72} color="var(--chart-1)" label="{topShare}%" sub="top site" title="{topSite?.label ?? ''} holds {topShare}% of the {metric.label}" />
			{/if}
			<div class="min-w-0 text-sm">
				<div class="tnum text-xl font-semibold"><CountUp value={total} format={(v) => `${metric.key ? '≈ ' : ''}${fmtCompact(Math.round(v))}`} /></div>
				<div class="text-xs text-muted-foreground">{metric.label}{metric.key ? `, across ${rows.length.toLocaleString('en-US')} rows` : ''}</div>
				<div class="mt-1.5 truncate text-xs text-muted-foreground">{bySite.length} site{bySite.length === 1 ? '' : 's'} · most in <span class="pii text-foreground">{topSite?.label}</span></div>
			</div>
		</section>
		<section class="card p-4" aria-labelledby="pf-site-h">
			<h2 id="pf-site-h" class="mb-2 text-sm font-medium">{metric.short} by site</h2>
			<BarList items={bySite} limit={3} format={(v) => fmtCompact(Math.round(v))} />
		</section>
		<section class="card p-4" aria-labelledby="pf-split-h">
			<h2 id="pf-split-h" class="mb-2 flex items-center gap-1 text-sm font-medium">{split.title} <span class="font-normal text-muted-foreground">· {splitTotal.toLocaleString('en-US')} rows</span><InfoTip class="ml-auto" label="What this tab lists" text={PORTFOLIO_TAB_EXPLAIN[data.tab]} /></h2>
			<SegBar parts={split.parts} title={split.title} />
		</section>
	</div>
{:else}
	<p class="mb-3 max-w-3xl text-xs text-muted-foreground">{PORTFOLIO_TAB_EXPLAIN[data.tab]}</p>
{/if}
{#key data.tab}
	<DataTable rows={data.rows as Record<string, any>[]} cols={colsByTab[data.tab]} sortKey={sortKeyByTab[data.tab]} pageSize={20} name="portfolio-{data.tab}" empty="Nothing found across your sites for this period." />
{/key}
<p class="mt-3 inline-flex items-center gap-1 text-xs text-muted-foreground">How these are worked out <InfoTip label="How these are worked out" text="Each site is analysed on its own CTR curve and brand terms, then results are merged. Cannibalization shows only high-severity cases here; open a site for the full list." /></p>
