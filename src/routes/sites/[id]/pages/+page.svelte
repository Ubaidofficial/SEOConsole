<script lang="ts">
	import PageHeader from '$lib/components/PageHeader.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import Delta from '$lib/components/Delta.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import { Download } from '@lucide/svelte';
	import { page } from '$app/state';
	import DataTable from '$lib/components/DataTable.svelte';
	import AnonNote from '$lib/components/AnonNote.svelte';
	import Chart from '$lib/components/Chart.svelte';
	import SectionTabs from '$lib/components/SectionTabs.svelte';
	import SavedViews from '$lib/components/SavedViews.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import { POSITION_BUCKETS } from '$lib/plan';
	import { fmtCompact } from '$lib/format';
	import { goto } from '$app/navigation';
	import { fmtInt } from '$lib/format';
	let { data } = $props();
	/** Export CSV keeps this page's filters and its period (`days` or `from`), so the download holds what the table holds. */
	const exportQuery = (dim: string) => { const u = new URLSearchParams(page.url.searchParams); u.set('dim', dim); if (!u.has('from')) u.set('days', String(data.days)); return u.toString(); };
	let open = $state<string | null>(null);
	let history = $state<any[]>([]);
	/** The open page's searches over the selected period, for its detail panel. */
	let searches = $state<{ query: string; clicks: number; impressions: number; position: number | null }[] | null>(null);
	async function toggle(row: { url: string; gClicks: number | null }) {
		if (row.gClicks == null) return; // the full-history chart is Search Console's
		if (open === row.url) return (open = null);
		open = row.url;
		searches = null;
		const [h, q] = await Promise.all([
			fetch(`/sites/${page.params.id}/history?kind=page&value=${encodeURIComponent(row.url)}&days=480`).then((r) => r.json()),
			fetch(`/sites/${page.params.id}/history?kind=queries&value=${encodeURIComponent(row.url)}&period=${data.days}`).then((r) => (r.ok ? r.json() : []))
		]);
		history = h;
		searches = q;
	}
	// One header band and tint per source.
	// Colours follow the dashboard's sources: Google green, GA4 orange, Bing blue.
	const T = { group: 'GA4 · all traffic', groupColor: 'var(--src-ga4)' };
	const G = { group: 'Google', groupColor: 'var(--src-gsc)' };
	const B = { group: 'Bing', groupColor: 'var(--src-bing)' };
	const A = { group: 'GA4 · Google organic', groupColor: 'var(--src-ga4)' };
	const AI = { group: 'AI assistants · GA4', groupColor: '#6366f1' };
	const C = { group: 'Clarity · last 24 h', groupColor: '#7c3aed' };
	let view = $state('');
	const allCols = $derived([
		{ key: 'path', label: 'Page', type: 'link' as const, href: (r: { url: string }) => r.url, display: (r: { path: string }) => r.path },
		// Views work for any period (stored by day); sessions and top channel only for the preset lengths GA4 landing pages are pulled for.
		...(data.sources.views.hasData
			? [
					{ key: 'tViews', label: 'Views', type: 'int' as const, bar: true, deltaKey: 'tViewsD', title: 'GA4 page views: every view of this page from any channel, not only the visits that started on it, with the change against the previous period', ...T },
					{ key: 'title', label: 'Page title', type: 'text' as const, title: 'The title GA4 recorded most often for this page over the last 28 days', ...T }
				]
			: []),
		...(data.sources.all.hasData
			? [
					{ key: 'tSessions', label: 'Sessions', type: 'int' as const, bar: !data.sources.views.hasData, deltaKey: 'tSessionsD', title: 'Every GA4 session that landed on this page, from any channel (search, direct, social, referral, email, AI assistants…), with the change against the previous window', ...T },
					{ key: 'tTop', label: 'Top channel', type: 'text' as const, title: 'The GA4 channel group that sent the most sessions to this page', ...T }
				]
			: []),
		{ key: 'gClicks', label: 'Clicks', type: 'int' as const, bar: true, deltaKey: 'gClicksD', title: 'Google clicks, with the change against the previous period of the same length', ...G },
		{ key: 'gImpr', label: 'Impr.', type: 'int' as const, deltaKey: 'gImprD', title: 'Google impressions and their change', ...G },
		{ key: 'gCtr', label: 'CTR', type: 'pct' as const, ...G },
		{ key: 'gPos', label: 'Pos', type: 'pos' as const, title: 'Average Google position, weighted by impressions', ...G },
		{ key: 'gTrend', label: 'Trend', type: 'spark' as const, title: 'Google clicks by day over the period (shown for the 200 biggest pages)', ...G },
		...(data.sources.bing.hasData
			? [
					{ key: 'bClicks', label: 'Clicks', type: 'int' as const, deltaKey: 'bClicksD', title: 'Bing clicks, with the change against the previous period', ...B },
					{ key: 'bImpr', label: 'Impr.', type: 'int' as const, deltaKey: 'bImprD', ...B },
					{ key: 'bPos', label: 'Pos', type: 'pos' as const, title: 'Average Bing impression position', ...B }
				]
			: []),
		...(data.sources.ga4.hasData
			? [
					{ key: 'aSessions', label: 'Sessions', type: 'int' as const, deltaKey: 'aSessionsD', title: 'GA4 sessions that landed on this page from Google organic search', ...A },
					{ key: 'aEngaged', label: 'Engaged', type: 'pct' as const, title: 'Share of those sessions that were engaged', ...A },
					{ key: 'aKeyEvents', label: 'Key events', type: 'int' as const, deltaKey: 'aKeyEventsD', title: 'GA4 key events (conversions) from those sessions', ...A }
				]
			: []),
		...(data.sources.ai.hasData
			? [
					{ key: 'aiSessions', label: 'Sessions', type: 'int' as const, deltaKey: 'aiSessionsD', title: 'GA4 sessions that came from an AI assistant (ChatGPT, Perplexity, Gemini, Claude, Copilot, Meta AI) and landed on this page, with the change against the previous period', ...AI },
					{ key: 'aiEngaged', label: 'Engaged', type: 'pct' as const, title: 'Share of those AI-assistant sessions that GA4 counted as engaged', ...AI },
					{ key: 'aiTop', label: 'Top assistant', type: 'text' as const, title: 'The assistant that sent the most sessions to this page', ...AI }
				]
			: []),
		...(data.sources.clarity.hasData
			? [
					{ key: 'cSessions', label: 'Sessions', type: 'int' as const, title: 'Clarity sessions on this page in its latest 24-hour snapshot', ...C },
					{ key: 'cRage', label: 'Rage clicks', type: 'int' as const, title: 'Sessions with rage clicks (rapid repeated clicking) on this page', ...C },
					{ key: 'cDead', label: 'Dead clicks', type: 'int' as const, title: 'Sessions with dead clicks (clicks that did nothing) on this page', ...C }
				]
			: [])
	]);
	/** One source's columns at a time (plus a cross-source overview), instead of one table too wide to read. */
	type Col = (typeof allCols)[number];
	const has = $derived({ ga4: data.sources.views.hasData || data.sources.all.hasData || data.sources.ga4.hasData, bing: data.sources.bing.hasData, ai: data.sources.ai.hasData, clarity: data.sources.clarity.hasData });
	const views = $derived([
		{ id: 'overview', label: 'Overview' },
		{ id: 'google', label: 'Google' },
		...(has.ga4 ? [{ id: 'ga4', label: 'GA4' }] : []),
		...(has.bing ? [{ id: 'bing', label: 'Bing' }] : []),
		...(has.ai ? [{ id: 'ai', label: 'AI assistants' }] : []),
		...(has.clarity ? [{ id: 'clarity', label: 'Clarity' }] : [])
	]);
	const pick = (keys: string[]) => keys.map((k) => allCols.find((c: Col) => c.key === k)).filter((c): c is Col => !!c);
	const cols = $derived.by(() => {
		const page = ['path'];
		switch (view) {
			case 'google': return pick([...page, 'gClicks', 'gImpr', 'gCtr', 'gPos', 'gTrend']);
			case 'ga4': return pick([...page, 'tViews', 'title', 'tSessions', 'tTop', 'aSessions', 'aEngaged', 'aKeyEvents']);
			case 'bing': return pick([...page, 'bClicks', 'bImpr', 'bPos']);
			case 'ai': return pick([...page, 'aiSessions', 'aiEngaged', 'aiTop']);
			case 'clarity': return pick([...page, 'cSessions', 'cRage', 'cDead']);
			default: return pick([...page, 'tViews', 'tSessions', 'gClicks', 'gPos', 'bClicks', 'aKeyEvents', 'aiSessions']);
		}
	});
	const sortFor = $derived(view === 'google' ? 'gClicks' : view === 'bing' ? 'bClicks' : view === 'ai' ? 'aiSessions' : view === 'clarity' ? 'cSessions' : data.sources.views.hasData ? 'tViews' : 'gClicks');
	/** The summary row reads the same rows as the table: how concentrated Google's clicks are, where the pages rank, and what is moving. */
	const gRows = $derived(data.rows.filter((r) => r.gClicks != null));
	const gClicks = $derived(gRows.reduce((s, r) => s + (r.gClicks ?? 0), 0));
	const byClicks = $derived([...gRows].sort((a, b) => (b.gClicks ?? 0) - (a.gClicks ?? 0)));
	const topShare = $derived(gClicks ? Math.round(((byClicks[0]?.gClicks ?? 0) / gClicks) * 100) : 0);
	const top3Share = $derived(gClicks ? Math.round((byClicks.slice(0, 3).reduce((s, r) => s + (r.gClicks ?? 0), 0) / gClicks) * 100) : 0);
	const totalViews = $derived(data.rows.reduce((s, r) => s + (r.tViews ?? 0), 0));
	const bands = $derived(POSITION_BUCKETS.map((b, i) => ({ label: b.label, color: `var(--ord-${i + 1})`, ink: `var(--ord-ink-${i + 1})`, value: gRows.filter((r) => r.gPos != null && r.gPos > (POSITION_BUCKETS[i - 1]?.max ?? 0) && r.gPos <= b.max).length })));
	const moves = $derived([
		{ label: 'Rising', value: gRows.filter((r) => r.gClicksD != null && r.gClicksD > 0).length, color: 'var(--good)' },
		{ label: 'Flat', value: gRows.filter((r) => r.gClicksD === 0).length, color: 'var(--muted-foreground)' },
		{ label: 'Falling', value: gRows.filter((r) => r.gClicksD != null && r.gClicksD < 0).length, color: 'var(--bad)' },
		{ label: 'No change shown', value: gRows.filter((r) => r.gClicksD == null).length, color: 'var(--link)' }
	]);
	/** The opening sentence: how many pages gained and lost Google clicks, and the page that lost the most clicks. */
	const rising = $derived(moves[0].value);
	const falling = $derived(moves[2].value);
	const worst = $derived.by(() => {
		let best: { path: string; lost: number; delta: number } | null = null;
		for (const r of gRows) {
			// sized from the stored clicks before, so a page that fell to zero is the biggest loss when it lost the most
			if (r.gClicksD == null || r.gClicksD >= 0 || r.gClicks == null || r.gPrevClicks == null) continue;
			const lost = r.gPrevClicks - r.gClicks;
			if (!best || lost > best.lost) best = { path: r.path, lost, delta: r.gClicksD };
		}
		return best;
	});
	const notes = $derived(
		[
			!data.sources.google.comparable ? `Google: ${(data.sources.google.why ?? 'the previous period is not stored').replace(/^./, (c) => c.toLowerCase())}, so no changes are shown.` : '',
			data.sources.bing.linked && !data.sources.bing.hasData ? (data.sources.bing.synced ? 'Bing: no page data for this period.' : 'Bing is linked: its pages appear after the first Bing sync.') : data.sources.bing.hasData && !data.sources.bing.comparable ? 'Bing: stored history does not reach the previous period, so no Bing changes are shown.' : '',
			// Per-page GA4 sessions exist only for the preset lengths; another length is "not pulled", not "none" (the note below says so).
			data.sources.ga4.linked && !data.sources.ga4.hasData && !data.allPeriod ? '' : data.sources.ga4.linked && !data.sources.ga4.hasData ? (data.sources.ga4.synced ? 'GA4 Google organic: no landing sessions from Google organic search in this period.' : 'GA4 is linked: sessions per page appear after the first GA4 sync.') : data.sources.ga4.hasData && !data.sources.ga4.comparable ? 'GA4: the previous period is pulled with the next daily sync, so changes appear then.' : '',
			// AI-assistant pages are pulled with the same preset windows, so another length is "not pulled", not "no AI sessions".
			!data.allPeriod ? '' : data.sources.ai.status === 'failed' ? 'AI assistants: the last pull of the AI report from GA4 failed and will be retried, so no AI columns are shown (zeros would not be real).' : data.sources.ai.status === 'ok' && !data.sources.ai.hasData ? 'AI assistants: GA4 reported no sessions from ChatGPT, Perplexity, Gemini, Claude or Copilot in this period.' : data.sources.ai.hasData && !data.sources.ai.comparable ? 'AI assistants: no previous-period AI sessions are stored (the previous window arrives with the next daily GA4 pull, or it had none), so no AI changes are shown.' : '',
			data.sources.views.hasData && data.sources.views.window ? `GA4 views cover ${data.sources.views.window.start} to ${data.sources.views.window.end} (GA4's newest complete days)${data.sources.views.comparable ? '' : '; the previous period is not stored yet, so no view changes are shown'}${data.sources.views.truncated ? '. The first download hit GA4\'s row limit, so the oldest days are missing' : ''}.` : '',
			data.sources.all.hasData && data.sources.all.window ? `GA4 all traffic covers ${data.sources.all.window.start} to ${data.sources.all.window.end} (GA4's own newest days)${data.sources.all.comparable ? '' : '; the previous window is not stored yet, so no changes are shown'}.` : data.sources.all.linked && !data.allPeriod ? `GA4 sessions per page (all traffic, Google organic and AI assistants) are pulled for ${data.periods.join(', ')}-day periods only; pick one of those to see them. Views work for any period.` : '',
			data.sources.clarity.hasData ? `Clarity covers only the last 24 hours (snapshot of ${data.sources.clarity.day}), not the selected period.` : ''
		].filter(Boolean)
	);
</script>

<PageHeader tab="/pages" title="Pages" lead="Every source side by side, per page. Arrows: change vs the previous period; a dash: no data.">
	<p>Every source side by side, joined on the page's path (so www, http and https variants count as one page). Arrows show the change against the previous period; a dash means that source has nothing for the page. The first group, GA4 all traffic, shows page views (every view of the page from any channel, for any period) with the page's title in GA4, and, for the 7, 28, 90, 180 and 480-day periods, the sessions that landed on the page and the channel that sent most of them. The second GA4 group counts Google-organic sessions only: sessions and clicks are different measurements, so expect them close, not equal. The AI group counts GA4 sessions whose referrer is an AI assistant; an assistant that sends no referrer shows up as Direct and is not counted, so treat it as a floor. It does not include citations or bot crawls.</p>
	{#snippet actions()}
		<a class="btn btn-primary btn-sm" href="/sites/{page.params.id}/export?{exportQuery('page')}"><Download class="size-3.5" aria-hidden="true" />Export CSV</a>
	{/snippet}
</PageHeader>
{#if gRows.length}
	{#if rising + falling}
		<Verdict tone={falling > rising ? 'warn' : 'info'}>{rising} page{rising === 1 ? '' : 's'} gained Google clicks and {falling} lost some{#if worst}; the biggest loss is <span class="pii">{worst.path}</span> <Delta value={worst.delta} />{/if}.</Verdict>
	{:else if data.sources.google.comparable && moves[1].value}
		<Verdict tone="good" text="No page gained or lost Google clicks against the period before." />
	{:else if data.sources.google.comparable}
		<Verdict tone="info" text="No page had enough Google clicks in the period before to call a change, so none is called rising or falling." />
	{/if}
	<div class="stagger snap-row mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
		<section class="card flex items-center gap-4 p-4 sm:col-span-2 lg:col-span-1" aria-label="Clicks">
			<ScoreRing value={top3Share} size={68} color="var(--chart-1)" label="{top3Share}%" sub="top 3" title="The 3 biggest pages bring {top3Share}% of Google's clicks" />
			<div class="min-w-0 text-xs text-muted-foreground">
				<div class="text-sm text-foreground"><b class="tnum">{data.rows.length.toLocaleString('en-US')}</b> pages · <b class="tnum">{fmtCompact(gClicks)}</b> Google clicks</div>
				{#if totalViews}<div class="tnum mt-0.5">{fmtCompact(totalViews)} GA4 views</div>{/if}
				<div class="mt-1 truncate">Biggest page <span class="pii text-foreground">{byClicks[0]?.path}</span> brings {topShare}%</div>
			</div>
		</section>
		<section class="card p-4" aria-labelledby="pg-pos-h">
			<h2 id="pg-pos-h" class="mb-2 text-sm font-medium">Where the pages rank <span class="font-normal text-muted-foreground">· Google</span></h2>
			<SegBar tall={false} title="Pages by average Google position" format={(v) => `${v} page${v === 1 ? '' : 's'}`} parts={bands} />
		</section>
		<section class="card p-4" aria-labelledby="pg-move-h">
			<h2 id="pg-move-h" class="mb-2 text-sm font-medium">Google clicks against the previous period</h2>
			<SegBar tall={false} title="Pages by change in Google clicks" format={(v) => `${v} page${v === 1 ? '' : 's'}`} parts={moves} />
		</section>
	</div>
{/if}
<div class="mb-2 flex flex-wrap items-center gap-2">
	<div class="[&>div]:mb-0"><SectionTabs bind:value={view} label="Columns" tabs={views} /></div>
	{#if data.pageGroups.length}<select class="input" aria-label="Page group" value={data.group ? String(data.group) : ''} onchange={(e) => { const u = new URL(page.url); const v = e.currentTarget.value; v ? u.searchParams.set('group', v) : u.searchParams.delete('group'); goto(u.pathname + u.search, { keepFocus: true, noScroll: true }); }}><option value="">All pages</option>{#each data.pageGroups as g}<option value={String(g.id)}>{g.name}</option>{/each}</select>{/if}
	{#if data.groupMissing}<StatusPill tone="bad">That page group no longer exists.</StatusPill>{/if}
	{#if notes.length}
		<details class="text-xs text-muted-foreground open:order-last open:basis-full">
			<summary class="cursor-pointer select-none hover:text-foreground">Date ranges and data notes ({notes.length})</summary>
			{#each notes as n}<p class="mt-1">{n}</p>{/each}
		</details>
	{/if}
	<div class="min-w-0 sm:ml-auto [&>div]:mb-0"><SavedViews views={data.views} canSave={page.data.user?.role !== 'viewer'} /></div>
</div>
{#if view === 'google' || view === 'overview' || view === ''}<AnonNote share={data.anonShare} />{/if}
{#key view}<DataTable rows={data.rows} {cols} sortKey={sortFor} onRowClick={toggle} pageSize={20} name="pages" empty="No page data yet." initialFilter={page.url.searchParams.get('q') ?? ''} />{/key}
{#if open}
	<div class="card mt-3 p-4">
		<div class="mb-2 flex flex-wrap items-center gap-2">
			<div class="pii min-w-0 flex-1 truncate font-medium">{open}</div>
			<a class="btn btn-xs" href="/sites/{page.params.id}/inspect?url={encodeURIComponent(open)}">Inspect</a>
			<a class="btn btn-xs" href="/sites/{page.params.id}/brief?page={encodeURIComponent(open)}">Content brief</a>
			<a class="btn btn-xs" href="/sites/{page.params.id}/onpage?url={encodeURIComponent(open)}">On-page</a>
		</div>
		<Chart data={history} defaultMetrics={['clicks', 'position']} height={220} />
		<h3 class="mt-4 mb-1.5 text-sm font-medium">Searches it is shown for <span class="font-normal text-muted-foreground">· last {data.days} days, top 10</span></h3>
		{#if searches === null}<p class="text-xs text-muted-foreground">Loading…</p>
		{:else if !searches.length}<p class="text-xs text-muted-foreground">No search showed this page in the period.</p>
		{:else}
			<ul class="divide-y text-sm">
				{#each searches as s (s.query)}
					<li class="flex items-center gap-3 py-1.5">
						<a class="pii min-w-0 flex-1 truncate hover:underline" href="/sites/{page.params.id}/brief?q={encodeURIComponent(s.query)}&page={encodeURIComponent(open)}" title="Content brief for this search and page">{s.query}</a>
						<span class="tnum w-16 text-right text-xs text-muted-foreground">{fmtInt(s.clicks)} clicks</span>
						<span class="tnum hidden w-24 text-right text-xs text-muted-foreground sm:inline">{fmtInt(s.impressions)} impr.</span>
						<span class="tnum w-12 text-right text-xs">{s.position == null ? '–' : s.position.toFixed(1)}</span>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
{/if}
