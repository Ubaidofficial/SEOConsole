<script lang="ts">
	import InfoTip from '$lib/components/InfoTip.svelte';
	import Explainer from '$lib/components/Explainer.svelte';
	import DataTable from '$lib/components/DataTable.svelte';
	import { fmtInt, fmtSigned, fmtCompact } from '$lib/format';
	import { isBranded } from '$lib/analytics';
	import { page } from '$app/state';
	import { enhance } from '$app/forms';
	import RuleGroupEditor from '$lib/components/RuleGroupEditor.svelte';
	import Chart from '$lib/components/Chart.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import Delta from '$lib/components/Delta.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import { Sparkles, Plus, FolderTree, Tags, Languages, Swords, CalendarRange } from '@lucide/svelte';
	import Donut from '$lib/components/viz/Donut.svelte';
	import BarList from '$lib/components/viz/BarList.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import { privacy } from '$lib/privacy.svelte';
	let { data, form } = $props();
	let suggesting = $state(false);
	const isAdmin = $derived(page.data.user?.role === 'owner' || page.data.user?.role === 'admin');
	let editing = $state<number | 'new' | null>(null);
	let chartFor = $state<{ id: number; name: string } | null>(null);
	let chart = $state<any[]>([]);
	const canEdit = $derived(page.data.user?.role !== 'viewer');
	async function showChart(row: { id: number | null; name: string }) {
		if (row.id == null || !data.mine) return;
		if (chartFor?.id === row.id) return (chartFor = null);
		chartFor = { id: row.id, name: row.name };
		chart = await fetch(`/sites/${page.params.id}/history?kind=group&type=${data.mine.kind}&value=${row.id}&days=480`).then((r) => r.json());
	}
	const views = [['buckets', 'Keyword buckets'], ['pagegroups', 'Page groups'], ['folders', 'URL folders'], ['topics', 'Topic clusters'], ['heatmap', 'Decay heatmap'], ['locales', 'Locales & countries']] as const;
	const href = (o: Record<string, string | number>) => `?${new URLSearchParams({ days: String(data.days), view: data.view, depth: String(data.depth), by: data.by, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, String(v)])) })}`;
	const monthLabel = (m: string) => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
	const cell = (v: number, max: number) => (max > 0 ? Math.min(1, v / max) : 0);
	const fmtCompactInt = (n: number) => fmtCompact(Math.round(n));
	const SHARE_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--violet)', 'var(--warn)'];
	/** The five biggest parts by value and the rest as one: for a donut of things that do not overlap (folders, topic clusters). */
	function top5<T>(list: T[], label: (x: T) => string, value: (x: T) => number) {
		const sorted = [...list].sort((a, b) => value(b) - value(a));
		const rest = sorted.slice(5).reduce((a, x) => a + value(x), 0);
		return [...sorted.slice(0, 5).map((x, i) => ({ label: label(x), value: value(x), color: SHARE_COLORS[i] })), ...(rest > 0 ? [{ label: 'Other', value: rest, color: 'var(--muted-foreground)' }] : [])];
	}
	/** For the opening sentences: how many rows gained and lost clicks, and the one that lost the most clicks (not the biggest %, which a tiny group wins). */
	function moveSummary<T extends { deltaPct: number | null; clicks: number; prevClicks: number }>(rows: T[]) {
		const withD = rows.filter((r) => r.deltaPct != null);
		const up = withD.filter((r) => (r.deltaPct ?? 0) > 0).length;
		const down = withD.filter((r) => (r.deltaPct ?? 0) < 0);
		const worst = down.reduce<T | null>((w, r) => (!w || r.prevClicks - r.clicks > w.prevClicks - w.clicks ? r : w), null);
		return { compared: withD.length, up, down: down.length, worst };
	}
</script>

<PageHeader tab="/groups" title="Groups" lead="Which part of the site is growing or shrinking: your buckets and groups, folders and topics.">
	{#snippet actions()}
		{#if data.mine && canEdit}
			<form method="POST" action="?/suggest" use:enhance={() => { suggesting = true; return async ({ update }) => { await update({ reset: false }); suggesting = false; }; }}><button class="btn btn-sm" disabled={suggesting} title={data.aiReady ? 'Your AI provider (the one Ask uses) reads your top searches and pages and proposes buckets, page groups and brand terms. Nothing is saved until you tick and add.' : 'Proposes buckets from your topic clusters and page groups from your folders. Set up Ask to have an AI propose them.'}><Sparkles class="size-3.5" />{suggesting ? 'Suggesting…' : data.aiReady ? 'Suggest with AI' : 'Suggest'}</button></form>
			{#if editing !== 'new'}<button class="btn btn-primary btn-sm" onclick={() => (editing = 'new')}><Plus class="size-3.5" />{data.mine.kind === 'bucket' ? 'New bucket' : 'New page group'}</button>{/if}
		{/if}
	{/snippet}
</PageHeader>

<div class="mb-4 flex flex-wrap items-center gap-3">
	<nav class="seg" aria-label="Group views">
		{#each views as [v, label]}<a class="seg-item {data.view === v ? 'seg-on' : ''}" aria-current={data.view === v ? 'page' : undefined} href={href({ view: v })} data-sveltekit-noscroll>{label}</a>{/each}
	</nav>
	{#if data.view === 'folders' || (data.view === 'heatmap' && data.by === 'group')}
		<span class="text-xs text-muted-foreground">Folder depth</span>
		<nav class="seg" aria-label="Folder depth">{#each [1, 2, 3] as d}<a class="seg-item {data.depth === d ? 'seg-on' : ''}" aria-current={data.depth === d ? 'page' : undefined} href={href({ depth: d })} data-sveltekit-noscroll>{d}</a>{/each}</nav>
	{/if}
</div>

{#if data.mine}
	{@const bucket = data.mine.kind === 'bucket'}
	<p class="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground">Click a row for its daily chart <InfoTip label="How rows are sorted in" text={bucket ? 'Searches sorted into topics by your own rules. A search can sit in several buckets.' : 'Pages sorted into sections by your own rules on the path. A page can sit in several groups.'} /></p>
	{#if form?.suggestions}
		{@const sg = form.suggestions}
		<section class="card mb-4 p-4" aria-labelledby="sg-h">
			<div class="mb-2 flex flex-wrap items-center gap-x-3"><h3 id="sg-h" class="flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-violet" aria-hidden="true"><Sparkles class="size-3.5" /></span>Suggestions</h3><span class="text-xs text-muted-foreground">{sg.source === 'ai' ? 'from AI' : 'from your topic clusters and folders'} · tick what to keep</span></div>
			{#if sg.note}<p class="mb-3 text-xs text-muted-foreground">{sg.note}</p>{/if}
			{#if sg.brandTerms.length}
				<form method="POST" action="?/useBrand" use:enhance class="mb-4 flex flex-wrap items-center gap-2 text-sm">
					<span class="text-muted-foreground">Brand terms:</span>
					{#each sg.brandTerms as t}<label class="chip gap-1.5"><input type="checkbox" name="term" value={t} checked />{t}</label>{/each}
					{#if isAdmin}<button class="btn btn-sm">Use as brand terms</button>{:else}<span class="text-xs text-muted-foreground">An admin can set these in Settings.</span>{/if}
				</form>
			{/if}
			<form method="POST" action="?/acceptSuggestions" use:enhance={() => async ({ update }) => { await update(); }} class="grid gap-4 lg:grid-cols-3">
				{#each [['bucket', 'Keyword buckets', sg.buckets, 'searches'], ['pages', 'Page groups', sg.pageGroups, 'pages']] as const as [kind, label, list, unit]}
					<div class="min-w-0 {kind === 'bucket' ? 'lg:col-span-2' : ''}">
						<h4 class="mb-1.5 text-sm font-medium">{label} <span class="tnum font-normal text-muted-foreground">· {list.length}</span></h4>
						{#if list.length}
							<ul class="grid grid-cols-1 gap-x-4 gap-y-1.5 {kind === 'bucket' ? 'sm:grid-cols-2' : ''}">
								{#each list as x}
									<li><label class="flex items-start gap-2 text-sm"><input type="checkbox" name="pick" value={JSON.stringify({ kind, name: x.name, set: x.set })} checked class="mt-1" /><span class="min-w-0 flex-1"><b class="font-medium">{x.name}</b> <span class="tnum text-xs text-muted-foreground">· {x.matches} {unit}, {x.clicks.toLocaleString('en-US')} clicks</span><span class="pii block truncate text-xs text-muted-foreground">{x.examples.join(' · ')}</span></span></label></li>
								{/each}
							</ul>
						{:else}<p class="text-xs text-muted-foreground">None to suggest.</p>{/if}
					</div>
				{/each}
				{#if sg.buckets.length + sg.pageGroups.length}<div class="lg:col-span-3"><button class="btn btn-primary"><Plus class="size-3.5" />Add the ticked ones</button></div>{/if}
			</form>
		</section>
	{/if}
	{#if editing === 'new'}<div class="mb-4"><RuleGroupEditor kind={data.mine.kind} onDone={() => (editing = null)} /></div>{/if}
	{#if data.mine.rows.length}
		{@const named = data.mine.rows.filter((r) => r.id != null)}
		{@const none = data.mine.rows.find((r) => r.id == null)}
		{@const moves = named.filter((r) => r.deltaPct != null).sort((x, y) => (y.deltaPct ?? 0) - (x.deltaPct ?? 0))}
		{@const maxMove = Math.max(0.01, ...moves.map((r) => Math.min(1, Math.abs(r.deltaPct ?? 0))))}
		{@const tracked = data.mine.groups.filter((g) => g.track).length}
		{@const ms = moveSummary(named)}
		{#if data.mine.comparable && ms.compared}
			{@const unit = bucket ? 'bucket' : 'page group'}
			{#if ms.worst}
				<Verdict tone={ms.down > ms.up ? 'warn' : 'info'}>{ms.up} {unit}{ms.up === 1 ? '' : 's'} gained clicks and {ms.down} lost some; {ms.worst.name} fell most <Delta value={ms.worst.deltaPct} />.</Verdict>
			{:else}
				<Verdict tone="good" text="No {unit} lost clicks against the previous {data.days} days." />
			{/if}
		{/if}
		<!-- At a glance: how many, what sits in none, and which ones grow or shrink. -->
		<div class="snap-row mb-4 grid grid-cols-1 gap-3 md:grid-cols-3 xl:grid-cols-4">
			<section class="card flex items-center gap-4 p-4" aria-labelledby="mine-h">
				<span class="ibadge ibadge-lg tone-blue" aria-hidden="true">{#if bucket}<Tags class="size-5" />{:else}<FolderTree class="size-5" />{/if}</span>
				<div class="min-w-0 text-sm">
					<h3 id="mine-h" class="font-medium"><span class="tnum text-2xl font-semibold tracking-tight"><CountUp value={named.length} /></span> {bucket ? (named.length === 1 ? 'bucket' : 'buckets') : named.length === 1 ? 'page group' : 'page groups'}</h3>
					{#if bucket}<div class="tnum text-xs text-muted-foreground">{tracked} rank-tracked</div>{/if}
					{#if none}<div class="tnum mt-0.5 text-xs text-muted-foreground">{bucket ? 'In no bucket' : 'In no group'}: {none.members.toLocaleString('en-US')} {bucket ? 'searches' : 'pages'}, {none.clicks.toLocaleString('en-US')} clicks.</div>{/if}
				</div>
			</section>
			<section class="card min-w-0 p-4 md:col-span-2 xl:col-span-3" aria-labelledby="moves-h">
				<h3 id="moves-h" class="mb-2 text-sm font-medium">Clicks against the previous {data.days} days</h3>
				{#if !data.mine.comparable}<p class="text-xs text-warn">Change against the previous period is hidden: that period is not downloaded yet.</p>
				{:else if moves.length}
					<ul class="grid grid-cols-1 gap-x-6 gap-y-1.5 text-xs sm:grid-cols-2 2xl:grid-cols-3">
						{#each moves as r (r.id)}
							{@const d = r.deltaPct ?? 0}
							<li class="grid grid-cols-[minmax(0,7rem)_1fr_4.75rem] items-center gap-2" title="{r.name}: {fmtInt(r.prevClicks)} → {fmtInt(r.clicks)} clicks">
								<span class="truncate">{r.name}</span>
								<span class="relative h-2 rounded-full bg-muted" aria-hidden="true"><span class="absolute inset-y-0 left-1/2 w-px bg-border"></span><span class="absolute inset-y-0 {d >= 0 ? 'left-1/2 rounded-r-full' : 'right-1/2 rounded-l-full'}" style="width:{Math.max(1, (Math.min(1, Math.abs(d)) / maxMove) * 50)}%;background:{d >= 0 ? 'var(--good)' : 'var(--bad)'}"></span></span>
								<span class="text-right font-medium"><Delta value={d} /></span>
							</li>
						{/each}
					</ul>
				{:else}<p class="text-xs text-muted-foreground">No clicks to compare yet.</p>{/if}
			</section>
		</div>
		<DataTable rows={named} onRowClick={showChart} pageSize={10} cols={[{ key: 'name', label: bucket ? 'Bucket' : 'Group', type: 'text', pii: false }, { key: 'members', label: bucket ? 'Searches' : 'Pages', type: 'int' }, { key: 'clicks', label: 'Clicks', type: 'int', bar: true }, { key: 'deltaPct', label: 'Δ clicks', type: 'delta' }, { key: 'impressions', label: 'Impressions', type: 'int' }, { key: 'ctr', label: 'CTR', type: 'pct' }, { key: 'position', label: 'Position', type: 'pos' }, { key: 'summary', label: 'Rules', type: 'text', pii: true }]} sortKey="clicks" />
		{#if chartFor}
			<div class="card mt-3 p-4">
				<div class="mb-2 flex flex-wrap items-center gap-2"><span class="font-medium">{chartFor.name}</span><span class="text-xs text-muted-foreground">all stored history</span>
					<a class="btn btn-sm ml-auto" href="{bucket ? 'queries' : 'pages'}?days={data.days}&{bucket ? 'bucket' : 'group'}={chartFor.id}">Open in {bucket ? 'Queries' : 'Pages'}</a>
				</div>
				<Chart data={chart} defaultMetrics={['clicks', 'position']} height={220} />
			</div>
		{/if}
		<h3 class="mt-6 mb-2 flex items-center gap-2 text-sm font-medium"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true">{#if bucket}<Tags class="size-3.5" />{:else}<FolderTree class="size-3.5" />{/if}</span>{bucket ? 'Your buckets' : 'Your page groups'}</h3>
		<ul class="grid grid-flow-row-dense grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
			{#each data.mine.groups as g (g.id)}
				<li class="card min-w-0 px-3 py-2.5 {editing === g.id ? 'sm:col-span-2 lg:col-span-3 xl:col-span-4' : ''}">
					<div class="flex min-w-0 items-baseline gap-2 text-sm">
						<span class="truncate font-medium">{g.name}</span>
						<a class="shrink-0 text-xs text-muted-foreground hover:underline" href="{bucket ? 'queries' : 'pages'}?days={data.days}&{bucket ? 'bucket' : 'group'}={g.id}">open in {bucket ? 'Queries' : 'Pages'}</a>
					</div>
					{#if bucket}<a class="text-xs text-muted-foreground hover:underline {g.track ? '' : 'opacity-70'}" href="rank?days={data.days}" title="Its 8 biggest searches are followed on the Rank tracking tab">{g.track ? 'top 8 rank-tracked' : 'not rank-tracked'}</a>{/if}
					{#if canEdit}
						<div class="mt-1.5 flex flex-wrap items-center gap-1.5">
							{#if bucket}<form method="POST" action="?/toggleTrack" use:enhance><input type="hidden" name="id" value={g.id} /><input type="hidden" name="on" value={g.track ? '0' : '1'} /><button class="btn btn-xs" aria-pressed={g.track}>{g.track ? 'Stop tracking' : 'Track top 8'}</button></form>{/if}
							<button class="btn btn-xs" onclick={() => (editing = editing === g.id ? null : g.id)}>{editing === g.id ? 'Close' : 'Edit'}</button>
							<form method="POST" action="?/deleteGroup" use:enhance><input type="hidden" name="id" value={g.id} /><button class="btn btn-xs btn-ghost">Remove</button></form>
						</div>
					{/if}
					{#if editing === g.id}<div class="mt-2"><RuleGroupEditor kind={data.mine.kind} group={g} onDone={() => (editing = null)} /></div>{/if}
				</li>
			{/each}
		</ul>
	{:else if editing !== 'new'}
		<div class="card"><EmptyState compact icon={bucket ? Tags : FolderTree} tone="blue" title={bucket ? 'No keyword buckets yet.' : 'No page groups yet.'} text={bucket ? 'A bucket gathers searches about one topic, such as everything containing “shoe” but not “repair”.' : 'A group gathers a section of the site, such as every path starting with /blog/.'}>
			{#if canEdit}<button class="btn btn-primary btn-sm" onclick={() => (editing = 'new')}><Plus class="size-3.5" />{bucket ? 'New bucket' : 'New page group'}</button>{/if}
		</EmptyState></div>
	{/if}
{:else if data.view === 'folders' && data.groups}
	<Explainer lead="Pages grouped by the folder they live in, compared with the previous {data.days} days.">
	<p>Pages grouped by the folder they live in (<code>/blog/post</code> → <code>/blog/</code>); pages directly under the root share “/”. Compared with the previous {data.days} days. Use it to see which section of the site is growing or shrinking, rather than reading page by page.</p>
</Explainer>
	{#if data.comparable === false}<p class="mb-2 text-xs text-warn">Change against the previous period is hidden: {data.reason}</p>
	{:else}
		{@const fs = moveSummary(data.groups)}
		{#if fs.worst}
			<Verdict tone={fs.down > fs.up ? 'warn' : 'info'}>{fs.up} folder{fs.up === 1 ? '' : 's'} gained clicks and {fs.down} lost some; <span class="pii">{fs.worst.key}</span> fell most <Delta value={fs.worst.deltaPct} />.</Verdict>
		{:else if fs.compared}
			<Verdict tone="good" text="No folder lost clicks against the previous {data.days} days." />
		{/if}
	{/if}
	<div class="grid grid-cols-1 gap-4 {data.groups.length ? 'lg:grid-cols-[18rem_minmax(0,1fr)]' : ''}">
		{#if data.groups.length}
			{@const parts = top5(data.groups, (g) => g.key, (g) => g.clicks)}
			{@const sumClicks = data.groups.reduce((a, g) => a + g.clicks, 0)}
			<section class="card min-w-0 self-start p-4" aria-labelledby="fold-h">
				<h3 id="fold-h" class="mb-3 text-sm font-medium">Clicks by folder <span class="tnum font-normal text-muted-foreground">· {fmtCompactInt(sumClicks)}</span></h3>
				<!-- folder paths are blurred in privacy mode, so the bar's own hover names stand in for them there -->
				<SegBar title="Clicks by folder" legend={false} parts={parts.map((x, i) => ({ ...x, label: privacy.on ? `Folder ${i + 1}` : x.label }))} />
				<ul class="mt-3 space-y-1.5 text-sm">
					{#each parts as x (x.label)}<li class="flex items-baseline gap-2"><span class="size-2.5 shrink-0 rounded-sm" style="background:{x.color}" aria-hidden="true"></span><span class="min-w-0 truncate {x.label === 'Other' ? '' : 'pii'}" title={x.label}>{x.label}</span><span class="tnum ml-auto font-semibold">{sumClicks ? Math.round((x.value / sumClicks) * 100) : 0}%</span></li>{/each}
				</ul>
			</section>
		{/if}
		<div class="min-w-0"><DataTable rows={data.groups} pageSize={15} cols={[{ key: 'key', label: 'Folder', type: 'text', pii: true }, { key: 'pages', label: 'Pages', type: 'int' }, { key: 'clicks', label: 'Clicks', type: 'int', bar: true }, { key: 'deltaPct', label: 'Δ clicks', type: 'delta' }, { key: 'impressions', label: 'Impressions', type: 'int' }, { key: 'position', label: 'Position', type: 'pos' }]} sortKey="clicks" /></div>
	</div>
{:else if data.view === 'topics' && data.topics}
	<Explainer lead="Queries grouped by their most telling shared word.">
	<p>Queries grouped by their most telling shared word (brand terms and words in nearly every query are skipped). It is a transparent word match, not a semantic model, so queries that mean the same with different words are not merged.
		{(data.topics.unclusteredShare * 100).toFixed(0)}% of impressions sit in queries outside any cluster.</p>
</Explainer>
	<div class="grid grid-cols-1 gap-4 {data.topics.clusters.length ? 'lg:grid-cols-[18rem_minmax(0,1fr)]' : ''}">
		{#if data.topics.clusters.length}
			<section class="card min-w-0 self-start p-4" aria-labelledby="topic-h">
				<div class="mb-4 flex items-center gap-3">
					<ScoreRing value={(1 - data.topics.unclusteredShare) * 100} size={56} color="var(--chart-1)" label="{((1 - data.topics.unclusteredShare) * 100).toFixed(0)}%" title="{((1 - data.topics.unclusteredShare) * 100).toFixed(0)}% of impressions in a cluster" />
					<div class="text-xs text-muted-foreground">of impressions are in a cluster, {(data.topics.unclusteredShare * 100).toFixed(0)}% outside any</div>
				</div>
				<h3 id="topic-h" class="mb-3 text-sm font-medium">Clicks by topic</h3>
				<Donut size={104} capitalize={false} center={fmtCompactInt(data.topics.clusters.reduce((a, c) => a + c.clicks, 0))} sub="clicks" parts={top5(data.topics.clusters, (c) => c.topic, (c) => c.clicks)} />
			</section>
		{/if}
		<div class="min-w-0"><DataTable rows={data.topics.clusters.map((c) => ({ ...c, examples: c.top.join(' · ') }))} pageSize={15} cols={[{ key: 'topic', label: 'Topic word', type: 'text' }, { key: 'queries', label: 'Queries', type: 'int' }, { key: 'clicks', label: 'Clicks', type: 'int', bar: true }, { key: 'impressions', label: 'Impressions', type: 'int' }, { key: 'position', label: 'Position', type: 'pos' }, { key: 'examples', label: 'Top queries', type: 'text', pii: (r: { top: string[] }) => r.top.some((q) => isBranded(q, data.brandTerms ?? [])) }]} sortKey="clicks" empty="Not enough queries to form clusters yet." /></div>
	</div>
{:else if data.view === 'heatmap' && data.heatmap}
	<div class="mb-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
		<span>Rows:</span>
		<span class="seg"><a class="seg-item {data.by === 'group' ? 'seg-on' : ''}" aria-current={data.by === 'group' ? 'page' : undefined} href={href({ by: 'group' })} data-sveltekit-noscroll>Folders</a><a class="seg-item {data.by === 'page' ? 'seg-on' : ''}" aria-current={data.by === 'page' ? 'page' : undefined} href={href({ by: 'page' })} data-sveltekit-noscroll>Pages</a></span>
		<span class="ml-2">Complete calendar months only (a part-month would look like a collapse). Each row is shaded against its own best month, so a fading row lightens to the right.</span>
	</div>
	{#if data.heatmap.months.length < 2 || !data.heatmap.rows.length}
		<EmptyState icon={CalendarRange} title="Needs at least two complete months of stored history." text="The app is still downloading it, or the site is new." />
	{:else}
		{@const faded = data.heatmap.rows.filter((r) => r.fromPeakPct != null && r.fromPeakPct <= -0.5)}
		{@const noun = data.by === 'group' ? 'folder' : 'page'}
		{#if faded.length}
			{@const worst = faded.reduce((w, r) => ((r.fromPeakPct ?? 0) < (w.fromPeakPct ?? 0) ? r : w))}
			<Verdict tone="warn">{faded.length} {noun}{faded.length === 1 ? '' : 's'} earned half or less of {faded.length === 1 ? 'its' : 'their'} best month last month; the furthest down is <span class="pii">{worst.key.replace(/^https?:\/\/(www\.)?/, '')}</span>.</Verdict>
		{:else}
			<Verdict tone="good" text="No {noun} has fallen to half of its best month: no slow slide to chase." />
		{/if}
		<div class="card overflow-x-auto">
			<table class="w-full">
				<thead><tr><th class="th">{data.by === 'group' ? 'Folder' : 'Page'}</th>{#each data.heatmap.months as m}<th class="th text-center text-[11px]">{monthLabel(m)}</th>{/each}<th class="th text-right" title="Newest month against this row's best month">vs peak</th><th class="th text-right" title="Second half of the window against the first half">Trend</th></tr></thead>
				<tbody>
					{#each data.heatmap.rows as r (r.key)}
						{@const max = Math.max(...r.months)}
						<tr>
							<td class="td pii max-w-[22rem] truncate" title={r.key}>{r.key.replace(/^https?:\/\/(www\.)?/, '')}</td>
							{#each r.months as v, i}<td class="fade-in td tnum text-center text-[11px]" style:--i={i} style="background:color-mix(in oklch, var(--c-clicks) {Math.round(cell(v, max) * 65)}%, transparent)" title="{fmtInt(v)} clicks">{v >= 1000 ? (v / 1000).toFixed(1) + 'k' : v}</td>{/each}
							<td class="td tnum text-right text-xs {r.fromPeakPct != null && r.fromPeakPct <= -0.5 ? 'text-bad' : ''}">{r.fromPeakPct == null ? '–' : fmtSigned(r.fromPeakPct)}</td>
							<td class="td tnum text-right text-xs {r.trendPct != null && r.trendPct <= -0.25 ? 'text-bad' : r.trendPct != null && r.trendPct >= 0.25 ? 'text-good' : ''}">{r.trendPct == null ? '–' : fmtSigned(r.trendPct)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
{:else if data.view === 'locales' && data.locales}
	{@const flagged = data.locales.filter((l) => l.mismatch).length}
	{#if data.locales.length || data.cannibal.length}
		<Verdict tone={flagged || data.cannibal.length ? 'warn' : 'good'} text={flagged ? `${flagged} locale folder${flagged === 1 ? '' : 's'} earn${flagged === 1 ? 's' : ''} under 40% of clicks from ${flagged === 1 ? 'its' : 'their'} own country: check hreflang.` : data.cannibal.length ? `${data.cannibal.length} search${data.cannibal.length === 1 ? ' is' : 'es are'} split between pages inside one country.` : 'Every locale folder earns most of its clicks where it should, and no page competes inside a country.'} detail={flagged && data.cannibal.length ? `${data.cannibal.length} search${data.cannibal.length === 1 ? ' is' : 'es are'} also split between pages inside one country.` : ''} />
	{/if}
	<h3 class="mb-1 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><Languages class="size-3.5" /></span>Locale folders</h3>
	<Explainer lead="Locale folders, and where their clicks really come from.">
	<p>Folders such as <code>/en-gb/</code> or <code>/de/</code> and where their clicks really come from. A region folder (like <code>/en-gb/</code>) that earns under 40% of its clicks from its own country is flagged: check its hreflang tags and which page Google shows to whom. Only common countries are mapped.</p>
</Explainer>
	<DataTable rows={data.locales.map((l) => ({ ...l, top: l.topCountries.map((c) => `${c.country.toUpperCase()} ${(c.share * 100).toFixed(0)}%`).join(' · '), flag: l.mismatch ? '⚠ check hreflang' : '' }))} cols={[{ key: 'folder', label: 'Folder', type: 'text', pii: true }, { key: 'clicks', label: 'Clicks', type: 'int', bar: true }, { key: 'impressions', label: 'Impressions', type: 'int' }, { key: 'homeShare', label: 'From own country', type: 'pct' }, { key: 'top', label: 'Top countries', type: 'text' }, { key: 'flag', label: '', type: 'text' }]} sortKey="clicks" filterable={false} empty="No locale folders found in this site's URLs." />
	<h3 class="mt-6 mb-1 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-amber" aria-hidden="true"><Swords class="size-3.5" /></span>Cannibalization within a country</h3>
	<p class="mb-2 text-xs text-muted-foreground">Queries where two or more pages compete for the same people in the <i>same</i> country. The same query answered by different pages in different countries is normal for a localised site and is not listed.</p>
	<div class="grid grid-cols-1 gap-4 {data.cannibal.length ? 'lg:grid-cols-[18rem_minmax(0,1fr)]' : ''}">
	{#if data.cannibal.length}
		{@const byCountry = Object.entries(data.cannibal.reduce<Record<string, number>>((m, g) => ((m[g.country.toUpperCase()] = (m[g.country.toUpperCase()] ?? 0) + Math.round(g.potentialClicks)), m), {})).map(([label, value]) => ({ label, value }))}
		<section class="card min-w-0 self-start p-4" aria-labelledby="cc-h">
			<h3 id="cc-h" class="mb-1 text-sm font-medium">Clicks at stake by country</h3>
			<p class="tnum mb-3 text-xs text-muted-foreground">{data.cannibal.length} search{data.cannibal.length === 1 ? '' : 'es'} split between pages</p>
			<BarList items={byCountry} color="var(--warn)" limit={6} />
		</section>
	{/if}
	<div class="min-w-0"><DataTable pageSize={10} rows={data.cannibal.map((g) => ({ country: g.country.toUpperCase(), query: g.query, severity: g.severity, clicksAtStake: Math.round(g.potentialClicks), pages: g.pages.length, winner: g.winner, totalClicks: g.totalClicks }))} cols={[{ key: 'country', label: 'Country', type: 'text' }, { key: 'query', label: 'Query', type: 'text', pii: (r: { query: string }) => isBranded(r.query, data.brandTerms ?? []) }, { key: 'severity', label: 'Severity', type: 'text' }, { key: 'clicksAtStake', label: 'Clicks at stake', type: 'int' }, { key: 'pages', label: 'Pages', type: 'int' }, { key: 'winner', label: 'Winning page', type: 'link' }]} sortKey="clicksAtStake" empty="No page competes with another inside one country." /></div>
	</div>
{/if}
