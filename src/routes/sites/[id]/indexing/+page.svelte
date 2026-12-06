<script lang="ts">
	import When from '$lib/components/When.svelte';
	import BarList from '$lib/components/viz/BarList.svelte';
	import Explainer from '$lib/components/Explainer.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import DayBars from '$lib/components/viz/DayBars.svelte';
	import { CalendarClock, FileCheck, FileSearch, RefreshCw } from '@lucide/svelte';
	import SectionTabs from '$lib/components/SectionTabs.svelte';
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import DataTable from '$lib/components/DataTable.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import LineChart from '$lib/components/LineChart.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	import { ago, fmtInt } from '$lib/format';
	let { data, form } = $props();
	let cls = $state('all');
	const labels: Record<string, string> = { dead: 'Dead', 'not-indexed': 'Not indexed', fading: 'Fading', underperforming: 'Underperforming', weak: 'Weak' };
	const help: Record<string, string> = {
		dead: 'Had 50+ impressions before and none now, or Google got a 404 fetching it. A dead page that is also not indexed is counted here only',
		'not-indexed': 'Inspected and not on Google',
		fading: 'Lost at least half its clicks (from 20+)',
		underperforming: 'In the top 20 with 200+ impressions but CTR under half of what that position normally earns here',
		weak: '100+ impressions, no clicks, average position beyond 20'
	};
	const CLS_COLOR: Record<string, string> = { dead: 'var(--bad)', 'not-indexed': 'var(--muted-foreground)', fading: 'var(--warn)', underperforming: 'var(--violet)', weak: 'var(--chart-3)' };
	const tone = { bad: 'text-bad', warn: 'text-warn', good: 'text-good' } as const;
	const eventText: Record<string, string> = { deindexed: 'No longer indexed', indexed: 'Now indexed', canonical_changed: 'Canonical changed', blocked: 'Blocked by robots.txt', unblocked: 'Unblocked', fetch_error: 'Page fetch problem' };
	const idx: Record<string, string> = { indexed: 'yes', not_indexed: 'no', unknown: 'unknown', 'not checked': 'not checked' };
	const rows = $derived(data.classes.rows.filter((r) => cls === 'all' || r.cls === cls).map((r) => ({ ...r, label: labels[r.cls], index: idx[r.index] ?? r.index })));
	let view = $state('');
	const evCount = (sev: string) => data.events.filter((e) => e.severity === sev).length;
	/** The opening sentence: the current state of the inspected sample, then how many recorded changes were losses. */
	const verdict = $derived.by(() => {
		const c = data.summary.counts;
		if (!data.summary.checked) return null;
		const lost = evCount('bad');
		const detail = lost ? `${lost} of the last ${data.events.length} recorded changes were losses: see What changed.` : '';
		if (!c.not_indexed && !c.unknown) return { tone: 'good' as const, text: `All ${data.summary.checked} pages checked in the last 30 days are indexed.`, detail };
		if (!c.not_indexed) return { tone: 'info' as const, text: `No inspected page is known to be missing; Google gave no answer for ${c.unknown}.`, detail };
		const why = data.summary.reasons[0]?.reason;
		return { tone: 'warn' as const, text: `${c.not_indexed} of ${data.summary.checked} pages checked in the last 30 days are not on Google${why ? `; most often “${why}”` : ''}.`, detail };
	});
	const problemCount = $derived(Object.entries(data.classes.counts).filter(([k]) => k !== 'healthy').reduce((a, [, n]) => a + n, 0));
</script>

<PageHeader tab="/indexing" title="Indexing" lead="Re-checks your biggest pages with Google and records what changed: de-indexed, newly indexed, blocked.">
	{#snippet meta()}<StatusPill tone={data.monitoring ? 'good' : 'muted'} pulse={data.monitoring}>{data.monitoring ? 'Monitoring daily' : 'Monitor off'}</StatusPill><span class="text-xs text-muted-foreground">{data.summary.lastCheck ? 'last check ' + ago(data.summary.lastCheck) : 'never run'}</span>{/snippet}
	{#snippet actions()}
		<form method="POST" action="?/check" use:enhance={busy}><button class="btn btn-sm"><RefreshCw class="size-3.5" />Check now</button></form>
		<form method="POST" action="?/toggle" use:enhance><input type="hidden" name="on" value={data.monitoring ? '0' : '1'} /><button class="btn btn-sm {data.monitoring ? '' : 'btn-primary'}"><CalendarClock class="size-3.5" />{data.monitoring ? 'Switch off' : 'Monitor daily'}</button></form>
	{/snippet}
	<p>Re-inspects this site's biggest pages (plus pages that lost their visibility) with Google's URL Inspection and records what changed: de-indexed, newly indexed, canonical swapped, blocked by robots.txt, page fetch errors.
		Each run checks up to {data.perRun} URLs, the least recently checked first, so coverage rotates through the site. URL Inspection allows 2,000 checks a day per property, by Google's documentation (set <code>INDEX_MONITOR_URLS</code> to change the number per run), which is why daily monitoring is opt-in per site.</p>
	<p>Order of checking: your watch list, then pages that appeared for the first time this period (indexing still open), then pages that lost visibility, then the biggest pages. The inspected set is a rotating sample, not the whole site.</p>
</PageHeader>
{#if verdict}<Verdict tone={verdict.tone} text={verdict.text} detail={verdict.detail} />{/if}

{#if data.message}<p class="mb-3 rounded-md border border-[color:var(--warn)] p-2 text-xs text-warn">{data.message}{#if data.nextAt && data.nextAt > Date.now()} Next attempt <When ms={data.nextAt} what="time" />.{/if}</p>{/if}
{#if form?.ok}<p class="mb-3 text-sm text-good">{form.ok}</p>{/if}{#if form?.error}<p class="mb-3 text-sm text-bad">{form.error}</p>{/if}

{#if data.summary.checked}
	{@const c = data.summary.counts}
	<!-- not indexed is grey, not red, as in Search Console: some exclusions are deliberate (noindex, a chosen canonical) -->
	<div class="stagger snap-row mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
		<section class="card flex items-center gap-4 p-4" aria-labelledby="ix-h">
			<ScoreRing value={data.summary.indexedShare != null ? data.summary.indexedShare * 100 : null} size={76} color="var(--st-good)" label={data.summary.indexedShare != null ? `${(data.summary.indexedShare * 100).toFixed(0)}%` : '–'} sub="indexed" title="{c.indexed} of {data.summary.checked} inspected pages indexed" />
			<div class="min-w-0 flex-1">
				<h3 id="ix-h" class="flex items-center gap-1.5 text-sm font-medium"><FileCheck class="size-3.5 text-good" aria-hidden="true" />Inspected pages <span class="tnum font-normal text-muted-foreground">· {data.summary.checked}</span></h3>
				<div class="mt-2"><SegBar tall={false} title="Inspected pages" parts={[{ label: 'Indexed', value: c.indexed, color: 'var(--st-good)' }, { label: 'Not indexed', value: c.not_indexed, color: 'var(--muted-foreground)' }, { label: 'Unknown', value: c.unknown, color: 'var(--border)' }]} /></div>
			</div>
		</section>
		<section class="card min-w-0 p-4 sm:col-span-2" aria-labelledby="ix-days-h">
			<h3 id="ix-days-h" class="mb-2 text-sm font-medium">Each check, by result</h3>
			{#if data.history.length > 1}
				<DayBars days={data.history.map((h) => h.day)} height={64} unit=" pages" series={[{ label: 'Indexed', color: 'var(--st-good)', values: data.history.map((h) => h.indexed) }, { label: 'Not indexed', color: 'var(--muted-foreground)', values: data.history.map((h) => h.notIndexed) }]} />
			{:else}<p class="flex items-center gap-2 py-4 text-xs text-muted-foreground"><CalendarClock class="size-4 shrink-0" aria-hidden="true" />One check so far. Bars appear from the second check on; daily monitoring adds one a day.</p>{/if}
		</section>
		<section class="card p-4" aria-labelledby="ix-ev-h">
			<h3 id="ix-ev-h" class="text-sm font-medium">What changed <span class="tnum font-normal text-muted-foreground">· {data.events.length}</span></h3>
			{#if data.events.length}
				<div class="mt-2"><SegBar tall={false} title="Recorded changes" format={(v) => String(v)} parts={[{ label: 'Lost', value: evCount('bad'), color: 'var(--bad)' }, { label: 'Check', value: evCount('warn'), color: 'var(--warn)' }, { label: 'Gained', value: evCount('good'), color: 'var(--good)' }]} /></div>
				<div class="mt-2 text-xs text-muted-foreground">latest {ago(data.events[0].at)}</div>
			{:else}<p class="mt-2 text-xs text-muted-foreground">None yet: the first check only records a starting point.</p>{/if}
		</section>
	</div>
{:else}
	<div class="card mb-4"><EmptyState compact icon={FileSearch} tone="green" title="No pages inspected yet." text="Run a check to ask Google about this site's biggest pages, or switch on daily monitoring.">
		<form method="POST" action="?/check" use:enhance={busy}><button class="btn btn-primary btn-sm"><RefreshCw class="size-3.5" />Check now</button></form>
	</EmptyState></div>
{/if}

<SectionTabs bind:value={view} label="Indexing details" tabs={[
	{ id: 'monitor', label: 'Monitor results', count: data.events.length || null },
	{ id: 'sitemaps', label: 'Sitemap coverage', count: data.coverage.synced ? data.coverage.neverShown.count || null : null },
	{ id: 'weak', label: 'Weak and dead URLs', count: problemCount || null }
]} />
{#if view === 'monitor'}
<div class="mb-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
	<section class="card min-w-0 lg:col-span-2 lg:row-span-2" aria-labelledby="ev-h">
		<h2 id="ev-h" class="px-4 pt-3.5 pb-2 font-medium">What changed</h2>
		{#if data.events.length}
			<ShowMore items={data.events} limit={10} noun="changes">
			{#snippet children(rows)}
			<ul class="divide-y border-t text-xs">
				{#each rows as e}
					<li class="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2">
						<span class="order-1 w-36 shrink-0 font-medium whitespace-nowrap {tone[e.severity]}"><span class="mr-1.5 inline-block size-1.5 rounded-full align-middle" style="background:currentColor" aria-hidden="true"></span>{eventText[e.kind] ?? e.kind}</span>
						<a class="pii order-3 min-w-0 flex-1 basis-full truncate text-link hover:underline sm:order-2 sm:basis-0" href={e.url} target="_blank" rel="noreferrer noopener" title={e.url}>{e.url.replace(/^https?:\/\/(www\.)?/, '')}</a>
						{#if e.detail}<span class="pii order-4 max-w-full truncate text-muted-foreground sm:order-3 sm:max-w-[16rem]" title={e.detail}>{e.detail}</span>{/if}
						<span class="tnum order-2 ml-auto shrink-0 whitespace-nowrap text-muted-foreground sm:order-4">{ago(e.at)}</span>
					</li>
				{/each}
			</ul>
			{/snippet}
			</ShowMore>
		{:else}
			<p class="px-4 pb-4 text-sm text-muted-foreground">No changes recorded yet. The first check only records a starting point; changes show up from the second check on.</p>
		{/if}
	</section>
	<section class="card min-w-0 p-4" aria-labelledby="why-h">
		<h2 id="why-h" class="mb-1 font-medium">Why pages are not indexed</h2>
		{#if data.summary.reasons.length}
			<div class="mt-2"><BarList items={data.summary.reasons.map((r) => ({ label: r.reason, value: r.count }))} color="var(--muted-foreground)" unit="pages" limit={5} /></div>
			<details class="mt-2 text-[11px] text-muted-foreground"><summary class="cursor-pointer select-none">What these mean</summary>
				<p class="mt-1">Google's own wording. “Crawled, currently not indexed” usually means quality or duplication; “Discovered, currently not indexed” usually means crawl budget or weak internal links; a “duplicate / canonical” reason means another URL was chosen instead.</p>
			</details>
		{:else}<p class="text-sm text-muted-foreground">No non-indexed URLs among those inspected.</p>{/if}
		{#if data.summary.notIndexed.length}
			<details class="mt-3 text-xs" id="not-indexed"><summary class="cursor-pointer select-none font-medium">Which pages <span class="tnum font-normal text-muted-foreground">· {fmtInt(data.summary.counts.not_indexed)}</span></summary>
				<ShowMore items={data.summary.notIndexed} limit={10} noun="pages">
					{#snippet children(rows)}
						<ul class="mt-2 space-y-1.5">{#each rows as r (r.url)}<li class="min-w-0"><a class="pii block truncate text-link hover:underline" href={r.url} target="_blank" rel="noreferrer noopener" title={r.url}>{r.url.replace(/^https?:\/\/(www\.)?/, '')}</a><span class="text-muted-foreground">{r.coverage ?? 'No reason given'} · checked {ago(r.at)}</span></li>{/each}</ul>
					{/snippet}
				</ShowMore>
			</details>
		{/if}
		{#if data.history.length > 1}
			<div class="mt-3"><LineChart xs={data.history.map((h) => h.day)} height={90} zero={false} format={(v) => v.toFixed(0) + '%'} series={[{ label: 'Indexed share of inspected URLs', color: 'var(--c-clicks)', values: data.history.map((h) => (h.indexed + h.notIndexed ? (h.indexed / (h.indexed + h.notIndexed)) * 100 : null)) }]} /></div>
		{/if}
	</section>
	<section class="card min-w-0 p-4" aria-labelledby="watch-h">
		<h2 id="watch-h" class="mb-1 font-medium">Watch list <span class="tnum text-sm font-normal text-muted-foreground">· {data.watch.length}</span></h2>
		<p class="mb-2 text-xs text-muted-foreground">Money pages, key templates, a page you just changed: they are always checked first, even if they get few clicks.</p>
		<form method="POST" action="?/watchAdd" use:enhance class="mb-2 flex gap-2"><textarea class="input h-9 min-w-0 flex-1 !py-1.5" name="urls" aria-label="Full URLs" placeholder="Full URLs, one per line"></textarea><button class="btn">Add</button></form>
		<ShowMore items={data.watch} limit={6} noun="URLs">
			{#snippet children(rows)}
				<ul class="space-y-1 text-xs">{#each rows as u (u)}<li class="flex items-center gap-2"><span class="pii min-w-0 flex-1 truncate">{u.replace(/^https?:\/\/(www\.)?/, '')}</span><form method="POST" action="?/watchRemove" use:enhance><input type="hidden" name="url" value={u} /><button class="tap text-muted-foreground hover:text-[color:var(--bad)]" aria-label="Remove">✕</button></form></li>{:else}<li class="text-muted-foreground">Nothing pinned yet.</li>{/each}</ul>
			{/snippet}
		</ShowMore>
	</section>
</div>
{:else if view === 'sitemaps'}
{@const cv = data.coverage}
<section class="mb-5">
	<div class="mb-2 flex flex-wrap items-center gap-3">
		<h2 class="font-medium">Sitemap coverage</h2>
		<span class="text-xs text-muted-foreground">{cv.fetchedAt ? 'sitemaps read ' + ago(cv.fetchedAt) : 'not read yet'}</span>
		<form method="POST" action="?/sitemapRefresh" use:enhance={busy} class="ml-auto"><button class="btn btn-sm"><RefreshCw class="size-3.5" />Read sitemaps now</button></form>
	</div>
	<Explainer lead="Sitemap URLs that never got an impression are where indexing problems hide.">
	<p>Compares the URLs in your submitted sitemaps with the pages Search Console has shown in the last {cv.window.days} days. A sitemap URL that never got a single impression is where indexing problems hide: Google may not have indexed it, or indexed it and found it useless. The first group is checked first by the indexing monitor.</p>
</Explainer>
	{#if cv.error}<p class="mb-2 text-xs text-warn">{cv.error}</p>{/if}
	{#if cv.synced && !cv.window.complete}<p class="mb-2 text-xs text-warn">Search Console history for this window is still downloading, so “never shown” may overstate.</p>{/if}
	<div class="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
	{#if !cv.synced}
		<div class="card p-4 text-sm text-muted-foreground sm:col-span-1 lg:col-span-3">No sitemap has been read yet. Submit one in Search Console (see the Sitemaps tab) and click “Read sitemaps now”.</div>
	{:else}
		<section class="card flex items-center gap-4 p-4 sm:col-span-2" aria-labelledby="cov-h">
				<ScoreRing value={cv.shown} max={Math.max(1, cv.totalUrls)} size={76} color="var(--st-good)" label="{cv.totalUrls ? Math.round((cv.shown / cv.totalUrls) * 100) : 0}%" sub="shown" title="{cv.shown} of {cv.totalUrls} sitemap URLs shown in Search" />
				<div class="min-w-0 flex-1">
					<h3 id="cov-h" class="text-sm font-medium">URLs in sitemaps <span class="tnum font-normal text-muted-foreground">· {cv.totalUrls.toLocaleString('en-US')}</span>{#if cv.truncated}<span class="ml-1 text-[11px] font-normal text-warn" title="One read takes at most 10 listed sitemaps, 25 sitemap files and 200,000 URLs; the rest was not read">cut off at the limit</span>{/if}</h3>
					<div class="mt-2"><SegBar tall={false} title="Sitemap URLs" parts={[{ label: 'Shown in Search', value: cv.shown, color: 'var(--st-good)' }, { label: 'Never shown', value: cv.neverShown.count, color: 'var(--bad)' }, { label: 'Too new to judge', value: cv.neverShown.tooNew ?? 0, color: 'var(--border)' }]} /></div>
				</div>
			</section>
			<div class="card px-4 py-3"><div class="text-xs text-muted-foreground">Earn clicks, not in sitemap</div><div class="tnum text-2xl font-semibold {cv.notInSitemap.count ? 'text-warn' : ''}"><CountUp value={cv.notInSitemap.count} format={fmtInt} /></div><div class="text-[11px] text-muted-foreground">{cv.notInSitemap.clicks.toLocaleString('en-US')} clicks</div></div>
	{/if}
			<section class="card space-y-2.5 p-4 text-sm" aria-label="Automatic submission">
				<form method="POST" action="?/sitemapAuto" use:enhance class="flex flex-wrap items-center gap-2">
					<input type="hidden" name="on" value={data.sitemapAuto ? '0' : '1'} />
					<span class="chip {data.sitemapAuto ? 'chip-on' : ''}">Auto resubmit: {data.sitemapAuto ? 'on' : 'off'}</span>
					<button class="btn btn-xs {data.sitemapAuto ? '' : 'btn-primary'}">{data.sitemapAuto ? 'Switch off' : 'Resubmit when pages change'}</button>
					<details class="w-full text-xs text-muted-foreground"><summary class="cursor-pointer select-none">What this does</summary><p class="mt-1">After a sitemap read finds new or changed pages, submit the sitemaps to Search Console again (once a day at most). Google decides when it reads them, so this is a nudge, not a guarantee.</p></details>
				</form>
				{#if data.bingLinked}
					<form method="POST" action="?/bingAuto" use:enhance class="flex flex-wrap items-center gap-2 border-t pt-2.5">
						<input type="hidden" name="on" value={data.bingAuto ? '0' : '1'} />
						<span class="chip {data.bingAuto ? 'chip-on' : ''}">Send to Bing: {data.bingAuto ? 'on' : 'off'}</span>
						<button class="btn btn-xs {data.bingAuto ? '' : 'btn-primary'}">{data.bingAuto ? 'Switch off' : 'Send new pages to Bing'}</button>
						<details class="w-full text-xs text-muted-foreground"><summary class="cursor-pointer select-none">What this does</summary><p class="mt-1">Sends the new and changed pages to Bing's URL submission, within its daily allowance. No key file needed; skipped while IndexNow auto-submit is on.</p></details>
					</form>
				{/if}
			</section>
	</div>
	{#if cv.synced}
		<div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
			<div class="min-w-0"><h3 class="mb-1 text-sm font-medium">Never shown (newest first)</h3><DataTable rows={cv.neverShown.sample} cols={[{ key: 'url', label: 'URL', type: 'link' }, { key: 'lastmod', label: 'Sitemap date', type: 'text' }, { key: 'index', label: 'Indexed?', type: 'text' }]} sortKey="lastmod" filterable={false} pageSize={8} empty="Every sitemap URL has been shown at least once." /></div>
			<div class="min-w-0"><h3 class="mb-1 text-sm font-medium">Earning clicks but missing from every sitemap</h3><DataTable rows={cv.notInSitemap.sample} cols={[{ key: 'url', label: 'URL', type: 'link' }, { key: 'clicks', label: 'Clicks', type: 'int' }, { key: 'impressions', label: 'Impressions', type: 'int' }]} sortKey="clicks" filterable={false} pageSize={8} empty="Every page that earns clicks is in a sitemap." /></div>
		</div>
		<p class="mt-2 text-[11px] text-muted-foreground">URLs are compared without scheme, www, query string or trailing slash. A page missing from the sitemap may be a parameter or canonical variant rather than a real omission.</p>
	{/if}
</section>
{:else}
<section>
	<h2 class="mb-1 font-medium">Weak and dead URLs</h2>
	<Explainer lead="Every page Search Console has shown, classed against the previous {data.days} days.">
	<p>Every page Search Console has shown, classed by how it is doing against the previous {data.days} days (cut-offs are my own, chosen to be conservative). A page that never got an impression is invisible to Search Console; compare with your sitemap to find those.</p>
</Explainer>
	{#if !data.classes.comparable}<p class="mb-2 text-xs text-warn">“Dead” and “fading” are not judged yet: {data.classes.reason}</p>{/if}
	<div class="card mb-3 p-4">
		<SegBar title="Pages by class" format={(v) => `${v} page${v === 1 ? '' : 's'}`} parts={[...Object.keys(labels).map((k) => ({ label: labels[k], value: data.classes.counts[k as keyof typeof data.classes.counts], color: CLS_COLOR[k], hint: help[k] })), { label: 'Healthy', value: data.classes.counts.healthy, color: 'var(--st-good)' }]} legend={false} />
		<div class="seg mt-3" role="group" aria-label="Which problems">
			<button class="seg-item {cls === 'all' ? 'seg-on' : ''}" aria-pressed={cls === 'all'} onclick={() => (cls = 'all')}>All problems {problemCount}</button>
			{#each Object.keys(labels) as k}
				{@const n = data.classes.counts[k as keyof typeof data.classes.counts]}
				<button class="seg-item gap-1.5 {cls === k ? 'seg-on' : ''}" aria-pressed={cls === k} onclick={() => (cls = k)} title={help[k]}><span class="size-2 rounded-full" style="background:{CLS_COLOR[k]}" aria-hidden="true"></span>{labels[k]} {n}{#if data.classes.lost[k]} <span class="text-bad">(−{data.classes.lost[k].toLocaleString('en-US')} clicks)</span>{/if}</button>
			{/each}
			<span class="chip gap-1.5 text-muted-foreground"><span class="size-2 rounded-full" style="background:var(--st-good)" aria-hidden="true"></span>Healthy {data.classes.counts.healthy}</span>
		</div>
	</div>
	{#if cls !== 'all'}<p class="mb-2 text-xs text-muted-foreground">{help[cls]}.</p>{/if}
	<DataTable {rows} cols={[{ key: 'page', label: 'Page', type: 'link' }, { key: 'label', label: 'Class', type: 'text' }, { key: 'clicks', label: 'Clicks', type: 'int' }, { key: 'prevClicks', label: 'Before', type: 'int' }, { key: 'impressions', label: 'Impressions', type: 'int' }, { key: 'position', label: 'Position', type: 'pos' }, { key: 'index', label: 'Indexed?', type: 'text' }]} sortKey="prevClicks" pageSize={15} empty="No problem pages in this period." />
</section>
{/if}
