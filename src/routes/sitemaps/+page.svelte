<script lang="ts">
	import { ConfirmButton } from '$lib/components/ui/confirm';
	import { Skeleton } from '$lib/components/ui/skeleton';
	import { enhance } from '$app/forms';
	import { fmtInt } from '$lib/format';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import SiteAvatar from '$lib/components/SiteAvatar.svelte';
	import { Map as MapIcon, Plug, Send } from '@lucide/svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	let { data, form } = $props();
	let busy = $state(false);
	type Row = Awaited<typeof data.rows>[number];
	const warnOf = (r: Row) => r.sitemaps.reduce((a, s) => a + Number(s.warnings ?? 0), 0);
	const errOf = (r: Row) => r.sitemaps.reduce((a, s) => a + Number(s.errors ?? 0), 0);
	/** One state per site, worst first: the summary's split and the ring both use it. */
	const stateOf = (r: Row) => (r.error ? 'failed' : !r.sitemaps.length ? 'none' : errOf(r) ? 'errors' : warnOf(r) ? 'warnings' : 'clean');
	const STATES = [
		{ key: 'clean', label: 'Clean', color: 'var(--good)' },
		{ key: 'warnings', label: 'Warnings', color: 'var(--warn)' },
		{ key: 'errors', label: 'Errors', color: 'var(--bad)' },
		{ key: 'none', label: 'None submitted', color: 'var(--ord-3)' },
		{ key: 'failed', label: 'Could not ask', color: 'var(--muted-foreground)' }
	];
	const urlsOf = (r: Row) => r.sitemaps.reduce((a, s) => a + (s.contents ?? []).reduce((b, c) => b + Number(c.submitted ?? 0), 0), 0);
</script>

<PageHeader page="/sitemaps" level={1} title="Sitemaps across all sites" lead="Every site's sitemaps as Search Console lists them, with their warnings and errors.">
	{#snippet actions()}
		<form method="POST" action="?/resubmitAll" use:enhance={() => { busy = true; return async ({ update }) => { await update(); busy = false; }; }}>
			<ConfirmButton class="btn btn-primary btn-sm" destructive={false} title="Resubmit every known sitemap?" description="This asks Google to re-read every sitemap of every site. It does not guarantee faster indexing." confirmLabel="Resubmit all"><Send class="size-3.5" />{busy ? 'Resubmitting…' : 'Resubmit all'}</ConfirmButton>
		</form>
	{/snippet}
</PageHeader>
{#if form?.summary}<p class="mb-3 text-sm text-good">{form.summary}</p>{/if}
{#if form?.error}<p class="mb-3 text-sm text-bad">{form.error}</p>{/if}

{#await data.rows}
	<div class="card divide-y">
		{#each Array(6) as _}
			<div class="flex items-center gap-4 p-3"><Skeleton class="h-4 w-48" /><Skeleton class="h-4 w-24" /><Skeleton class="ml-auto h-4 w-40" /></div>
		{/each}
	</div>
	<p class="mt-2 text-xs text-muted-foreground">Asking Search Console about every property…</p>
{:then rows}
	{@const max = Math.max(1, ...rows.map(urlsOf))}
	{#if rows.length === 0}
		<EmptyState icon={MapIcon} title="No sites to ask about yet." text="Sitemaps are read from Search Console for every verified property of a connected Google account.">
			<a class="btn btn-primary btn-sm" href="/connect"><Plug class="size-3.5" />Connect your data</a>
		</EmptyState>
	{:else}
	{@const clean = rows.filter((r) => stateOf(r) === 'clean').length}
	{@const totalUrls = rows.reduce((a, r) => a + urlsOf(r), 0)}
	{@const totalWarn = rows.reduce((a, r) => a + warnOf(r), 0)}
	{@const totalErr = rows.reduce((a, r) => a + errOf(r), 0)}
	{@const totalMaps = rows.reduce((a, r) => a + r.sitemaps.length, 0)}
	{@const flagged = rows.filter((r) => warnOf(r) || errOf(r))}
	{@const worst = [...flagged].sort((x, y) => errOf(y) - errOf(x) || warnOf(y) - warnOf(x))[0]}
	{@const none = rows.filter((r) => stateOf(r) === 'none').length}
	{@const failed = rows.filter((r) => r.error).length}
	<!-- The opening sentence, worst first: errors, warnings, sites without a sitemap, sites that could not be asked. -->
	{#if worst}
		{@const withErr = rows.filter((r) => errOf(r)).length}
		<Verdict tone={withErr ? 'bad' : 'warn'}>{withErr ? `${withErr} of ${rows.length} sites have sitemap errors` : `${flagged.length} of ${rows.length} sites have sitemap warnings, none have errors`}; start with <a class="pii underline" href="/sites/{worst.id}/sitemaps">{worst.name}</a>.</Verdict>
	{:else if none || failed}
		<Verdict tone="warn" text="{none ? `${none} site${none === 1 ? ' has' : 's have'} no sitemap in Search Console` : ''}{none && failed ? '; ' : ''}{failed ? `${failed} could not be asked` : ''}." />
	{:else}
		<Verdict tone="good" text="Every site's sitemaps are free of warnings and errors." />
	{/if}
	<!-- At a glance: how many sites are clean, where the URLs are, and which sites carry warnings or errors. -->
	<div class="stagger snap-row mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
		<section class="card flex items-center gap-4 p-4" aria-label="Sites without warnings or errors">
			<ScoreRing value={clean} max={rows.length} size={72} color="var(--good)" label="{clean}/{rows.length}" sub="clean" title="{clean} of {rows.length} sites have sitemaps with no warnings or errors" />
			<div class="min-w-0 text-sm">
				<div class="font-medium">Sites</div>
				<div class="tnum mt-0.5 text-xs text-muted-foreground"><b class="text-foreground">{totalMaps}</b> sitemap{totalMaps === 1 ? '' : 's'} across {rows.length} site{rows.length === 1 ? '' : 's'}</div>
				<div class="tnum mt-1 text-xs text-muted-foreground">{rows.filter((r) => stateOf(r) === 'none').length} with none submitted{#if rows.some((r) => r.error)}{' · '}<span class="text-bad">{rows.filter((r) => r.error).length} could not be asked</span>{/if}</div>
			</div>
		</section>
		<section class="card p-4 sm:col-span-2" aria-labelledby="flag-h">
			<div class="mb-2 flex items-baseline gap-2"><h2 id="flag-h" class="text-sm font-medium">Warnings and errors by site</h2><span class="text-xs text-muted-foreground">{flagged.length} of {rows.length} site{rows.length === 1 ? '' : 's'}</span></div>
			{#if flagged.length}
				{@const maxIssues = Math.max(1, ...flagged.map((r) => warnOf(r) + errOf(r)))}
				<ul class="space-y-2">
					{#each [...flagged].sort((x, y) => errOf(y) - errOf(x) || warnOf(y) - warnOf(x)).slice(0, 4) as r (r.id)}
						<li>
							<div class="mb-1 flex items-baseline gap-2 text-sm"><a class="pii min-w-0 truncate hover:underline" href="/sites/{r.id}/sitemaps" title={r.name}>{r.name}</a><span class="tnum ml-auto shrink-0 text-xs"><span class={warnOf(r) ? 'text-warn' : 'text-muted-foreground'}>{warnOf(r)} warning{warnOf(r) === 1 ? '' : 's'}</span> · <span class={errOf(r) ? 'text-bad' : 'text-muted-foreground'}>{errOf(r)} error{errOf(r) === 1 ? '' : 's'}</span></span></div>
							<div class="h-2 rounded-full bg-muted" aria-hidden="true"><div class="flex h-full gap-[2px] overflow-hidden rounded-full" style="width:{Math.max(3, ((warnOf(r) + errOf(r)) / maxIssues) * 100)}%">{#if errOf(r)}<span style="flex:{errOf(r)} 1 0; background:var(--bad)"></span>{/if}{#if warnOf(r)}<span style="flex:{warnOf(r)} 1 0; background:var(--warn)"></span>{/if}</div></div>
						</li>
					{/each}
				</ul>
				{#if flagged.length > 4}<p class="mt-2 text-xs text-muted-foreground">and {flagged.length - 4} more in the table below</p>{/if}
			{:else}
				<p class="flex items-center gap-2 text-sm text-good"><span class="size-2 rounded-full" style="background:var(--good)" aria-hidden="true"></span>No sitemap warnings or errors on any site.</p>
			{/if}
		</section>
		<section class="card relative p-4" aria-labelledby="issues-h">
			<h2 id="issues-h" class="mb-2 text-sm font-medium">Totals</h2>
			<div class="mb-3 grid grid-cols-3 gap-2">
				<div><div class="tnum text-2xl font-semibold tracking-tight"><CountUp value={totalUrls} format={fmtInt} /></div><div class="text-[11px] text-muted-foreground">URLs</div></div>
				<div><div class="tnum text-2xl font-semibold tracking-tight {totalWarn ? 'text-warn' : ''}"><CountUp value={totalWarn} format={fmtInt} /></div><div class="text-[11px] text-muted-foreground">warnings</div></div>
				<div><div class="tnum text-2xl font-semibold tracking-tight {totalErr ? 'text-bad' : ''}"><CountUp value={totalErr} format={fmtInt} /></div><div class="text-[11px] text-muted-foreground">errors</div></div>
			</div>
			<SegBar tall={false} title="Sites by sitemap state" format={(v) => `${v} site${v === 1 ? '' : 's'}`} parts={STATES.map((st) => ({ label: st.label, value: rows.filter((r) => stateOf(r) === st.key).length, color: st.color })).filter((p) => p.value)} />
		</section>
	</div>
	<div class="card overflow-x-auto">
		<table class="w-full">
			<thead><tr><th class="th">Site</th><th class="th">Sitemaps</th><th class="th text-right">URLs<span class="max-sm:hidden"> submitted</span></th><th class="th text-right max-sm:hidden">Warnings</th><th class="th text-right">Errors</th><th class="th max-sm:hidden">Last read</th></tr></thead>
			<tbody>
				{#each rows as r (r.id)}
					{@const urls = urlsOf(r)}
					{@const warn = warnOf(r)}
					{@const err = errOf(r)}
					{@const last = r.sitemaps.map((s) => s.lastDownloaded ?? '').sort().pop()}
					<tr>
						<td class="td"><div class="flex items-center gap-2"><SiteAvatar name={r.name} siteId={r.id} class="!size-5 !rounded-md !text-[10px]" /><a class="pii hover:underline" href="/sites/{r.id}/sitemaps">{r.name}</a></div></td>
						{#if r.error}
							<td class="td text-bad" colspan="5">{r.error} <a class="btn btn-xs ml-2" href="/sites/{r.id}/sitemaps">Open and try again</a></td>
						{:else}
							<td class="td">{#if r.sitemaps.length}{r.sitemaps.length}{:else}<StatusPill tone="warn">none submitted</StatusPill> <a class="ml-1 text-xs underline" href="/sites/{r.id}/sitemaps">Submit one</a>{/if}</td>
							<td class="td tnum cellbar text-right" style="--w:{urls / max}">{fmtInt(urls)}</td>
							<td class="td tnum text-right max-sm:hidden {warn ? 'text-warn' : ''}">{warn}</td>
							<td class="td tnum text-right {err ? 'text-bad' : ''}">{err}</td>
							<td class="td tnum max-sm:hidden">{last ? last.slice(0, 10) : '–'}</td>
						{/if}
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
	{/if}
{/await}
