<script lang="ts">
	import CsvButton from '$lib/components/CsvButton.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import { ScanSearch, ListOrdered, LoaderCircle, Check, CircleX, TriangleAlert, Info, ClipboardCheck, RefreshCw, ExternalLink } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { flip } from 'svelte/animate';
	import { fade } from 'svelte/transition';
	import { ms } from '$lib/motion';
	import { ago } from '$lib/format';
	import { isBranded } from '$lib/analytics';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import BarList from '$lib/components/viz/BarList.svelte';
	let { data, form } = $props();
	/** A page handed over from another tab (?url=…): opened and scrolled to when it was checked, otherwise filled in ready to check. */
	const wanted = $derived(page.url.searchParams.get('url')?.trim() || null);
	const norm = (u: string) => u.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '').toLowerCase();
	const wantedRow = $derived(wanted ? (data.rows.find((r) => norm(r.url) === norm(wanted)) ?? null) : null);
	$effect(() => {
		if (!wantedRow) return;
		band = 'all';
		queueMicrotask(() => document.getElementById(`op-${encodeURIComponent(wantedRow.url)}`)?.scrollIntoView({ block: 'center' }));
	});
	/** A short name per check, for the "most common" chart (the full message stays on each page's row). */
	const ISSUE_LABEL: Record<string, string> = {
		'no-title': 'No title', 'long-title': 'Title may be cut off', 'short-title': 'Very short title', 'no-description': 'No meta description', 'long-description': 'Description may be cut off',
		'no-h1': 'No H1', 'multi-h1': 'Several H1s', noindex: 'Noindex', 'canonical-elsewhere': 'Canonical points elsewhere', 'no-lang': 'No lang attribute', 'no-viewport': 'No viewport tag',
		'no-og': 'No social preview tags', 'bad-jsonld': 'Broken structured data', 'img-alt': 'Images without alt', 'top-query-missing': 'Top search not in title or H1', 'top-query-not-in-title': 'Top search not in title'
	};
	type Band = 'all' | 'poor' | 'fair' | 'good';
	let band = $state<Band>('all');
	const bandOf = (score: number | null | undefined): Band | null => (score == null ? null : score >= 85 ? 'good' : score >= 60 ? 'fair' : 'poor');
	const bands = $derived({ good: data.rows.filter((r) => bandOf(r.score) === 'good').length, fair: data.rows.filter((r) => bandOf(r.score) === 'fair').length, poor: data.rows.filter((r) => bandOf(r.score) === 'poor').length });
	const common = $derived.by(() => {
		const n = new Map<string, number>();
		for (const r of data.rows) for (const id of new Set((r.issues ?? []).map((i) => i.id))) n.set(id, (n.get(id) ?? 0) + 1);
		return [...n].map(([id, value]) => ({ label: ISSUE_LABEL[id] ?? id, value }));
	});
	/** Of the searches each page earns clicks for, the share whose words appear in its title, description and H1. */
	const coverage = $derived.by(() => {
		const qs = data.rows.flatMap((r) => r.queries ?? []);
		const share = (k: 'title' | 'description' | 'h1') => (qs.length ? qs.filter((q) => q[k] !== 'none').length / qs.length : null);
		return { n: qs.length, parts: [['Title', share('title')], ['Description', share('description')], ['H1', share('h1')]] as const };
	});
	const sorted = $derived([...data.rows].sort((a, b) => (a.score ?? 101) - (b.score ?? 101)).filter((r) => band === 'all' || bandOf(r.score) === band));
	/** The lowest-scoring checked page, whatever the band filter: the one to fix first. */
	const lowest = $derived(data.rows.filter((r) => r.score != null).reduce<(typeof data.rows)[number] | null>((b, r) => ((r.score as number) < (b?.score ?? 101) ? r : b), null));
	const sevCount = (r: (typeof data.rows)[number], sev: 'bad' | 'warn' | 'info') => (r.issues ?? []).filter((i) => i.severity === sev).length;
	const split = (u: string) => {
		const x = u.replace(/^https?:\/\/(www\.)?/, '');
		const at = x.indexOf('/');
		return at < 0 ? { host: x, path: '/' } : { host: x.slice(0, at), path: x.slice(at) || '/' };
	};
	let busy = $state<string | null>(null);
	const submit = (n: string) => () => {
		busy = n;
		return async ({ update }: { update: () => Promise<void> }) => {
			await update();
			busy = null;
		};
	};
	const sevTone = { bad: 'text-bad', warn: 'text-warn', info: 'text-muted-foreground' } as const;
	const sevIcon = { bad: CircleX, warn: TriangleAlert, info: Info } as const;
	const m: Record<string, [string, 'good' | 'warn' | 'bad']> = { exact: ['exact', 'good'], 'all-words': ['all words', 'good'], 'some-words': ['some words', 'warn'], none: ['missing', 'bad'] };
</script>

<PageHeader tab="/onpage" title="On-page" lead="Checks a page's title, description and H1 against the queries it earns clicks for.">
	<p>Fetches a page from this site and checks its title, meta description and H1 against the queries it already earns clicks for: does the page say what people search for? Also flags a missing or very long title, no description, no or several H1s, noindex and a canonical pointing elsewhere.
		Only this site's own pages are fetched, JavaScript is not run (a title or H1 added by script reads as missing), and the 60 / 155-character lengths are folk rules, since Google truncates by pixel width.</p>
	{#snippet actions()}
		<form method="POST" action="?/top" use:enhance={submit('top')}><button class="btn btn-primary btn-sm" disabled={busy !== null}>{#if busy === 'top'}<LoaderCircle class="size-3.5 animate-spin" />Checking…{:else}<ListOrdered class="size-3.5" />Check top 15 pages{/if}</button></form>
	{/snippet}
</PageHeader>

{#if data.rows.length && lowest}
	{@const lp = split(lowest.url).path}
	<Verdict tone={bands.poor ? 'bad' : bands.fair ? 'warn' : 'good'}>
		{#if bands.poor}<b class="tnum">{bands.poor}</b> of {data.rows.length} pages score under 60; start with <span class="pii">{lp}</span> (<span class="tnum">{lowest.score}</span>).
		{:else if bands.fair}No page scores under 60; <b class="tnum">{bands.fair}</b> need work, lowest <span class="pii">{lp}</span> (<span class="tnum">{lowest.score}</span>).
		{:else}All {data.rows.length} checked pages score 85 or more: nothing to fix.{/if}
	</Verdict>
{/if}

<section class="card mb-4 p-4">
	<div class="flex flex-wrap items-start gap-3">
		<form method="POST" action="?/urls" use:enhance={submit('urls')} class="flex min-w-64 flex-1 gap-2"><textarea class="input h-9 min-w-0 flex-1 !py-1.5" name="urls" value={wanted && !wantedRow ? wanted : ''} aria-label="Page URLs to check" placeholder="Paste full URLs to check, one per line (up to 25)"></textarea><button class="btn" disabled={busy !== null}>{#if busy === 'urls'}<LoaderCircle class="size-3.5 animate-spin" />Checking…{:else}<ScanSearch class="size-3.5" />Check{/if}</button></form>
	</div>
	{#if form?.ok}<p class="mt-2 text-sm text-good">{form.ok}</p>{/if}{#if form?.error}<p class="mt-2 text-sm text-bad">{form.error}</p>{/if}
</section>

{#if data.rows.length}
	<div class="stagger snap-row relative mb-4 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
		<section class="card flex items-center gap-4 p-4 md:col-span-2 lg:col-span-1" aria-labelledby="bands-h">
			<ScoreRing value={data.avgScore} size={84} sub="avg score" title="Average score {data.avgScore ?? 'unknown'} out of 100" />
			<div class="min-w-0 flex-1">
				<h2 id="bands-h" class="text-sm font-medium">{data.rows.length} page{data.rows.length === 1 ? '' : 's'} checked</h2>
				<p class="mb-2 text-[11px] text-muted-foreground">Out of 100: a relative aid, not a Google measure.{#if data.failed} <span class="text-bad">{data.failed} could not be fetched.</span>{/if}</p>
				<SegBar tall={false} title="Pages by score" format={(v) => `${v} page${v === 1 ? '' : 's'}`} legend={false} parts={[{ label: 'Poor (under 60)', value: bands.poor, color: 'var(--bad)' }, { label: 'Needs work (60–84)', value: bands.fair, color: 'var(--warn)' }, { label: 'Good (85+)', value: bands.good, color: 'var(--good)' }]} />
				<div class="mt-2 flex flex-wrap gap-1">
					{#each [['poor', 'Poor', bands.poor, 'var(--bad)'], ['fair', 'Needs work', bands.fair, 'var(--warn)'], ['good', 'Good', bands.good, 'var(--good)']] as const as [k, label, n, color]}
						<button class="chip gap-1.5 {band === k ? 'chip-on' : ''}" aria-pressed={band === k} disabled={!n} onclick={() => (band = band === k ? 'all' : k)}><span class="size-2 rounded-full" style="background:{color}" aria-hidden="true"></span>{label} <span class="tnum text-muted-foreground">{n}</span></button>
					{/each}
				</div>
			</div>
		</section>
		<section class="card p-4" aria-labelledby="common-h">
			<h2 id="common-h" class="mb-2.5 text-sm font-medium">Most common issues <span class="font-normal text-muted-foreground">· pages with each</span></h2>
			{#if common.length}<BarList items={common} limit={3} color="var(--warn)" />{:else}<p class="text-sm text-good">No issues found.</p>{/if}
		</section>
		<section class="card p-4" aria-labelledby="cov-h">
			<h2 id="cov-h" class="mb-2.5 text-sm font-medium">Searches named on the page</h2>
			{#if coverage.n}
				<ul class="space-y-2.5">
					{#each coverage.parts as [label, v]}
						<li><div class="mb-1 flex items-baseline text-sm"><span>In the {label === 'H1' ? 'H1' : label.toLowerCase()}</span><span class="tnum ml-auto font-medium">{v == null ? '–' : `${Math.round(v * 100)}%`}</span></div><div class="h-2 rounded-full bg-muted" aria-hidden="true"><div class="h-full rounded-full" style="width:{Math.max(2, (v ?? 0) * 100)}%; background:{Math.round((v ?? 0) * 100) >= 60 ? 'var(--good)' : Math.round((v ?? 0) * 100) >= 30 ? 'var(--warn)' : 'var(--bad)'}"></div></div></li>
					{/each}
				</ul>
				<p class="mt-2 text-[11px] text-muted-foreground">Of {coverage.n} searches these pages earn clicks for, some or all words appear.</p>
			{:else}<p class="text-sm text-muted-foreground">No stored searches for these pages yet.</p>{/if}
		</section>
	</div>
	<div class="mb-2 flex items-center gap-2 text-sm"><b>{sorted.length}</b> {band === 'all' ? 'pages, lowest score first' : `of ${data.rows.length} pages`}{#if band !== 'all'}<button class="btn btn-ghost btn-xs" onclick={() => (band = 'all')}>Show all</button>{/if}<span class="ml-auto hidden text-xs text-muted-foreground sm:inline">Click a page for its title, description, H1 and searches</span><CsvButton name="on-page-check" header={['Page', 'Score', 'Issues', 'Title', 'Description', 'H1', 'Checked', 'Error']} rows={() => sorted.map((r) => [r.url, r.score ?? '', (r.issues ?? []).map((i) => i.message).join(' | '), r.parsed?.title ?? '', r.parsed?.description ?? '', r.parsed?.h1.join(' | ') ?? '', new Date(r.checkedAt).toISOString().slice(0, 10), r.error ?? ''])} title="Download the pages listed as CSV" /></div>
{/if}

<div class="card divide-y overflow-hidden {data.rows.length ? '' : 'hidden'}">
{#each sorted as r (r.url)}
	{@const u = split(r.url)}
	<details class="group" id="op-{encodeURIComponent(r.url)}" open={wantedRow?.url === r.url} animate:flip={{ duration: ms(240) }} in:fade={{ duration: ms(160) }}>
		<summary class="flex cursor-pointer list-none items-center gap-3 px-3 py-2 hover:bg-accent/40 sm:px-4 [&::-webkit-details-marker]:hidden">
			<ScoreRing value={r.score ?? null} size={36} stroke={5} title="Score {r.score ?? 'unknown'}" />
			<span class="min-w-0 flex-1" title={r.url}><span class="pii block truncate text-sm font-medium">{u.path}</span><span class="pii block truncate text-[11px] text-muted-foreground">{u.host}{r.parsed?.title ? ` · ${r.parsed.title}` : ''}</span></span>
			{#if r.error}<span class="text-xs text-bad">{r.error}</span>
			{:else}
				<span class="flex shrink-0 items-center gap-1 text-[11px] font-medium tnum" aria-label="{sevCount(r, 'bad')} serious, {sevCount(r, 'warn')} warnings, {sevCount(r, 'info')} notes">
					{#if sevCount(r, 'bad')}<span class="inline-flex items-center gap-0.5 rounded-md bg-bad/10 px-1.5 py-0.5 text-bad"><CircleX class="size-3" aria-hidden="true" />{sevCount(r, 'bad')}</span>{/if}
					{#if sevCount(r, 'warn')}<span class="inline-flex items-center gap-0.5 rounded-md bg-warn/10 px-1.5 py-0.5 text-warn"><TriangleAlert class="size-3" aria-hidden="true" />{sevCount(r, 'warn')}</span>{/if}
					{#if sevCount(r, 'info')}<span class="inline-flex items-center gap-0.5 rounded-md bg-muted px-1.5 py-0.5 text-muted-foreground"><Info class="size-3" aria-hidden="true" />{sevCount(r, 'info')}</span>{/if}
					{#if !(r.issues ?? []).length}<span class="inline-flex items-center gap-0.5 text-good"><Check class="size-3" aria-hidden="true" />no issues</span>{/if}
				</span>
			{/if}
			<span class="hidden w-16 shrink-0 text-right text-[11px] text-muted-foreground sm:block">{ago(r.checkedAt)}</span>
		</summary>
		<div class="flex items-center gap-2 border-t px-3 py-1.5 text-xs sm:px-4" style="border-color:var(--border)">
			<span class="text-muted-foreground">Checked {ago(r.checkedAt)}</span>
			<form method="POST" action="?/urls" use:enhance={submit(`row:${r.url}`)} class="ml-auto"><input type="hidden" name="urls" value={r.url} /><button class="btn btn-xs" disabled={busy !== null} aria-label="Re-check {u.path}">{#if busy === `row:${r.url}`}<LoaderCircle class="size-3 animate-spin" />Checking…{:else}<RefreshCw class="size-3" />Re-check this page{/if}</button></form>
		</div>
		{#if r.parsed}
			<div class="border-t bg-muted/20 p-3 text-sm sm:px-4" style="border-color:var(--border)">
				<dl class="mb-3 grid grid-cols-[6rem_1fr] gap-x-3 gap-y-1 text-xs">
					<dt class="text-muted-foreground">Title</dt><dd class="pii">{r.parsed.title ?? '—'} <span class="text-muted-foreground">({r.parsed.title?.length ?? 0})</span></dd>
					<dt class="text-muted-foreground">Description</dt><dd class="pii">{r.parsed.description ?? '—'} <span class="text-muted-foreground">({r.parsed.description?.length ?? 0})</span></dd>
					<dt class="text-muted-foreground">H1</dt><dd class="pii">{r.parsed.h1.length ? r.parsed.h1.join(' | ') : '—'}</dd>
					{#if r.parsed.structured}<dt class="text-muted-foreground">Structured data</dt><dd>{r.parsed.structured.types.length ? r.parsed.structured.types.join(', ') : r.parsed.structured.blocks ? `${r.parsed.structured.blocks} block(s), no type read` : 'none found'}{r.parsed.structured.invalid ? ` · ${r.parsed.structured.invalid} not valid JSON` : ''}</dd>{/if}
					{#if r.parsed.images}<dt class="text-muted-foreground">Images</dt><dd>{r.parsed.images.total}{r.parsed.images.missingAlt ? ` · ${r.parsed.images.missingAlt} without alt` : ''}</dd>{/if}
					{#if r.parsed.viewport !== undefined}<dt class="text-muted-foreground">Social tags</dt><dd>{[r.parsed.ogTitle && 'og:title', r.parsed.ogDescription && 'og:description', r.parsed.ogImage && 'og:image'].filter(Boolean).join(', ') || 'none'}</dd>{/if}
					{#if r.finalUrl !== r.url}<dt class="text-muted-foreground">Redirected to</dt><dd class="pii">{r.finalUrl}</dd>{/if}
				</dl>
				{#if (r.issues ?? []).length}<ul class="mb-3 space-y-1 text-xs">{#each r.issues ?? [] as i}{@const I = sevIcon[i.severity]}<li class="flex items-start gap-1.5 {sevTone[i.severity]}"><I class="mt-px size-3.5 shrink-0" aria-label={i.severity} />{i.message}</li>{/each}</ul>{/if}
				{#if (r.queries ?? []).length}
					<div class="overflow-x-auto"><table class="w-full text-xs"><thead><tr><th class="th">Query this page earns clicks for</th><th class="th text-right">Clicks</th><th class="th">In title</th><th class="th">In description</th><th class="th">In H1</th></tr></thead><tbody>
						{#each r.queries ?? [] as q}<tr><td class="td" class:pii={isBranded(q.query, data.brandTerms)}>{q.query}</td><td class="td tnum text-right">{q.clicks}</td>{#each [q.title, q.description, q.h1] as x}<td class="td"><StatusPill tone={m[x][1]}>{m[x][0]}</StatusPill></td>{/each}</tr>{/each}
					</tbody></table></div>
				{:else}<p class="text-xs text-muted-foreground">No stored queries for this exact URL yet.</p>{/if}
			</div>
		{/if}
	</details>
{/each}
</div>
{#if !data.rows.length}
	<EmptyState icon={ScanSearch} tone="amber" title="Nothing checked yet." text="Start with “Check top 15 pages”, or paste the URLs you want checked." />
{/if}

{#if data.openseo}
	{@const o = data.openseo}
	<section id="openseo" class="card mt-6 scroll-mt-20 p-4 text-sm">
		<div class="mb-1 flex flex-wrap items-center gap-2">
			<h3 class="flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-violet" aria-hidden="true"><ClipboardCheck class="size-3.5" /></span>OpenSEO site audit</h3>
			{#if o.url}<a class="inline-flex items-center gap-1 text-xs underline" href={o.url} target="_blank" rel="noreferrer noopener"><ExternalLink class="size-3" aria-hidden="true" />Open in OpenSEO</a>{/if}
			<form method="POST" action="?/oseoAudit" use:enhance={submit('oseo')} class="ml-auto"><button class="btn btn-sm" disabled={busy === 'oseo'}><RefreshCw class="size-3.5 {busy === 'oseo' ? 'animate-spin' : ''}" />{busy === 'oseo' ? 'Reading…' : 'Read again'}</button></form>
		</div>
		<p class="mb-2 text-xs text-muted-foreground">The latest audit of <span class="pii">{o.project ?? 'the linked project'}</span>, read once a day (free: it runs no audit), with the issues on pages that earn clicks listed first. Run a new audit in OpenSEO.</p>
		{#if !o.snap}<p class="text-xs text-muted-foreground">Not read yet.</p>
		{:else if o.snap.error}<p class="text-xs text-bad">{o.snap.error}</p>
		{:else if !o.snap.total}<p class="text-xs text-muted-foreground">No audit with issues yet (read {ago(o.snap.fetchedAt)}).</p>
		{:else}
			<p class="mb-2 text-xs text-muted-foreground">{o.snap.total} issues · read {ago(o.snap.fetchedAt)} · {o.snap.summary.map((s) => `${s.title} (${s.severity}): ${s.count}`).join(' · ')}</p>
			{#each o.findings as f (f.issueType)}
				<div class="border-t py-2 text-xs" style="border-color:var(--border)">
					<div><StatusPill tone={f.severity === 'critical' ? 'bad' : 'warn'}>{f.severity}</StatusPill> <b>{f.title}</b> · {f.pages.length} page{f.pages.length === 1 ? '' : 's'} with clicks</div>
					{#if f.howToFix}<div class="text-muted-foreground">{f.howToFix}</div>{/if}
					<ul class="pii mt-1">{#each f.pages.slice(0, 5) as p (p.url)}<li class="break-all">{p.url} <span class="text-muted-foreground">({p.clicks} clicks)</span></li>{/each}</ul>
				</div>
			{:else}<EmptyState compact icon={Check} tone="green" title="None of the critical or warning issues are on pages that earn clicks." />{/each}
		{/if}
	</section>
{/if}
