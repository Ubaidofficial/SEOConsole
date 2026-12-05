<script lang="ts">
	import Explainer from '$lib/components/Explainer.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import { ChartLine, Activity, LoaderCircle } from '@lucide/svelte';
	import Chart from '$lib/components/Chart.svelte';
	import DataTable from '$lib/components/DataTable.svelte';
	import SectionTabs from '$lib/components/SectionTabs.svelte';
	import { ago, fmtInt, fmtMoney, fmtPct, fmtSigned } from '$lib/format';
	import Delta from '$lib/components/Delta.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	import { trendOf } from '$lib/alerts';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import { enhance } from '$app/forms';
	import { noKeyEventsText } from '$lib/keyeventtext';
	let { data, form } = $props();
	let rtBusy = $state(false);
	let view = $state('');
	const TIME_TIP = 'Average engagement time per session: how long the page was in front of the visitor. Kept for the 7d, 28d, 3m, 6m and 16m periods.';
	// Present only once the value report has synced for this period; revenue only when some session earned any.
	const values = $derived(data.linked && data.values.linked && data.values.status === 'ok' ? data.values : null);
	const money = $derived(values?.hasRevenue ? [{ key: 'revenue', label: 'Revenue', title: 'GA4 total revenue: purchases, subscriptions and ad revenue.', type: 'money' as const, currency: values.currency }] : []);
	const timeCol = $derived(values ? [{ key: 'avgTime', label: 'Avg. time', title: TIME_TIP, type: 'dur' as const }] : []);
	const cols = $derived([
		{ key: 'channel', label: 'Channel group', type: 'text' as const },
		{ key: 'sessions', label: 'Sessions', type: 'int' as const, bar: true },
		{ key: 'sessionsDelta', label: 'Δ sessions', type: 'delta' as const },
		{ key: 'engagementRate', label: 'Engaged', type: 'pct' as const },
		...timeCol,
		{ key: 'users', label: 'Users', title: 'Unique users over the whole period, as GA4 reports Total users. Appears after the next GA4 sync.', type: 'int' as const },
		{ key: 'keyEvents', label: 'Key events', type: 'int' as const },
		...money,
		{ key: 'pageviews', label: 'Views', type: 'int' as const }
	]);
	// The summary row: totals across every channel group, computed from the table's own rows.
	const total = $derived(data.linked ? data.channels.reduce((a, r) => a + r.sessions, 0) : 0);
	const totalPrev = $derived(data.linked ? (data.prevSessions ?? 0) : 0);
	const totalDelta = $derived(totalPrev > 0 ? total / totalPrev - 1 : null);
	const engaged = $derived(total && data.linked ? data.channels.reduce((a, r) => a + r.engagementRate * r.sessions, 0) / total : null);
	const keyEventsTotal = $derived(data.linked ? data.channels.reduce((a, r) => a + (r.keyEvents ?? 0), 0) : 0);
	const revenueTotal = $derived(values?.hasRevenue && data.linked ? data.channels.reduce((a, r) => a + (r.revenue ?? 0), 0) : null);
	/**
	 * The opening sentence: the sessions change against the period before, judged with the dashboard's Growing / Steady / Declining
	 * rule (trendOf: a change beyond noise and of 5% or more), and on a decline the channel that lost the most sessions.
	 */
	const sessTrend = $derived(totalPrev > 0 ? trendOf({ comparable: true, now: { clicks: total }, prev: { clicks: totalPrev } }) : null);
	const worstChannel = $derived.by(() => {
		if (!data.linked) return null;
		let best: { channel: string; lost: number; delta: number } | null = null;
		for (const r of data.channels) {
			if (r.sessionsDelta == null || r.sessionsDelta >= 0 || r.sessionsDelta <= -1) continue;
			const lost = r.sessions / (1 + r.sessionsDelta) - r.sessions;
			if (!best || lost > best.lost) best = { channel: r.channel, lost, delta: r.sessionsDelta };
		}
		return best;
	});
	const MIX_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--violet)'];
	const mix = $derived.by(() => {
		if (!data.linked) return [];
		const sorted = [...data.channels].sort((a, b) => b.sessions - a.sessions);
		const rest = sorted.slice(4).reduce((a, r) => a + r.sessions, 0);
		return [...sorted.slice(0, 4).map((r, i) => ({ label: r.channel, value: r.sessions, color: MIX_COLORS[i] })), ...(rest ? [{ label: 'Other', value: rest, color: 'var(--muted-foreground)' }] : [])];
	});
	const organicSum = $derived(data.linked ? data.series.reduce((a, d) => a + d.clicks, 0) : 0);
	const searchSum = $derived(data.linked ? data.series.reduce((a, d) => a + d.impressions, 0) : 0);
	const m = $derived(Math.max(1, organicSum, searchSum));
	const valueCols = (label: string) => [
		{ key: 'key', label, type: 'text' as const, pii: true },
		{ key: 'sessions', label: 'Sessions', type: 'int' as const, bar: true },
		{ key: 'engagementRate', label: 'Engaged', type: 'pct' as const },
		{ key: 'avgEngagementSec', label: 'Avg. time', title: TIME_TIP, type: 'dur' as const },
		{ key: 'keyEvents', label: 'Key events', type: 'int' as const },
		{ key: 'keyEventRate', label: 'Key event rate', title: 'Key events per session.', type: 'pct' as const },
		...(values?.hasRevenue
			? [
					{ key: 'revenue', label: 'Revenue', type: 'money' as const, currency: values.currency },
					{ key: 'transactions', label: 'Transactions', type: 'int' as const },
					{ key: 'revenuePerSession', label: 'Per session', title: 'Revenue divided by sessions.', type: 'money' as const, currency: values.currency }
				]
			: [])
	];
</script>

{#if !data.linked}
	<PageHeader tab="/analytics" title="GA4" lead="Google Analytics 4 organic sessions beside Search Console clicks, once GA4 is linked." />
	<EmptyState icon={ChartLine} tone="violet" title="No GA4 property is linked to this site yet." text="Link a GA4 property to see organic sessions, traffic sources, landing pages and key events beside your Search Console clicks.">
		<a class="btn btn-primary btn-sm" href="/connect"><img src="/logos/ga4.svg" alt="" width="14" height="14" class="size-3.5 object-contain" />Connect GA4</a>
	</EmptyState>
{:else}
	<PageHeader tab="/analytics" title="GA4" lead="GA4 sessions and Search Console clicks are different measurements, so expect them close, not equal.">
		<p>GA4 organic sessions and Search Console clicks are different measurements (sessions vs. clicks, consent-mode gaps, other search engines count as organic in GA4), so expect them to move together but not match. A divergence is a prompt to look, not proof of a problem.</p>
		{#snippet meta()}<span class="chip pii">{data.property}</span>{#if data.status.state === 'error'}<StatusPill tone="bad" title={data.status.message ?? undefined}>sync failed</StatusPill>{:else}<span class="text-xs text-muted-foreground">synced {ago(data.status.lastSync)}</span>{/if}{/snippet}
	</PageHeader>
	{#if data.status.state === 'error'}<p class="mb-2 text-xs text-warn" role="alert">{data.status.message}</p>{/if}
	<p class="mb-2 text-xs text-muted-foreground">{data.window.start} → {data.window.end}, GA4's newest complete days{data.comparable ? ', against the same number of days before' : ''}. The chart beside Google clicks stops at Search Console's newest day.</p>
	{#if sessTrend && totalDelta != null}
		{#if sessTrend === 'declining'}
			<Verdict tone="warn">GA4 sessions are {fmtSigned(totalDelta)} on the period before{#if worstChannel}; {worstChannel.channel} lost the most <Delta value={worstChannel.delta} />{/if}.</Verdict>
		{:else}
			<Verdict tone="good" text="GA4 sessions are {sessTrend === 'steady' ? `steady (${fmtSigned(totalDelta)})` : fmtSigned(totalDelta)} on the period before: nothing to act on here." />
		{/if}
	{/if}
	<!-- At a glance: sessions and their trend, where they come from, how engaged they are, and GA4 beside Search Console. -->
	<div class="stagger snap-row mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
		{#if data.channels.length}
			<section class="card p-4" aria-labelledby="ga-s-h">
				<div class="flex items-baseline gap-2"><h2 id="ga-s-h" class="text-sm font-medium">Sessions</h2><span class="tnum ml-auto text-xl font-semibold tracking-tight"><CountUp value={total} format={fmtInt} /></span><Delta value={totalDelta} why="No previous period stored." /></div>
				<div class="mt-2.5"><SegBar tall={false} title="Sessions by channel group" format={(v) => `${fmtInt(v)} sessions`} parts={mix} legend={false} /></div>
				<ul class="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground" aria-hidden="true">
					{#each mix as p (p.label)}<li class="flex min-w-0 items-center gap-1.5"><span class="size-2 shrink-0 rounded-full" style="background:{p.color}"></span><span class="truncate">{p.label}</span><span class="tnum ml-auto text-foreground">{total ? Math.round((p.value / total) * 100) : 0}%</span></li>{/each}
				</ul>
			</section>
			<section class="card flex items-center gap-4 p-4" aria-labelledby="ga-e-h">
				<ScoreRing value={engaged == null ? null : engaged * 100} size={68} color="var(--chart-1)" label={fmtPct(engaged, 0)} sub="engaged" title="{fmtPct(engaged, 1)} of sessions engaged" />
				<div class="min-w-0 text-sm">
					<h2 id="ga-e-h" class="font-medium">Engagement</h2>
					<div class="tnum mt-0.5 text-xs text-muted-foreground"><b class="text-foreground">{fmtInt(keyEventsTotal)}</b> key events · {fmtPct(total ? keyEventsTotal / total : null, 1)} a session</div>
					{#if revenueTotal != null}<div class="tnum mt-0.5 text-xs text-muted-foreground"><b class="text-foreground">{fmtMoney(revenueTotal, values?.currency)}</b> revenue</div>{/if}
				</div>
			</section>
			<section class="card p-4" aria-labelledby="ga-vs-h">
				<div class="mb-2 flex items-baseline gap-2"><h2 id="ga-vs-h" class="text-sm font-medium">GA4 beside Search</h2><span class="text-xs text-muted-foreground">this period</span></div>
				<ul class="space-y-2 text-xs">
					<li><div class="mb-1 flex items-baseline"><span>GA4 organic sessions</span><span class="tnum ml-auto font-medium">{fmtInt(organicSum)}</span></div><div class="h-2 rounded-full bg-muted" aria-hidden="true"><div class="h-full rounded-full" style="width:{Math.max(1.5, (organicSum / m) * 100)}%; background:var(--c-clicks)"></div></div></li>
					<li><div class="mb-1 flex items-baseline"><span>Google Search clicks</span><span class="tnum ml-auto font-medium">{fmtInt(searchSum)}</span></div><div class="h-2 rounded-full bg-muted" aria-hidden="true"><div class="h-full rounded-full" style="width:{Math.max(1.5, (searchSum / m) * 100)}%; background:var(--c-impr)"></div></div></li>
				</ul>
				<p class="mt-2 text-[11px] text-muted-foreground">Different measurements: expect close, not equal.</p>
			</section>
		{/if}
		<section class="card flex flex-col p-4 {data.channels.length ? '' : 'sm:col-span-2 xl:col-span-4'}" aria-labelledby="ga-rt-h">
			<h2 id="ga-rt-h" class="flex items-center gap-2 text-sm font-medium"><span class="ibadge ibadge-sm tone-green" aria-hidden="true"><Activity class="size-3.5" /></span>Right now</h2>
			<p class="mt-1 text-xs text-muted-foreground">GA4 Realtime, read live: who is on the site, and whether a new tag sends its event.</p>
			<form method="POST" action="?/realtime" use:enhance={() => { rtBusy = true; return async ({ update }) => { await update({ reset: false }); rtBusy = false; }; }} class="mt-auto pt-2">
				<button class="btn btn-sm" disabled={rtBusy}>{#if rtBusy}<LoaderCircle class="size-3.5 animate-spin" />Asking GA4…{:else}<Activity class="size-3.5" />Show the last 30 minutes{/if}</button>
			</form>
		</section>
	</div>
	{#if form?.realtime}
	{@const rt = form.realtime}
	<section class="card mb-4 p-4" aria-label="Right now, last 30 minutes">
			{#if !rt.linked}<p class="text-xs text-muted-foreground">No GA4 property is linked.</p>
			{:else if !rt.ok}<p class="text-xs text-warn">GA4 Realtime could not be read: {rt.error}</p>
			{:else}
				{#if rt.users}
					{@const u = rt.users}
					{@const top = Math.max(1, ...u.minutes.map((m) => m.users))}
					<div class="mb-3">
						<div class="flex flex-wrap items-baseline gap-x-6 gap-y-1">
							<div><span class="tnum text-3xl font-semibold"><CountUp value={u.total} format={fmtInt} /></span> <span class="text-xs text-muted-foreground">active users, last 30 minutes</span></div>
							{#if u.devices.length}<div class="tnum text-xs text-muted-foreground">{u.devices.map((x) => `${x.device} ${fmtInt(x.users)}`).join(' · ')}</div>{/if}
						</div>
						{#if u.minutes.length}
							<div class="mt-3 flex h-12 items-end gap-px" role="img" aria-label="Active users per minute, oldest on the left">
								{#each Array.from({ length: 30 }, (_, i) => 29 - i) as ago (ago)}
									{@const m = u.minutes.find((x) => x.minutesAgo === ago)}
									<div class="flex-1 rounded-t-sm" style="height:{Math.max(3, ((m?.users ?? 0) / top) * 100)}%;background:var(--chart-1);opacity:{m?.users ? 1 : 0.2}" title="{ago === 0 ? 'this minute' : `${ago} min ago`}: {m?.users ?? 0} users"></div>
								{/each}
							</div>
							<div class="mt-1 flex justify-between text-[11px] text-muted-foreground"><span>30 min ago</span><span>now</span></div>
						{/if}
						<div class="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2">
							<DataTable rows={u.pages} cols={[{ key: 'title', label: 'Page title', type: 'text', pii: true }, { key: 'users', label: 'Active users', type: 'int', bar: true }, { key: 'views', label: 'Views', type: 'int' }]} sortKey="users" filterable={false} pageSize={8} empty="Nobody on the site right now." />
							<DataTable rows={u.countries} cols={[{ key: 'country', label: 'Country', type: 'text' }, { key: 'users', label: 'Active users', type: 'int', bar: true }]} sortKey="users" filterable={false} pageSize={8} empty="Nobody on the site right now." />
						</div>
						<p class="mt-2 text-[11px] text-muted-foreground">GA4 Realtime names pages by title, not address. One visitor can count under several pages.</p>
					</div>
				{:else if rt.usersError}
					<p class="mb-2 text-xs text-warn">Active users could not be read: {rt.usersError}</p>
				{/if}
				{#if !rt.events.length}<p class="text-xs text-muted-foreground">No events in the last 30 minutes.</p>
				{:else}
				<DataTable rows={rt.events} cols={[{ key: 'event', label: 'Event (last 30 min)', type: 'text' }, { key: 'count', label: 'Count', type: 'int', bar: true }]} sortKey="count" filterable={false} pageSize={10} />
				{/if}
				{#if rt.demo}<p class="mt-1 text-xs text-muted-foreground">Demo data.</p>{/if}
			{/if}
	</section>
	{/if}
	<div class="card mb-4 p-4"><Chart data={data.series} height={200} hide={['position']} labels={{ clicks: 'GA4 organic sessions', impressions: 'Google Search clicks' }} /></div>
	<DataTable rows={data.channels} {cols} sortKey="sessions" filterable={false} />
	<section class="mt-4" aria-label="GA4 details">
		<SectionTabs bind:value={view} label="GA4 details" tabs={[
			{ id: 'sources', label: 'Traffic sources' },
			{ id: 'landing', label: 'Landing pages' },
			{ id: 'campaigns', label: 'Campaigns' },
			{ id: 'events', label: 'Key events' },
			{ id: 'search', label: 'Site search' },
			{ id: 'ai', label: 'AI assistants' }
		]} />
	{#if view === 'sources'}
	{#if data.sources.linked}
		<section>
			<h2 class="sr-only">Traffic sources</h2>
			{#if data.sources.status === 'pending'}
				<p class="text-xs text-muted-foreground">Appears after the next GA4 sync.</p>
			{:else if data.sources.status === 'failed'}
				<p class="text-xs text-warn">GA4 could not return traffic sources on the last sync; it will be retried. {data.sources.error}</p>
			{:else if data.sources.status === 'no-window'}
				<p class="text-xs text-muted-foreground">Traffic sources are kept for the 7d, 28d, 3m, 6m and 16m periods. Pick one of those to see them.</p>
			{:else}
				<Explainer lead="Which sites, apps and campaigns sent sessions, {data.sources.window.start} to {data.sources.window.end}.">
					<p>Sessions by the source and medium GA4 recorded.{#if data.sources.rows.length > 15} Type a site's name in the filter to find it.{/if} Links opened from apps and email often arrive without a referrer and count as <b>(direct) / (none)</b>; tag your links with <code>utm_source</code> to see them by name.{#if data.sources.truncated} Very small sources past GA4's row limit are not shown.{/if}</p>
				</Explainer>
				{#if data.sources.staleError}<p class="mb-2 text-xs text-warn">The last refresh failed, so this is from {data.sources.window.end}: {data.sources.staleError}</p>{/if}
				<DataTable
					rows={data.sources.rows}
					cols={[
						{ key: 'source', label: 'Source', type: 'text', pii: true },
						{ key: 'medium', label: 'Medium', type: 'text' },
						{ key: 'channel', label: 'Channel group', type: 'text' },
						{ key: 'sessions', label: 'Sessions', type: 'int', bar: true },
						{ key: 'sessionsDelta', label: 'Δ sessions', title: data.sources.previousWindow ? `Against ${data.sources.previousWindow.start} to ${data.sources.previousWindow.end}. Empty for a source with no sessions then.` : 'GA4 no longer keeps the whole previous period.', type: 'delta' },
						{ key: 'engagementRate', label: 'Engaged', type: 'pct' },
						{ key: 'keyEvents', label: 'Key events', type: 'int' }
					]}
					sortKey="sessions"
					pageSize={10}
				/>
			{/if}
		</section>
	{/if}
	{/if}
	{#if view === 'landing'}
	{#if data.landing.linked}
		<section>
			<h2 class="sr-only">Landing pages, every channel</h2>
			{#if data.landing.status === 'pending'}
				<p class="text-xs text-muted-foreground">Appears after the next GA4 sync.</p>
			{:else if data.landing.status === 'failed'}
				<p class="text-xs text-warn">GA4 could not return landing pages on the last sync; it will be retried. {data.landing.error}</p>
			{:else if data.landing.status === 'no-window'}
				<p class="text-xs text-muted-foreground">Landing pages are kept for the 7d, 28d, 3m, 6m and 16m periods. Pick one of those to see them.</p>
			{:else}
				<Explainer lead="Where sessions start, from every channel, {data.landing.window.start} to {data.landing.window.end}.">
					<p>Sessions that began on each page, whatever brought them: search, direct, referral, social, email. "Main channel" is the channel that brought the most of them, and "From organic" the share from Organic Search, so a page that lives on referral or social traffic stands out. Query strings are dropped, so /page?ref=x counts as /page.{#if data.landing.truncated} Very small pages past GA4's row limit are not shown.{/if}</p>
				</Explainer>
				{#if data.landing.staleError}<p class="mb-2 text-xs text-warn">The last refresh failed, so this is from {data.landing.window.end}: {data.landing.staleError}</p>{/if}
				<DataTable
					rows={data.landing.rows}
					cols={[
						{ key: 'page', label: 'Landing page', type: 'text', pii: true },
						{ key: 'sessions', label: 'Sessions', type: 'int', bar: true },
						{ key: 'sessionsDelta', label: 'Δ sessions', title: data.landing.previousWindow ? `Against ${data.landing.previousWindow.start} to ${data.landing.previousWindow.end}. Empty for a page with no sessions then.` : 'GA4 no longer keeps the whole previous period.', type: 'delta' },
						{ key: 'topChannel', label: 'Main channel', type: 'text' },
						{ key: 'organicShare', label: 'From organic', type: 'pct' },
						{ key: 'engagementRate', label: 'Engaged', type: 'pct' },
						...timeCol,
						{ key: 'keyEvents', label: 'Key events', type: 'int' },
						...money
					]}
					sortKey="sessions"
					pageSize={10}
				/>
			{/if}
		</section>
	{/if}
	{/if}
	{#if view === 'campaigns'}
	{#if data.values.linked}
		<section>
			<h2 class="sr-only">Campaigns</h2>
			{#if data.values.status === 'pending'}
				<p class="text-xs text-muted-foreground">Appears after the next GA4 sync.</p>
			{:else if data.values.status === 'failed'}
				<p class="text-xs text-warn">GA4 could not return campaigns on the last sync; it will be retried. {data.values.error}</p>
			{:else if data.values.status === 'no-window'}
				<p class="text-xs text-muted-foreground">Campaigns, engagement time and revenue are kept for the 7d, 28d, 3m, 6m and 16m periods. Pick one of those to see them.</p>
			{:else}
				<Explainer lead="Sessions by utm_campaign, {data.values.window.start} to {data.values.window.end}.">
					<p>Each campaign's sessions, how long visitors stayed and what they did. GA4 puts untagged traffic under names in brackets, such as <b>(organic)</b>, <b>(direct)</b> and <b>(referral)</b>. Tag newsletter and ad links with <code>utm_campaign</code> to see them by name.{#if data.values.truncated.includes('campaign')} Very small campaigns past GA4's row limit are not shown.{/if}</p>
				</Explainer>
				{#if data.values.staleError}<p class="mb-2 text-xs text-warn">The last refresh failed, so this is from {data.values.window.end}: {data.values.staleError}</p>{/if}
				{#if !data.values.hasRevenue}<p class="mb-2 text-xs text-muted-foreground">No revenue recorded in this period, so revenue columns are hidden. GA4 records revenue from purchase events with a value.</p>{/if}
				<DataTable rows={data.values.campaigns} cols={valueCols('Campaign')} sortKey="sessions" pageSize={10} />
			{/if}
		</section>
	{/if}
	{/if}
	{#if view === 'events'}
	{#if data.keyEvents.linked}
		<section>
			<h2 class="sr-only">Key events by name</h2>
			{#if data.keyEvents.status === 'pending'}
				<p class="text-xs text-muted-foreground">Appears after the next GA4 sync.</p>
			{:else if data.keyEvents.status === 'failed'}
				<p class="text-xs text-warn">GA4 could not return key events on the last sync; it will be retried. {data.keyEvents.error}</p>
			{:else if data.keyEvents.status === 'none'}
				<p class="text-xs text-muted-foreground">{noKeyEventsText(data.keyEvents.marked)}</p>
			{:else}
				<p class="mb-2 text-xs text-muted-foreground">{data.keyEvents.window.start} to {data.keyEvents.window.end}, GA4's newest days. Only events marked as key events in GA4 are counted.</p>
				{#if data.keyEvents.staleError}<p class="mb-2 text-xs text-warn">The last refresh failed, so recent days may be missing: {data.keyEvents.staleError}</p>{/if}
				<DataTable rows={data.keyEvents.events} cols={[{ key: 'event', label: 'Event', type: 'text' }, { key: 'keyEvents', label: 'Key events', type: 'int', bar: true }, { key: 'keyEventsDelta', label: 'Δ', title: 'Change against the same number of days just before.', type: 'delta' }, { key: 'prevKeyEvents', label: 'Before', type: 'int' }]} sortKey="keyEvents" filterable={false} pageSize={10} />
			{/if}
		</section>
	{/if}
	{/if}
	{#if view === 'search'}
	{#if data.values.linked}
		{#if data.values.status === 'ok'}
			<section>
				<h2 class="sr-only">Site search</h2>
				{#if !data.values.searchTerms.length}
					<p class="text-xs text-muted-foreground">No site searches recorded in this period. GA4 counts them when enhanced measurement's site search is on and the results page keeps the term in its address, such as <code>?q=</code> or <code>?s=</code>.</p>
				{:else}
					<Explainer lead="What visitors typed into your own search box, {data.values.window.start} to {data.values.window.end}.">
						<p>Terms searched often but missing from your menu or content are pages worth adding. Terms are lower-cased, so "Shipping" and "shipping" count together.</p>
					</Explainer>
					<DataTable rows={data.values.searchTerms} cols={[{ key: 'term', label: 'Search term', type: 'text', pii: true }, { key: 'searches', label: 'Searches', type: 'int', bar: true }, { key: 'users', label: 'Users', type: 'int' }]} sortKey="searches" pageSize={10} />
				{/if}
			</section>
		{/if}
	{/if}
	{/if}
	{#if view === 'ai'}
	{#if data.ai.linked}
		<section>
			<h2 class="sr-only">AI assistants</h2>
			{#if data.ai.status === 'pending'}
				<p class="text-xs text-muted-foreground">Appears after the next GA4 sync.</p>
			{:else if data.ai.status === 'failed'}
				<p class="text-xs text-warn">The AI-assistant report could not be fetched from GA4 on the last sync and will be retried. Nothing is shown rather than a misleading zero.</p>
			{:else if !data.ai.sessions}
				<p class="text-xs text-muted-foreground">No sessions from ChatGPT, Perplexity, Gemini, Claude or Copilot in this period. Assistants that send no referrer show up as Direct and cannot be counted.</p>
			{:else}
				<p class="mb-2 text-xs text-muted-foreground">
					<b>{data.ai.sessions.toLocaleString('en-US')}</b> sessions arrived from AI assistants in the {data.days} days to {data.ai.window.end}{data.ai.shareOfAllSessions != null ? ` (${(data.ai.shareOfAllSessions * 100).toFixed(1)}% of all sessions)` : ''}, found by the referrer GA4 recorded. A floor, not a total: assistants that strip the referrer land in Direct.
				</p>
				<div class="grid grid-cols-1 gap-4 2xl:grid-cols-2">
					<DataTable rows={data.ai.assistants} cols={[{ key: 'assistant', label: 'Assistant', type: 'text' }, { key: 'sessions', label: 'Sessions', type: 'int', bar: true }, { key: 'engaged', label: 'Engaged', type: 'int' }, { key: 'keyEvents', label: 'Key events', type: 'int' }, { key: 'pages', label: 'Pages', type: 'int' }]} sortKey="sessions" filterable={false} />
					<DataTable rows={data.ai.pages} cols={[{ key: 'page', label: 'Landing page', type: 'text', pii: true }, { key: 'assistant', label: 'From', type: 'text' }, { key: 'sessions', label: 'Sessions', type: 'int' }, { key: 'keyEvents', label: 'Key events', type: 'int' }]} sortKey="sessions" pageSize={10} filterable={false} />
				</div>
			{/if}
		</section>
	{/if}
	{/if}
	</section>
{/if}
