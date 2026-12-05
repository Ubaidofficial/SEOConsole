<script lang="ts">
	import PageHeader from '$lib/components/PageHeader.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import Delta from '$lib/components/Delta.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import BarList from '$lib/components/viz/BarList.svelte';
	import { CircleCheck, CircleX, Info, TriangleAlert, MousePointerClick, Eye, Percent, Target, ListChecks, Search, FileText, CalendarClock, ChevronDown } from '@lucide/svelte';
	import type { Icon } from '$lib/icons';
	import { CAUSE_ADVICE, CAUSE_LABEL, type Cause } from '$lib/diagnose';
	import { fmtInt, fmtSigned } from '$lib/format';
	import { page } from '$app/state';
	let { data } = $props();
	/** the period this diagnosis covers, carried to the tab a step links to */
	const periodQ = $derived(page.url.searchParams.get('from') ? `from=${encodeURIComponent(page.url.searchParams.get('from')!)}` : `days=${data.days}`);
	const d = $derived(data.d);
	const tone: Record<string, string> = { ok: 'tone-green', check: 'tone-red', wait: 'tone-amber', info: 'tone-blue' };
	const mark: Record<string, string> = { ok: 'OK', check: 'Look here', wait: 'Wait', info: 'Note' };
	const glyph: Record<string, Icon> = { ok: CircleCheck, check: CircleX, wait: TriangleAlert, info: Info };
	const CAUSE_COLOR: Record<Cause, string> = { demand: 'var(--chart-1)', ranking: 'var(--warn)', clickrate: 'var(--violet)', lost: 'var(--bad)', new: 'var(--good)', noise: 'var(--muted-foreground)' };
	const sign = (n: number) => (n > 0 ? '+' : '') + fmtInt(Math.round(n));
	const pctText = (v: number | null, what: string) => (v == null ? 'n/a' : `${what} ${v > 0 ? '+' : ''}${Math.round(v * 100)}%`);
	const stepCount = (s: string) => d.steps.filter((x) => x.status === s).length;
	/** Checks that need nothing from you: fine, or only a note. */
	const clear = $derived(stepCount('ok') + stepCount('info'));
	const ringColor = $derived(stepCount('check') ? 'var(--bad)' : stepCount('wait') ? 'var(--warn)' : 'var(--good)');
	/** One scale for both halves of the split, so the longer bar is the bigger part. */
	const splitMax = $derived(Math.max(1, Math.abs(d.split.demand), Math.abs(d.split.clickRate)));
	const splitRows = $derived([
		{ label: 'Impressions', icon: Eye, v: d.split.demand, note: pctText(d.split.impressionsPct, 'impressions') },
		{ label: 'Click rate', icon: Percent, v: d.split.clickRate, note: pctText(d.split.ctrPct, 'click rate') }
	]);
	const verdictTone = (v: string) => (v === 'hurt' ? 'bad' : v === 'helped' ? 'good' : 'muted');
	const verdictCounts = $derived([...new Set(data.updates.map((u) => u.verdict))].map((v) => ({ v, n: data.updates.filter((u) => u.verdict === v).length })));
	/**
	 * The headline's own cases: no history yet (info); "wait before changing anything" (warn); a real drop (bad); within noise or up
	 * (good, or warn while a check still says "Look here").
	 */
	const headTone = $derived(!d.comparable ? 'info' : d.hold ? 'warn' : d.clicks.significant && d.clicks.change < 0 ? 'bad' : stepCount('check') ? 'warn' : 'good');
	/** A change within noise is shown grey, not as a gain or a loss. */
	const real = $derived(d.clicks.significant);
	const perDay = (v: number | null) => (v == null ? '–' : v.toFixed(v < 10 ? 1 : 0));
	/** A check's answer usually opens with a short verdict ("Yes", "No", "A few pages") before a colon: that verdict is shown as a pill, the rest when the check is opened. */
	function answerOf(detail: string) {
		const m = /^([^:.]{1,40}):\s+(.+)$/s.exec(detail);
		return m && m[1].split(/\s+/).length <= 5 ? { short: m[1], rest: m[2].replace(/^./, (c) => c.toUpperCase()) } : { short: '', rest: detail };
	}
	const pillTone: Record<string, string> = { ok: 'pill-good', check: 'pill-bad', wait: 'pill-warn', info: 'pill-info' };
</script>

<PageHeader tab="/diagnose" title="Diagnose" lead="Why did clicks change? The checks to run, in order, before you touch a page.">
	<p>After a drop the usual mistake is to delete, redirect or rewrite pages straight away. This page checks, from the data already stored, whether the change is bigger than noise, whether it is fewer impressions or fewer clicks per impression, which searches lost the most and whether that looks like ranking, demand, click rate or a page that vanished, whether it is a few pages or the whole site, whether pages left the index, whether a Google update is still rolling out, and what the same weeks did last year.</p>
	<p>The split into impressions and click rate is exact (clicks = impressions × click rate). The cause labels on searches are rules of thumb with fixed thresholds (position worse by 2 or more places, impressions down 20% or more, click rate down 25% or more): they say where to look, not why Google did it. Nothing here calls Google.</p>
</PageHeader>

<Verdict tone={headTone}><span class="pii">{d.headline}</span>{#if d.hold} <StatusPill tone="warn">wait before changing anything</StatusPill>{/if}</Verdict>

<!-- At a glance: the checks, the clicks, and which half of clicks = impressions × click rate moved them. -->
<div class="stagger snap-row relative mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
	<section class="card flex items-center gap-4 p-4 sm:col-span-2" aria-label="Checks">
		<ScoreRing value={clear} max={d.steps.length} size={76} color={ringColor} label={String(clear)} sub="of {d.steps.length} clear" title="{clear} of {d.steps.length} checks need nothing from you" />
		<div class="min-w-0 flex-1">
			<h3 class="font-medium"><span class="tnum">{clear}</span> of {d.steps.length} checks need nothing from you</h3>
			<p class="tnum mt-1 text-xs text-muted-foreground">{d.period.start} to {d.period.end}, against {d.period.prevStart} to {d.period.prevEnd}.</p>
			{#if d.note}<p class="mt-1.5 text-sm text-warn">{d.note}</p>{/if}
			<div class="mt-2 flex flex-wrap gap-1.5 text-[11px]">
				{#each ['check', 'wait', 'info', 'ok'] as s}
					{#if stepCount(s)}{@const G = glyph[s]}<span class="chip gap-1"><G class="size-3 {s === 'check' ? 'text-bad' : s === 'wait' ? 'text-warn' : s === 'ok' ? 'text-good' : 'text-link'}" aria-hidden="true" />{mark[s]} <span class="tnum text-muted-foreground">{stepCount(s)}</span></span>{/if}
				{/each}
			</div>
		</div>
	</section>
	{#if d.comparable}
		<section class="card p-4" aria-labelledby="clicks-h">
			<div class="flex items-center gap-1.5 text-xs text-muted-foreground"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><MousePointerClick class="size-3.5" /></span><h2 id="clicks-h">Clicks</h2></div>
			<div class="mt-1 flex items-baseline gap-2"><span class="tnum text-2xl font-semibold tracking-tight"><CountUp value={d.clicks.now} format={fmtInt} /></span>{#if real}<Delta value={d.clicks.pct} pill />{:else}<span class="pill pill-muted tnum text-xs" title="Within normal noise">{fmtSigned(d.clicks.pct)}</span>{/if}</div>
			<div class="tnum text-xs text-muted-foreground">was {fmtInt(d.clicks.prev)} · <span class={!real ? '' : d.clicks.change < 0 ? 'text-bad' : d.clicks.change > 0 ? 'text-good' : ''}>{sign(d.clicks.change)}</span> clicks</div>
			<div class="mt-3 flex items-center gap-1.5 border-t pt-2 text-xs text-muted-foreground" style="border-color:var(--border)"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><Target class="size-3.5" /></span>Average position <b class="tnum ml-auto text-sm text-foreground">{d.split.positionNow.toFixed(1)}</b><Delta value={d.split.positionNow - d.split.positionPrev} mode="pos" /><span class="tnum">was {d.split.positionPrev.toFixed(1)}</span></div>
		</section>
		<section class="card p-4" aria-labelledby="split-h">
			<h2 id="split-h" class="text-sm font-medium">What moved it</h2>
			<p class="mb-2.5 text-[11px] text-muted-foreground">Change in clicks from each half; the two add up exactly.</p>
			<ul class="space-y-2.5">
				{#each splitRows as r (r.label)}
					{@const G = r.icon}
					{@const w = (Math.abs(r.v) / splitMax) * 50}
					<li>
						<div class="mb-1 flex items-baseline gap-1.5 text-xs"><G class="size-3 self-center text-muted-foreground" aria-hidden="true" /><span>From {r.label.toLowerCase()}</span><b class="tnum ml-auto text-sm">{sign(r.v)}</b></div>
						<div class="relative h-2 rounded-full bg-muted" role="img" aria-label="From {r.label.toLowerCase()}: {sign(r.v)} clicks ({r.note})">
							<span class="absolute inset-y-[-2px] left-1/2 w-px bg-foreground/30" aria-hidden="true"></span>
							{#if r.v !== 0}<span class="absolute inset-y-0 rounded-full" style="{r.v < 0 ? `right:50%` : `left:50%`}; width:{Math.max(1.5, w)}%; background:{r.v < 0 ? 'var(--bad)' : 'var(--good)'}"></span>{/if}
						</div>
						<div class="tnum mt-0.5 text-[11px] text-muted-foreground">{r.note}</div>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</div>

<section class="card mb-4 p-4" aria-labelledby="checks-h">
	<div class="mb-2.5 flex flex-wrap items-baseline gap-x-2"><h3 id="checks-h" class="flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-amber" aria-hidden="true"><ListChecks class="size-3.5" /></span>The checks, in order</h3><span class="hidden text-xs text-muted-foreground sm:inline">click one for the full answer</span></div>
	<ol class="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
		{#each d.steps as s (s.n)}
			{@const G = glyph[s.status] ?? Info}
			<li class="min-w-0">
				<details class="group h-full rounded-lg border {s.status === 'check' ? 'border-bad/40 bg-bad/5' : s.status === 'wait' ? 'border-warn/40 bg-warn/5' : ''}">
					<summary class="flex h-full cursor-pointer list-none gap-2.5 px-3 py-2 hover:bg-accent/30 [&::-webkit-details-marker]:hidden">
						<span class="ibadge ibadge-sm relative mt-0.5 shrink-0 {tone[s.status] ?? 'tone-gray'}" title={mark[s.status]}><G class="size-3.5" aria-hidden="true" /><span class="sr-only">{mark[s.status]}</span></span>
						<span class="min-w-0 flex-1">
							<span class="flex items-start gap-1 text-sm font-medium"><span class="flex-1">{s.question}</span><ChevronDown class="mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" /></span>
							{#each [answerOf(s.detail)] as a}
								{#if a.short}<span class="mt-1 flex flex-wrap items-center gap-1.5"><span class="pill {pillTone[s.status] ?? 'pill-muted'}">{a.short}</span></span>{/if}
								<span class="pii mt-1 text-xs text-muted-foreground {a.short ? 'hidden group-open:block' : 'line-clamp-1 group-open:line-clamp-none'}">{a.short ? a.rest : s.detail}</span>
							{/each}
							{#if s.link}<a class="mt-1.5 inline-flex text-xs font-medium text-primary underline-offset-2 hover:underline" href="/sites/{data.site.id}{s.link.tab}{s.link.tab.includes('?') ? '&' : '?'}{periodQ}">{s.link.label} →</a>{/if}
						</span>
					</summary>
				</details>
			</li>
		{/each}
	</ol>
</section>

{#if d.causes.length || d.concentration.pages.length}
	<div class="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-5">
		{#if d.causes.length}
			<section class="card p-4 {d.concentration.pages.length ? 'lg:col-span-3' : 'lg:col-span-5'}" aria-labelledby="causes-h">
				<h3 id="causes-h" class="mb-1 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-amber" aria-hidden="true"><Search class="size-3.5" /></span>Where the lost clicks went</h3>
				<p class="mb-3 text-xs text-muted-foreground">Searches that lost clicks, by what most plausibly explains each one.</p>
				<SegBar tall={false} title="Clicks lost by cause" format={(v) => `${fmtInt(v)} clicks`} parts={d.causes.slice(0, 6).map((c) => ({ label: CAUSE_LABEL[c.cause], value: c.clicks, color: CAUSE_COLOR[c.cause] }))} />
				<div class="mt-3 divide-y rounded-lg border">
					{#each d.causes as c, i (c.cause)}
						<details class="group" open={i === 0}>
							<summary class="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 hover:bg-accent/30 [&::-webkit-details-marker]:hidden">
								<span class="size-2.5 shrink-0 rounded-full" style="background:{CAUSE_COLOR[c.cause]}" aria-hidden="true"></span>
								<b class="min-w-[min(14rem,100%)] flex-1 text-sm">{CAUSE_LABEL[c.cause]}</b>
								<span class="chip">{fmtInt(c.rows)} searches</span><span class="chip">{fmtInt(c.clicks)} clicks lost</span>
								<ChevronDown class="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
							</summary>
							<div class="px-3 pb-2.5">
								<p class="text-xs text-muted-foreground">{CAUSE_ADVICE[c.cause]}</p>
								{#if c.examples.length}
									{@const maxEx = Math.max(1, ...c.examples.map((e) => e.clicks))}
									<div class="mt-1 overflow-x-auto"><table class="w-full text-sm"><thead><tr><th class="th">Search</th><th class="th text-right">Clicks lost</th><th class="th text-right">Impr. now</th><th class="th text-right">Position</th></tr></thead><tbody>
										{#each c.examples as e}
											<tr><td class="td pii max-w-60 truncate" title={e.key}>{e.key}</td><td class="td tnum cellbar text-right" style="--w:{e.clicks / maxEx}; --bar:{CAUSE_COLOR[c.cause]}">{fmtInt(e.clicks)}</td><td class="td tnum text-right">{fmtInt(e.impressions)}</td><td class="td tnum whitespace-nowrap text-right">{e.position.prev || '–'} → {e.position.now || '–'}</td></tr>
										{/each}
									</tbody></table></div>
								{/if}
							</div>
						</details>
					{/each}
				</div>
			</section>
		{/if}
		{#if d.concentration.pages.length}
			<section class="card p-4 {d.causes.length ? 'lg:col-span-2' : 'lg:col-span-5'}" aria-labelledby="pages-h">
				<h3 id="pages-h" class="mb-3 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-amber" aria-hidden="true"><FileText class="size-3.5" /></span>The pages that lost the most</h3>
				<div class="mb-4 flex items-center gap-3">
					<ScoreRing value={Math.round(d.concentration.topShare * 100)} size={56} color={d.concentration.concentrated ? 'var(--warn)' : 'var(--chart-1)'} label="{Math.round(d.concentration.topShare * 100)}%" title="The top {d.concentration.pages.length} pages account for {Math.round(d.concentration.topShare * 100)}% of the lost clicks" />
					<p class="text-xs text-muted-foreground"><b class="text-foreground">{d.concentration.concentrated ? 'A few pages account for most of it.' : 'The loss is spread over many pages.'}</b> Share of the lost clicks from these {d.concentration.pages.length}.</p>
				</div>
				<BarList items={d.concentration.pages.map((p) => ({ label: p.key, value: p.lost, pii: true }))} color="var(--bad)" format={fmtInt} unit="lost" />
			</section>
		{/if}
	</div>
{/if}

{#if data.updates.length}
	<section class="card mb-4 p-4" id="updates" aria-labelledby="updates-h">
		<div class="mb-1 flex flex-wrap items-center gap-2">
			<h3 id="updates-h" class="flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-amber" aria-hidden="true"><CalendarClock class="size-3.5" /></span>Google updates and this site</h3>
			<span class="flex flex-wrap gap-1.5 sm:ml-auto">{#each verdictCounts as c (c.v)}<StatusPill tone={verdictTone(c.v)}>{data.verdictText[c.v]} <span class="tnum">{c.n}</span></StatusPill>{/each}</span>
		</div>
		<p class="mb-2 text-xs text-muted-foreground">Clicks per day in the 28 days after each update finished against the 28 days before it began, checked against the trend before and the same dates last year.</p>
		<ShowMore items={data.updates} limit={4} noun="updates">
			{#snippet children(rows)}
				<div class="overflow-x-auto"><table class="w-full text-sm">
					<thead><tr><th class="th">Update</th><th class="th text-right" title="Clicks per day, 28 days before it began">Before</th><th class="th text-right" title="Clicks per day, 28 days after it finished">After</th><th class="th text-right">Change</th><th class="th text-right" title="What the site was already doing: the 28 days before against the 28 before those">Trend before</th><th class="th text-right" title="The same two windows a year earlier">Last year</th><th class="th">Verdict</th></tr></thead>
					<tbody>
						{#each rows as u (u.id)}
							<tr>
								<td class="td"><div>{u.name}</div><div class="tnum text-[11px] whitespace-nowrap text-muted-foreground">{u.begin} → {u.end ?? 'ongoing'}</div></td>
								<td class="td tnum text-right">{perDay(u.beforePerDay)}</td>
								<td class="td tnum text-right">{perDay(u.afterPerDay)}</td>
								<td class="td tnum text-right">{fmtSigned(u.change)}</td>
								<td class="td tnum text-right text-muted-foreground">{fmtSigned(u.trendBefore)}</td>
								<td class="td tnum text-right text-muted-foreground">{fmtSigned(u.lastYear)}</td>
								<td class="td" title={u.why}><StatusPill tone={verdictTone(u.verdict)}>{data.verdictText[u.verdict]}</StatusPill></td>
							</tr>
						{/each}
					</tbody>
				</table></div>
			{/snippet}
		</ShowMore>
		<p class="mt-2 text-xs text-muted-foreground">A verdict is a coincidence in time, not proof: a launch, migration or seasonal peak in the same weeks moves the same numbers. Hover a verdict for the reason.</p>
	</section>
{/if}
