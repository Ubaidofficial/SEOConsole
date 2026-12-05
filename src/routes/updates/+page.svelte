<script lang="ts">
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import { CalendarPlus, ChartLine, Plus, RefreshCw } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { ConfirmButton } from '$lib/components/ui/confirm';
	import { ago } from '$lib/format';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	let { data, form } = $props();
	/** The timeline strip (kinds are categories, not good or bad, so they get identity colours, not red and amber): the last 365 days, one lane per kind, each update a bar from its start to its end (or today while it rolls out). */
	const KINDS = [
		{ key: 'core', label: 'Core', color: 'var(--chart-1)' },
		{ key: 'spam', label: 'Spam', color: 'var(--chart-2)' },
		{ key: 'discover', label: 'Discover', color: 'var(--violet)' },
		{ key: 'other', label: 'Other', color: 'var(--muted-foreground)' }
	];
	const colorOf = (k: string) => (KINDS.find((kk) => kk.key === k) ?? KINDS[3]).color;
	const DAY = 86_400_000;
	const today = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00Z').getTime();
	const from = today - 365 * DAY;
	const at = (d: string) => new Date(d + 'T00:00:00Z').getTime();
	const x = (t: number) => Math.max(0, Math.min(100, ((t - from) / (today + DAY - from)) * 100));
	const inYear = $derived(data.updates.filter((u) => at(u.end ?? u.begin) >= from || !u.end));
	const lanes = $derived(KINDS.map((k) => ({ ...k, list: inYear.filter((u) => (KINDS.some((kk) => kk.key === u.kind) ? u.kind : 'other') === k.key) })).filter((l) => l.list.length));
	const months = Array.from({ length: 12 }, (_, i) => {
		const d = new Date(from);
		const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1 + i, 1));
		return { left: x(m.getTime()), label: m.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' }), year: m.getUTCMonth() === 0 ? m.getUTCFullYear() : null };
	}).filter((m) => m.left < 97);
	const rolling = $derived(data.updates.filter((u) => !u.end));
	/** Days in the last year with at least one update rolling out: how often a ranking change could be Google's, not yours. */
	const busyDays = $derived.by(() => {
		const on = new Set<number>();
		for (const u of inYear) for (let t = Math.max(at(u.begin), from); t <= Math.min(u.end ? at(u.end) : today, today); t += DAY) on.add(t);
		return on.size;
	});
	const latest = $derived(data.updates[0] ?? null);
	const fmtDay = (d: string) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
</script>

<PageHeader page="/updates" level={1} title="Google ranking updates" lead="Google's ranking updates, marked on every chart and flagged on any SEO test they overlap.">
	<p>Core, spam and Discover updates are marked on every site's chart and flagged on any SEO test that overlaps one, because an update can move a section of a site for reasons unrelated to your change.
	The list is read from Google's own <a class="underline" href="https://status.search.google.com/" target="_blank" rel="noreferrer noopener">Search Status Dashboard</a> once a day. That dashboard keeps only recent history, so the app keeps every update it has seen; add older ones by hand.
	Dates are the UTC date of Google's timestamp; Search Console days are Pacific time, so an update can look a day off.</p>
	{#snippet meta()}<span class="text-xs text-muted-foreground">{data.checkedAt ? 'last checked ' + ago(data.checkedAt) : 'not checked yet'}</span>{/snippet}
	{#snippet actions()}<form method="POST" action="?/import" use:enhance><button class="btn btn-primary btn-sm"><RefreshCw class="size-3.5" />Check Google now</button></form>{/snippet}
</PageHeader>
<!-- The opening sentence: is an update rolling out now, so that a ranking move could be Google's rather than yours. -->
{#if rolling.length}
	<Verdict tone="warn" text="The {rolling[0].name} has been rolling out since {fmtDay(rolling[0].begin)}: ranking moves now may be Google's, not yours." detail={rolling.length > 1 ? `${rolling.length - 1} more update${rolling.length === 2 ? ' is' : 's are'} rolling out too.` : ''} />
{:else if latest}
	<Verdict tone="info" text="No update is rolling out{latest.end ? `; the last one, the ${latest.name}, finished ${fmtDay(latest.end)}` : ''}." />
{/if}

{#if form?.ok}<p class="mb-3 text-sm text-good">{form.ok}</p>{/if}{#if form?.error}<p class="mb-3 text-sm text-bad">{form.error}</p>{/if}

{#if data.updates.length}
	<!-- At a glance: is one rolling out now, how much of the year had one running, and when each kind landed. -->
	<div class="stagger mb-4 grid grid-cols-1 gap-3 lg:grid-cols-4">
		<section class="card flex items-center gap-4 p-4" aria-label="Last 12 months">
			<ScoreRing value={busyDays} max={365} size={72} color="var(--chart-1)" label="{Math.round((busyDays / 365) * 100)}%" sub="of the year" title="{inYear.length} updates in the last 12 months; one was rolling out on {busyDays} of 365 days" />
			<div class="min-w-0 text-sm">
				{#if rolling.length}
					<div class="flex flex-wrap items-center gap-1.5 font-medium"><StatusPill tone="info" pulse>rolling out</StatusPill></div>
					<div class="mt-1 text-xs"><b>{rolling[0].name}</b> <span class="text-muted-foreground">since {fmtDay(rolling[0].begin)}</span>{#if rolling.length > 1}<span class="text-muted-foreground"> and {rolling.length - 1} more</span>{/if}</div>
				{:else if latest}
					<div class="font-medium">None rolling out</div>
					<div class="mt-1 text-xs text-muted-foreground">Last: <b class="text-foreground">{latest.name}</b>{#if latest.end}, done {fmtDay(latest.end)}{/if}</div>
				{/if}
				<div class="tnum mt-1 text-xs text-muted-foreground"><b class="text-foreground">{busyDays}</b> of 365 days had one running</div>
			</div>
		</section>
		<section class="card min-w-0 p-4 lg:col-span-3" aria-labelledby="tl-h">
			<div class="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
				<h2 id="tl-h" class="text-sm font-medium">The last 12 months</h2>
				<ul class="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">{#each lanes as l (l.key)}<li class="inline-flex items-center gap-1.5"><span class="size-2 rounded-full" style="background:{l.color}" aria-hidden="true"></span>{l.label}<span class="tnum text-foreground">{l.list.length}</span></li>{/each}</ul>
			</div>
			<div class="relative" role="img" aria-label="Timeline of the last 12 months: {inYear.map((u) => `${u.name}, ${u.begin} to ${u.end ?? 'now'}`).join('; ')}">
				<div class="space-y-1.5">
					{#each lanes as l (l.key)}
						<div class="flex items-center gap-2">
							<span class="w-14 shrink-0 text-[11px] text-muted-foreground">{l.label}</span>
							<div class="relative h-4 flex-1 rounded bg-muted/60">
								{#each l.list as u (u.id)}
									{@const a = x(at(u.begin))}
									{@const b = x((u.end ? at(u.end) : today) + DAY)}
									<span class="absolute inset-y-0 rounded-[3px] {u.end ? '' : 'animate-pulse'}" style="left:{a}%; width:max(4px, calc({b - a}% - 2px)); background:{l.color}" title="{u.name}: {u.begin} → {u.end ?? 'rolling out'}"></span>
								{/each}
							</div>
						</div>
					{/each}
				</div>
				<div class="relative mt-1 ml-16 h-4 text-[10px] text-muted-foreground" aria-hidden="true">
					{#each months as m, i}<span class="absolute top-0 {i % 2 ? 'max-sm:hidden' : ''}" style="left:{m.left}%">{m.label}{#if m.year}<span class="ml-0.5 opacity-70">{String(m.year).slice(2)}</span>{/if}</span>{/each}
				</div>
			</div>
			{#if data.updates.length > inYear.length}<p class="mt-1 text-[11px] text-muted-foreground">{data.updates.length - inYear.length} older update{data.updates.length - inYear.length === 1 ? '' : 's'} in the list below.</p>{/if}
		</section>
	</div>
{/if}

<div class="card overflow-hidden">
	<details class="border-b" style="border-color:var(--border)">
		<summary class="flex cursor-pointer items-center gap-2 px-4 py-2.5 text-sm"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><CalendarPlus class="size-3.5" /></span><span class="font-medium">Add an older update</span><span class="hidden text-xs text-muted-foreground sm:inline">Google's dashboard keeps only recent history</span></summary>
		<form method="POST" action="?/add" use:enhance class="flex flex-wrap items-end gap-2 px-4 pb-3">
			<label class="w-full text-xs text-muted-foreground sm:w-auto">Name<input class="input mt-1 block w-full sm:w-72" name="name" placeholder="e.g. March 2025 core update" required /></label>
			<label class="text-xs text-muted-foreground">Started<input class="input mt-1 block" type="date" name="begin" required /></label>
			<label class="text-xs text-muted-foreground">Finished (optional)<input class="input mt-1 block" type="date" name="end" /></label>
			<button class="btn"><Plus class="size-3.5" />Add</button>
		</form>
	</details>
	<ShowMore items={data.updates} limit={10} noun="updates">
		{#snippet children(rows)}
			<div class="overflow-x-auto">
				<table class="w-full">
					<thead><tr><th class="th">Update</th><th class="th">Type</th><th class="th">Started</th><th class="th">Finished</th><th class="th text-right" title="Days from start to finish">Days</th><th class="th" title="Sites where clicks per day likely rose or fell after it finished, beyond normal variation, the trend before and last year’s pattern">Your sites</th><th class="th">Source</th><th class="th relative"><span class="sr-only">Actions</span></th></tr></thead>
					<tbody>
						{#each rows as u (u.id)}
							<tr>
								<td class="td !py-2 font-medium">{u.name}</td><td class="td !py-2 text-xs"><span class="inline-flex items-center gap-1.5"><span class="size-2 shrink-0 rounded-full" style="background:{colorOf(u.kind)}" aria-hidden="true"></span>{u.kind}</span></td>
								<td class="td tnum !py-2 whitespace-nowrap text-xs">{u.begin}</td><td class="td tnum !py-2 whitespace-nowrap text-xs">{#if u.end}{u.end}{:else}<StatusPill tone="info" pulse>rolling out</StatusPill>{/if}</td>
								<td class="td tnum !py-2 text-right text-xs text-muted-foreground">{Math.round(((u.end ? at(u.end) : today) - at(u.begin)) / DAY) + 1}</td>
								<td class="td !py-2 text-xs">
									{#if data.impact[u.id]}{@const im = data.impact[u.id]}
										{#if im.hurt.length}<span class="text-bad">hurt</span> {#each im.hurt.slice(0, 2) as h, i (h.id)}{i ? ', ' : ''}<a class="pii underline" href="/sites/{h.id}/diagnose" title="{Math.round(h.change * 100)}% clicks per day after it">{h.name}</a>{/each}{#if im.hurt.length > 2} +{im.hurt.length - 2}{/if}{/if}
										{#if im.helped.length}<span class="whitespace-nowrap {im.hurt.length ? 'ml-1' : ''}"><span class="text-good">helped</span> {im.helped.length}</span>{/if}
										{#if !im.hurt.length && !im.helped.length}<span class="text-muted-foreground">no clear effect on {im.judged}</span>{/if}
									{:else}<span class="text-muted-foreground">–</span>{/if}
								</td>
								<td class="td !py-2 text-xs text-muted-foreground">{u.source === 'google' ? 'Google' : 'added by hand'}</td>
								<td class="td !py-2 text-right">{#if u.source === 'manual'}<form method="POST" action="?/remove" use:enhance><input type="hidden" name="id" value={u.id} /><ConfirmButton title="Remove this update?" description="Only your own entry is removed." confirmLabel="Remove">Remove</ConfirmButton></form>{/if}</td>
							</tr>
						{:else}<tr><td class="td" colspan="8"><EmptyState compact icon={ChartLine} title="No updates stored yet." text="Check Google now to read the recent ones from Google's Search Status Dashboard." /></td></tr>{/each}
					</tbody>
				</table>
			</div>
		{/snippet}
	</ShowMore>
</div>
