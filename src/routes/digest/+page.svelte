<script lang="ts">
	import Explainer from '$lib/components/Explainer.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import SiteAvatar from '$lib/components/SiteAvatar.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import Delta from '$lib/components/Delta.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	import { Bell, Calendar, CalendarCheck, ChevronRight, History, LayoutList, ListChecks, Megaphone, RefreshCw, Send, Sparkles, TriangleAlert } from '@lucide/svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import { page } from '$app/state';
	import { ago, fmtInt, fmtSigned } from '$lib/format';
	import { NAMES_TARGETS, type ActionType } from '$lib/actions';
	import { monthSentence } from '$lib/digest';
	let { data, form } = $props();
	/** This address with the weekly digest (`id`) or the monthly report (`month`) changed, keeping the other one shown. */
	const pick = (k: 'id' | 'month', v: number | null) => {
		const u = new URLSearchParams(page.url.searchParams);
		if (v == null) u.delete(k);
		else u.set(k, String(v));
		const q = u.toString();
		return q ? `?${q}` : '/digest';
	};
	const d = $derived(data.shown?.digest ?? null);
	type S = NonNullable<typeof d>['sites'][number];
	/** Each site's state this week, for the split in the summary and the dot on its row. */
	const trendOf = (s: S) => (!s.comparable || s.clicks.change == null ? 'none' : !s.clicks.significant ? 'flat' : s.clicks.change > 0 ? 'up' : 'down');
	const TRENDS = [
		{ key: 'up', label: 'Up', color: 'var(--good)' },
		{ key: 'down', label: 'Down', color: 'var(--bad)' },
		{ key: 'flat', label: 'Normal wobble', color: 'var(--ord-3)' },
		{ key: 'none', label: 'Not compared', color: 'var(--muted-foreground)' }
	];
	const sites = $derived(d?.sites ?? []);
	const clicksNow = $derived(sites.reduce((a, s) => a + s.clicks.now, 0));
	const cmp = $derived(sites.filter((s) => s.comparable));
	const clicksChange = $derived.by(() => {
		const now = cmp.reduce((a, s) => a + s.clicks.now, 0), prev = cmp.reduce((a, s) => a + s.clicks.prev, 0);
		return prev > 0 ? now / prev - 1 : null;
	});
	const maxClicks = $derived(Math.max(1, ...sites.map((s) => s.clicks.now)));
	const openTotal = $derived(sites.reduce((a, s) => a + s.openActions, 0));
	const blockingTotal = $derived(sites.reduce((a, s) => a + s.blockingActions, 0));
	const eventsTotal = $derived(sites.reduce((a, s) => a + s.events.length, 0));
	const testsTotal = $derived(sites.reduce((a, s) => a + s.decidedTests.length, 0));
	const updatesNow = $derived([...new Set(sites.flatMap((s) => s.updates.filter((u) => u.startedThisWeek || !u.end || u.endedThisWeek).map((u) => u.name)))]);
	/** Sites whose clicks moved beyond normal wobble this week, each way (the same split as the summary bar). */
	const downSites = $derived(sites.filter((s) => trendOf(s) === 'down').length);
	const upSites = $derived(sites.filter((s) => trendOf(s) === 'up').length);
	const first = $derived(d?.top[0] ?? null);
	const hasDetail = (s: S) => !!(s.queryWinners.length || s.queryLosers.length || s.events.length || s.decidedTests.length);
	const label = (k: string) => ({ deindexed: 'dropped from index', indexed: 'now indexed', canonical_changed: 'canonical changed', blocked: 'blocked by robots.txt', unblocked: 'unblocked', fetch_error: 'fetch problem' })[k] ?? k;
</script>

<PageHeader page="/digest" level={1} title="Weekly digest" lead="What changed this week and what to do first.">
	<p>What changed this week and what to do first, made automatically once a week (Monday by default; <code>DIGEST_DAY</code>) and sent to your webhook if one is set. Blocking problems are also announced as <b>alerts</b> as soon as they are found, once each.
	</p>
	<p>{#if data.email}It is also emailed to {data.email} recipient{data.email === 1 ? '' : 's'} (<code>DIGEST_EMAIL_TO</code>, else <code>ALERT_EMAIL_TO</code>).{:else}To get it by email, set <code>SMTP_URL</code>, <code>ALERT_EMAIL_FROM</code> and <code>DIGEST_EMAIL_TO</code>; for Slack or Discord, set <code>DIGEST_WEBHOOK_URL</code>.{/if}</p>
	{#snippet meta()}<StatusPill tone={data.webhook.configured ? 'good' : 'muted'} title={data.webhook.configured ? `Sent to your webhook (${data.webhook.format} format)` : 'Set DIGEST_WEBHOOK_URL in .env to send digests and alerts to Slack, Discord or any webhook'}>{data.webhook.configured ? 'webhook on' : 'no webhook'}</StatusPill>{/snippet}
	{#snippet actions()}<form method="POST" action="?/generate" use:enhance={busy}><button class="btn btn-primary btn-sm"><Sparkles class="size-3.5" />Generate now</button></form>{/snippet}
</PageHeader>

{#if !d}
	<EmptyState icon={Megaphone} tone="blue" title="No digest has been made yet." text="The first one appears on the next digest day, or make one now.">
		<form method="POST" action="?/generate" use:enhance={busy}><button class="btn btn-primary btn-sm"><Sparkles class="size-3.5" />Generate now</button></form>
	</EmptyState>
{:else}
	{#if sites.length}
		<Verdict tone={blockingTotal ? 'bad' : downSites ? 'warn' : 'good'}>
			{#if blockingTotal}<b class="tnum">{blockingTotal}</b> blocking item{blockingTotal === 1 ? '' : 's'} across your sites
			{:else if downSites}<b class="tnum">{downSites}</b> site{downSites === 1 ? '' : 's'} lost clicks beyond normal wobble
			{:else if upSites}<b class="tnum">{upSites}</b> site{upSites === 1 ? '' : 's'} gained clicks and nothing is blocking
			{:else}No site moved beyond normal wobble and nothing is blocking{/if}{#if first && (blockingTotal || downSites)}. Start with: <a class="underline underline-offset-2" class:pii={NAMES_TARGETS.has(first.type as ActionType)} href={first.href}>{first.title}</a>{/if}.
		</Verdict>
	{/if}
	<p class="mb-2 text-xs text-muted-foreground">Week ending {d.weekEnd} · made {ago(data.shown!.createdAt)}{data.shown!.delivery === 'sent' ? ' · sent to the webhook' : data.shown!.delivery === 'failed' ? ` · sending failed: ${data.shown!.message}` : ''}</p>
	<!-- At a glance: clicks across the sites and which way each went, the work waiting, what else changed, and the alerts. -->
	<div class="stagger snap-row relative mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
		<section class="card p-4" aria-labelledby="wk-h">
			<div class="flex items-baseline gap-2"><h2 id="wk-h" class="text-sm font-medium">Clicks this week</h2><span class="text-xs text-muted-foreground">{sites.length} site{sites.length === 1 ? '' : 's'}</span></div>
			<div class="mt-1 flex items-baseline gap-2"><span class="tnum text-2xl font-semibold tracking-tight"><CountUp value={clicksNow} format={fmtInt} /></span>{#if clicksChange != null}<Delta value={clicksChange} pill />{/if}</div>
			{#if clicksChange != null && cmp.length < sites.length}<p class="mt-0.5 text-[11px] text-muted-foreground">The change is over the {cmp.length} site{cmp.length === 1 ? '' : 's'} with a week before stored.</p>{/if}
			<div class="mt-2"><SegBar tall={false} title="Sites by change in clicks" format={(v) => `${v} site${v === 1 ? '' : 's'}`} parts={TRENDS.map((t) => ({ label: t.label, value: sites.filter((s) => trendOf(s) === t.key).length, color: t.color })).filter((p) => p.value)} /></div>
		</section>
		<a href={d.top.length ? '#top' : '#sites'} class="card flex items-center gap-4 p-4 transition-colors hover:bg-accent/30" aria-label="{openTotal} open actions, {blockingTotal} blocking">
			<ScoreRing value={blockingTotal} max={Math.max(1, openTotal)} size={64} color="var(--bad)" label={String(openTotal)} sub="open" title="{openTotal} open actions across the sites, {blockingTotal} blocking" />
			<div class="min-w-0 text-sm">
				<div class="font-medium">To do</div>
				<div class="tnum mt-0.5 text-xs {blockingTotal ? 'text-bad' : 'text-muted-foreground'}">{blockingTotal ? `${blockingTotal} blocking` : 'nothing blocking'}</div>
				{#if d.top[0]?.impact != null}<div class="tnum mt-1 text-xs text-muted-foreground">Biggest: <b class="text-foreground">≈ {fmtInt(d.top[0].impact)}</b> clicks / 28d</div>{/if}
			</div>
		</a>
		<section class="card p-4" aria-labelledby="chg-h">
			<h2 id="chg-h" class="text-sm font-medium">Also this week</h2>
			<div class="mt-2 grid grid-cols-3 gap-2">
				<div><div class="tnum text-2xl font-semibold tracking-tight"><CountUp value={eventsTotal} /></div><div class="text-[11px] text-muted-foreground">indexing changes</div></div>
				<div><div class="tnum text-2xl font-semibold tracking-tight"><CountUp value={testsTotal} /></div><div class="text-[11px] text-muted-foreground">tests decided</div></div>
				<div><div class="tnum text-2xl font-semibold tracking-tight {updatesNow.length ? 'text-warn' : ''}"><CountUp value={updatesNow.length} /></div><div class="text-[11px] text-muted-foreground">Google updates</div></div>
			</div>
			{#if updatesNow.length}<div class="mt-1 truncate text-[11px] text-muted-foreground" title={updatesNow.join(', ')}>{updatesNow.join(', ')}</div>{/if}
		</section>
		<a href="#urgent" class="card flex items-center gap-4 p-4 transition-colors hover:bg-accent/30">
			<span class="ibadge ibadge-lg {data.urgent.length ? 'tone-red' : 'tone-green'} shrink-0" aria-hidden="true">{#if data.urgent.length}<TriangleAlert class="size-5" />{:else}<Bell class="size-5" />{/if}</span>
			<div class="min-w-0 text-sm">
				<div class="font-medium">Urgent announcements</div>
				<div class="tnum mt-0.5 text-xs text-muted-foreground">{#if data.urgent.length}<b class="text-foreground">{data.urgent.length}</b> recent · last {ago(data.urgent[0].createdAt)}{:else}None so far{/if}</div>
				<div class="mt-1 text-xs text-muted-foreground">{data.webhook.configured ? `Sent to your webhook (${data.webhook.format})` : 'In the app only: no webhook'}</div>
			</div>
		</a>
	</div>

	<section class="card mb-4 p-4">
		<ul class="pii space-y-1.5 text-sm">{#each d.headline as h}<li>• {h}</li>{/each}</ul>
		{#if data.webhook.configured}<form method="POST" action="?/send" use:enhance={busy} class="mt-3"><input type="hidden" name="id" value={data.shown!.id} /><button class="btn btn-sm"><Send class="size-3.5" />Send this digest to the webhook</button></form>{/if}
	</section>

	{#if d.top.length}
		<h2 id="top" class="mb-1 flex scroll-mt-20 items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-amber" aria-hidden="true"><ListChecks class="size-3.5" /></span>Do this first</h2>
		<div class="card mb-5 overflow-hidden [&>button]:mb-3 [&>button]:ml-3">
			<ShowMore items={d.top} limit={5} noun="items">
				{#snippet children(rows)}
					<div class="overflow-x-auto"><table class="w-full"><tbody>
						{#each rows as t, i}
							<tr><td class="td tnum !py-2 w-8 text-muted-foreground">{i + 1}</td>
								<td class="td !py-2"><a class="hover:underline" class:pii={NAMES_TARGETS.has(t.type as ActionType)} href={t.href}>{t.title}</a>{#if t.blocking}<span class="ml-2"><StatusPill tone="bad">blocking</StatusPill></span>{/if}</td>
								<td class="td !py-2 text-xs text-muted-foreground"><div class="flex items-center gap-2"><SiteAvatar name={t.site} siteId={t.siteId} class="!size-5 !rounded-md !text-[10px]" /><span class="pii">{t.site}</span></div></td>
								<td class="td tnum !py-2 whitespace-nowrap text-right text-xs">{t.impact != null ? `≈ ${fmtInt(t.impact)} clicks / 28d` : 'no estimate'}</td></tr>
						{/each}
					</tbody></table></div>
				{/snippet}
			</ShowMore>
		</div>
	{/if}

	{#if d.week && (d.week.alerts.count || d.week.outcomes.items.length || d.week.briefs.length)}
		{@const w = d.week}
		<h2 id="extras-h" class="mb-1 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-violet" aria-hidden="true"><CalendarCheck class="size-3.5" /></span>Alerts, results and the agent</h2>
		<div class="mb-5 grid gap-3 md:grid-cols-3">
			{#if w.alerts.count}
				<a href="/alerts" class="card p-3 text-sm transition-colors hover:bg-accent/30">
					<div class="mb-1 font-medium">{w.alerts.count} alert{w.alerts.count === 1 ? '' : 's'} opened</div>
					<ul class="space-y-0.5 text-xs text-muted-foreground">{#each w.alerts.items.slice(0, 3) as a}<li class="truncate"><span class="pii">{a.site}</span>: {a.title}</li>{/each}</ul>
				</a>
			{/if}
			{#if w.outcomes.items.length}
				<div class="card p-3 text-sm">
					<div class="mb-1 font-medium">Did it work? <span class="tnum font-normal text-muted-foreground">{w.outcomes.improved} improved · {w.outcomes.worse} worse · {w.outcomes.noClearChange} no clear change</span></div>
					<ul class="space-y-0.5 text-xs text-muted-foreground">{#each w.outcomes.items as o}<li class="truncate"><span class="pii">{o.site}</span>: {o.title} · <span class={o.verdict === 'improved' ? 'text-good' : o.verdict === 'worse' ? 'text-bad' : ''}>{o.verdict.replace(/-/g, ' ')}</span>{o.auto ? ' (fixed without Done)' : ''}</li>{/each}</ul>
				</div>
			{/if}
			{#if w.briefs.length}
				<a href="/agent" class="card p-3 text-sm transition-colors hover:bg-accent/30">
					<div class="mb-1 font-medium">The agent's notes</div>
					<ul class="space-y-1 text-xs text-muted-foreground">{#each w.briefs.slice(0, 2) as b}<li class="line-clamp-2"><span class="pii font-medium text-foreground">{b.site}</span>: {b.excerpt}</li>{/each}</ul>
				</a>
			{/if}
		</div>
	{/if}

	<h2 id="sites" class="mb-1 flex scroll-mt-20 items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><LayoutList class="size-3.5" /></span>Site by site</h2>
	<ul class="card divide-y overflow-hidden">
		{#each sites as s (s.siteId)}
			{@const tr = TRENDS.find((t) => t.key === trendOf(s))}
			{#snippet row()}
				<span class="size-2 shrink-0 rounded-full" style="background:{tr?.color}" title={tr?.label} aria-hidden="true"></span>
				<span class="flex min-w-0 items-center gap-2 sm:w-80 sm:shrink-0"><SiteAvatar name={s.name} siteId={s.siteId} class="!size-5 !rounded-md !text-[10px]" /><a class="pii truncate font-medium hover:underline" href="/sites/{s.siteId}/actions" title={s.name}>{s.name}</a></span>
				{#if s.comparable}
					<span class="hidden h-1.5 w-24 shrink-0 rounded-full bg-muted md:block" aria-hidden="true"><span class="block h-full rounded-full" style="width:{Math.max(3, (s.clicks.now / maxClicks) * 100)}%; background:var(--chart-1)"></span></span>
					<span class="tnum min-w-0">{fmtInt(s.clicks.now)} clicks <span class="{s.clicks.change == null ? '' : s.clicks.significant ? (s.clicks.change > 0 ? 'text-good' : 'text-bad') : 'text-muted-foreground'}">{s.clicks.change == null ? '' : fmtSigned(s.clicks.change)}</span> <span class="hidden text-xs text-muted-foreground lg:inline">{s.clicks.significant ? 'a real change' : 'within normal wobble'}</span></span>
				{:else}<span class="min-w-0 truncate text-xs text-muted-foreground" title="not compared yet (previous week still downloading or empty)">not compared yet<span class="hidden md:inline">{' '}(previous week still downloading or empty)</span></span>{/if}
				<span class="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">{s.openActions} open{#if s.blockingActions}<StatusPill tone="bad">{s.blockingActions} blocking</StatusPill>{/if}</span>
			{/snippet}
			<li class="text-sm">
				{#if hasDetail(s)}
					<details class="group">
						<summary class="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 hover:bg-accent/30"><ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />{@render row()}</summary>
						<div class="space-y-1 px-4 pb-3 pl-11 text-xs">
							{#if s.queryWinners.length || s.queryLosers.length}
								<div class="grid gap-x-6 gap-y-1 md:grid-cols-2">
									{#if s.queryWinners.length}<div><span class="text-good">Up:</span> {#each s.queryWinners as m}<span class="pii mr-2">{m.key} (+{m.change})</span>{/each}</div>{/if}
									{#if s.queryLosers.length}<div><span class="text-bad">Down:</span> {#each s.queryLosers as m}<span class="pii mr-2">{m.key} ({m.change})</span>{/each}</div>{/if}
								</div>
							{/if}
							{#if s.events.length}<div class="text-muted-foreground">Indexing: {#each s.events.slice(0, 4) as e}<span class="pii mr-2">{label(e.kind)}: {e.url.replace(/^https?:\/\/(www\.)?/, '')}</span>{/each}</div>{/if}
							{#each s.decidedTests as t}<div><span class={t.verdict === 'positive' ? 'text-good' : 'text-bad'}>Test “{t.name}” likely {t.verdict === 'positive' ? 'worked' : 'hurt'}</span>{t.lift != null ? ` (${fmtSigned(t.lift)} vs control)` : ''}</div>{/each}
						</div>
					</details>
				{:else}
					<div class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 pl-[2.6rem]">{@render row()}</div>
				{/if}
			</li>
		{/each}
	</ul>
{/if}

<div class="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-3">
<section id="monthly" class="min-w-0 scroll-mt-20 lg:col-span-2">
	<div class="mb-1 flex flex-wrap items-center gap-3">
		<h2 class="flex items-center gap-2 text-base font-semibold"><span class="ibadge ibadge-sm tone-violet" aria-hidden="true"><Calendar class="size-3.5" /></span>Monthly report</h2>
		<form method="POST" action="?/monthly" use:enhance={busy} class="ml-auto"><button class="btn btn-sm"><Sparkles class="size-3.5" />Make last month's report</button></form>
	</div>
	<Explainer lead="Last calendar month in plain sentences, ready to forward.">
		<p>Made on the 4th of each month (Search Console data lags by about two days), stored here and sent to the same webhook as the digest; <code>DIGEST_MONTHLY=0</code> turns it off. Months differ in length, so changes are compared per day, against the month before and the same month last year once that is stored, and are called real only when they are bigger than normal variation.</p>
	</Explainer>
	{#if data.monthly.shown?.monthly}
		{@const m = data.monthly.shown.monthly}
		<p class="mb-2 text-xs text-muted-foreground">{m.label} · made {ago(data.monthly.shown.createdAt)}{data.monthly.shown.delivery === 'sent' ? ' · sent to the webhook' : data.monthly.shown.delivery === 'failed' ? ` · sending failed: ${data.monthly.shown.message}` : ''}</p>
		<div class="card p-4 text-sm">
			<ul class="pii space-y-1.5">{#each m.headline as h}<li>• {h}</li>{/each}</ul>
			{#if m.sites.length}<details class="mt-3 border-t pt-2 text-xs" style="border-color:var(--border)"><summary class="cursor-pointer text-muted-foreground">Site by site ({m.sites.length})</summary><ul class="pii mt-2 space-y-1.5">{#each m.sites as s (s.siteId)}<li>{monthSentence(s, m.month)}</li>{/each}</ul></details>{/if}
			{#if data.webhook.configured}<form method="POST" action="?/sendMonthly" use:enhance={busy} class="mt-3"><input type="hidden" name="id" value={data.monthly.shown.id} /><button class="btn btn-sm"><Send class="size-3.5" />Send this report to the webhook</button></form>{/if}
		</div>
		{#if data.monthly.history.length > 1}
			{@const latest = data.monthly.history[0]}
			<p class="mt-2 text-xs text-muted-foreground">
				{#if data.monthly.shown.id !== latest.id}<a class="mr-3 font-medium text-foreground hover:underline" href="{pick('month', null)}#monthly">← Latest: {latest.label}</a>{/if}
				Other months: {#each data.monthly.history.filter((h) => h.id !== data.monthly.shown?.id && h.id !== latest.id) as h (h.id)}<a class="mr-3 hover:underline" href="{pick('month', h.id)}#monthly">{h.label}</a>{:else}none{/each}
			</p>
		{/if}
	{:else}
		<EmptyState icon={Calendar} tone="violet" title="No monthly report yet." text="The first is made on the 4th of next month, or make last month's now.">
			<form method="POST" action="?/monthly" use:enhance={busy}><button class="btn btn-sm"><Sparkles class="size-3.5" />Make last month's report</button></form>
		</EmptyState>
	{/if}
</section>

<div class="min-w-0 space-y-4">
	<section id="urgent" class="scroll-mt-20">
		<div class="mb-1 flex items-center gap-2"><h2 class="flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-red" aria-hidden="true"><Bell class="size-3.5" /></span>Urgent announcements</h2><form method="POST" action="?/check" use:enhance={busy} class="ml-auto"><button class="btn btn-sm"><RefreshCw class="size-3.5" />Check now</button></form></div>
		<p class="mb-2 text-xs text-muted-foreground">Blocking problems, sent the moment they are found. The rules you set (traffic falling, pages leaving the index) are on <a class="underline" href="/alerts">Alerts</a>.</p>
		<div class="card p-3 text-sm">
			{#each data.urgent as a (a.id)}
				<div class="border-b py-2 last:border-b-0" style="border-color:var(--border)"><div class="flex items-center gap-2 text-[11px] text-muted-foreground">{ago(a.createdAt)} {#if a.delivery === 'sent'}<StatusPill tone="good">sent</StatusPill>{:else if a.delivery === 'failed'}<StatusPill tone="bad">sending failed</StatusPill>{:else}<StatusPill>in-app only</StatusPill>{/if}</div>
					{#each a.urgent?.items ?? [] as i}<div class="mt-0.5"><span class="pii text-xs text-muted-foreground">{i.site}</span> <a class="hover:underline" href={i.href}>{i.title}</a></div>{/each}</div>
			{:else}<EmptyState compact icon={Bell} tone="green" title="No urgent announcements so far." text="A blocking problem (tracking broken, key pages blocked or de-indexed, a collapse in traffic) is announced here the moment it is found." />{/each}
		</div>
	</section>
	<section>
		<h2 class="mb-1 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-gray" aria-hidden="true"><History class="size-3.5" /></span>Earlier digests</h2>
		<div class="card p-3 text-sm">
			{#each data.history as h (h.id)}<div class="flex items-center gap-2 py-1"><a class="hover:underline" href={pick('id', h.id)}>{h.weekKey ? 'Week of ' + h.weekKey : 'Made by hand, ' + ago(h.createdAt)}</a><span class="ml-auto">{#if h.delivery === 'sent'}<StatusPill tone="good">sent</StatusPill>{:else if h.delivery === 'failed'}<StatusPill tone="bad">send failed</StatusPill>{/if}</span></div>{:else}<EmptyState compact icon={History} title="None yet." text="Each week's digest is kept here." />{/each}
		</div>
	</section>
</div>
</div>
