<script lang="ts">
	import InfoTip from '$lib/components/InfoTip.svelte';
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import { page } from '$app/state';
	import { Newspaper, Target, Unlink, FileX, ChartLine, CircleCheck, ShieldCheck, Gauge, Copy, Search } from '@lucide/svelte';
	import { toast } from 'svelte-sonner';
	import { fmtCompact, fmtInt, fmtPct, shortUrl } from '$lib/format';
	let { data, form } = $props();
	/** The site's host, for a Google search limited to it (finding the page a broken address meant). */
	const host = $derived(data.site.url.startsWith('sc-domain:') ? data.site.url.slice(10) : (() => { try { return new URL(data.site.url).hostname; } catch { return ''; } })());
	const meantSearch = (path: string) => `https://www.google.com/search?q=${encodeURIComponent(`site:${host} ${path.replace(/[/_.-]+/g, ' ').replace(/\b(html?|php|aspx?)\b/g, '').trim()}`)}`;
	async function copyNotFound() {
		const lines = data.notFound.rows.map((r) => r.path).join('\n');
		try { await navigator.clipboard.writeText(lines); toast.success(`Copied ${data.notFound.rows.length} addresses`); } catch { toast.error('Copy failed: your browser blocked the clipboard.'); }
	}
	const pub = $derived(data.publishing);
	const n = $derived(data.niche);
	const l = $derived(data.links);
	type Tone = 'good' | 'warn' | 'bad' | 'muted';
	const vtone: Record<string, Tone> = { working: 'good', stalled: 'bad', slow: 'warn', too_new: 'muted', small: 'muted' };
	const groups = $derived([{ title: 'Broken', list: l.broken, detour: false }, { title: 'Through a redirect', list: l.redirected, detour: true }]);
	const stone: Record<string, Tone> = { winning: 'good', 'ranks-no-clicks': 'warn', 'reach-only': 'bad', minor: 'muted' };
	const maxTopicClicks = $derived(Math.max(1, ...n.topics.map((t) => t.clicks)));
	const maxNotFoundViews = $derived(Math.max(1, ...data.notFound.rows.map((r) => r.views)));
	const maxSectionClicks = $derived(Math.max(1, ...pub.sections.map((s) => s.clicks)));
	const cohorts = $derived(pub.cohorts.filter((c) => c.urls));
	const maxCohort = $derived(Math.max(1, ...cohorts.map((c) => c.urls)));
	/** Colours for the verdict and topic-status bars (the same meaning as the pills). */
	const VCOL: Record<string, string> = { working: 'var(--good)', slow: 'var(--warn)', stalled: 'var(--bad)', too_new: 'var(--ord-3)', small: 'var(--muted-foreground)' };
	const SCOL: Record<string, string> = { winning: 'var(--good)', 'ranks-no-clicks': 'var(--warn)', 'reach-only': 'var(--bad)', minor: 'var(--muted-foreground)' };
	const verdictParts = $derived(Object.keys(VCOL).map((k) => ({ label: data.labels.verdict[k as keyof typeof data.labels.verdict], value: pub.sections.filter((s) => s.verdict === k).length, color: VCOL[k] })).filter((p) => p.value));
	const statusParts = $derived(Object.keys(SCOL).map((k) => ({ label: data.labels.status[k as keyof typeof data.labels.status], value: n.topics.filter((t) => t.status === k).length, color: SCOL[k] })).filter((p) => p.value));
	const bad = $derived(l.broken.length + l.redirected.length);
	const invented = $derived(data.notFound.rows.filter((r) => r.likelyInvented).length);
	const nf = $derived(data.notFound.rows.length);
	/** The verdict adds up the three checks' own flags: stalled or slow sections, broken or detoured links, 404s visitors reach. */
	const stalled = $derived(pub.sections.filter((s) => s.verdict === 'stalled').length);
	const slow = $derived(pub.sections.filter((s) => s.verdict === 'slow').length);
	const plural = (k: number, one: string, many = one + 's') => `${fmtInt(k)} ${k === 1 ? one : many}`;
	const problems = $derived(
		[stalled && plural(stalled, 'stalled section'), l.broken.length && plural(l.broken.length, 'broken link'), nf && plural(nf, '404 visitors reach', '404s visitors reach'), slow && plural(slow, 'slow section'), l.redirected.length && plural(l.redirected.length, 'link through a redirect', 'links through a redirect')].filter(Boolean) as string[]
	);
	const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
	const checked = $derived(pub.totals.urls > 0 || l.checked > 0 || data.notFound.ga4);
</script>

<PageHeader tab="/health" title="Content health" lead="Is what you publish being shown, what is your site actually good at, and are your own links sound?">
	<p>Three checks from data the app already holds, before you publish more or build links. <b>Publishing</b> compares your sitemap with what Search Console showed in 90 days, by section and by age. <b>Niche</b> groups your searches into topics and separates the ones that earn clicks from the ones where you are only shown far down. <b>Links</b> lists broken internal links and links that go through a redirect.</p>
	<p>"Shown" means at least one impression; Search Console's query data leaves out anonymised and very rare searches, so a "never shown" page is one to inspect, not proof it is not indexed. Topics are searches that share a word, not meanings. Thresholds are this app's own rules of thumb.</p>
</PageHeader>

{#if checked}
	<Verdict tone={stalled || l.broken.length || nf ? 'bad' : problems.length ? 'warn' : 'good'} text={problems.length ? `To fix: ${list(problems)}.` : 'Nothing stalled, broken or not found in what was checked.'} detail={pub.historyComplete ? '' : 'Search Console history is still downloading, so section verdicts may change.'} />
{/if}

<!-- At a glance: one card per check, each a link to its section below. -->
<div class="stagger snap-row relative mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
	<a href="#publishing" class="card flex items-center gap-4 p-4 transition-colors hover:bg-accent/30" aria-label="Publishing: {fmtPct(pub.totals.shownShare, 0)} of sitemap pages shown">
		<ScoreRing value={pub.totals.urls ? pub.totals.shownShare * 100 : null} size={72} label={pub.totals.urls ? fmtPct(pub.totals.shownShare, 0) : '–'} sub="shown" title="{pub.totals.shown} of {pub.totals.urls} sitemap pages shown in 90 days" />
		<div class="min-w-0 text-sm">
			<div class="font-medium">Publishing</div>
			<div class="tnum mt-0.5 text-xs text-muted-foreground"><b class="text-foreground">{fmtInt(pub.totals.shown)}</b> of {fmtInt(pub.totals.urls)} pages shown · 90d</div>
			<div class="tnum mt-1 text-xs text-muted-foreground">{fmtCompact(pub.totals.clicks)} clicks · {pub.velocity.last30} touched in 30d</div>
			{#if !pub.historyComplete}<div class="mt-1 text-[11px] text-warn">history still downloading</div>{/if}
		</div>
	</a>
	<a href="#publishing" class="card p-4 transition-colors hover:bg-accent/30">
		<div class="mb-2 flex items-baseline gap-2"><span class="text-sm font-medium">Sections</span><span class="text-xs text-muted-foreground">{pub.sections.length} by verdict</span></div>
		{#if verdictParts.length}<SegBar tall={false} title="Sections by verdict" format={(v) => `${v} section${v === 1 ? '' : 's'}`} parts={verdictParts} />{:else}<p class="text-xs text-muted-foreground">No sitemap sections yet.</p>{/if}
	</a>
	<a href="#niche" class="card p-4 transition-colors hover:bg-accent/30">
		<div class="mb-2 flex items-baseline gap-2"><span class="text-sm font-medium">Niche</span><span class="text-xs text-muted-foreground">{n.topics.length} topic{n.topics.length === 1 ? '' : 's'} by status</span></div>
		{#if statusParts.length}<SegBar tall={false} title="Topics by status" format={(v) => `${v} topic${v === 1 ? '' : 's'}`} parts={statusParts} />{:else}<p class="text-xs text-muted-foreground">No topics yet.</p>{/if}
	</a>
	<div class="grid grid-cols-2 gap-3">
		<a href="#links" class="card flex flex-col p-4 transition-colors hover:bg-accent/30">
			<span class="flex items-center gap-1.5 text-sm font-medium"><Unlink class="size-3.5 text-muted-foreground" aria-hidden="true" />Links</span>
			<span class="tnum mt-1 text-2xl font-semibold tracking-tight {bad ? 'text-bad' : ''}"><CountUp value={bad} format={fmtInt} /></span>
			<span class="text-[11px] text-muted-foreground">broken or detoured · {l.checked} checked{#if l.uncheckedTotal}, {l.uncheckedTotal} not{/if}</span>
		</a>
		<a href="#notfound" class="card flex flex-col p-4 transition-colors hover:bg-accent/30">
			<span class="flex items-center gap-1.5 text-sm font-medium"><FileX class="size-3.5 text-muted-foreground" aria-hidden="true" />404s</span>
			<span class="tnum mt-1 text-2xl font-semibold tracking-tight {nf ? 'text-bad' : ''}">{#if data.notFound.ga4}<CountUp value={nf} format={fmtInt} />{:else}–{/if}</span>
			<span class="text-[11px] text-muted-foreground">{#if !data.notFound.ga4}needs GA4{:else if invented}{invented} made up by AI{:else}reached by visitors · 28d{/if}</span>
		</a>
	</div>
</div>

<section class="card mb-4 scroll-mt-20 p-4" id="publishing">
	<h3 class="flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-green" aria-hidden="true"><Newspaper class="size-3.5" /></span>Publishing: is it being shown?</h3>
	{#if !pub.historyComplete}<p class="mt-1 text-sm text-warn">The last 90 days of Search Console history are still being downloaded, so "shown" counts below are too low and no verdict should be trusted yet.</p>{/if}
	<p class="pii mt-1 text-sm text-muted-foreground">{pub.headline}</p>
	{#if pub.buildStamp}<p class="mt-1 text-xs text-warn">{fmtPct(pub.buildStamp.share, 0)} of the dated sitemap URLs share the date {pub.buildStamp.date}: that is a build stamp, so page age below is unknown for them and "too new" is never granted to them.</p>{/if}
	{#if pub.sections.length}
		<div class="mt-3 grid grid-cols-1 gap-x-6 gap-y-4 lg:grid-cols-3">
			<div class="min-w-0 lg:col-span-2">
				<ShowMore items={pub.sections.slice(0, 20)} limit={6} noun="sections">
					{#snippet children(rows)}
						<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr><th class="th !h-8">Section</th><th class="th !h-8 text-right">Pages</th><th class="th !h-8">Shown</th><th class="th !h-8 text-right">Clicks</th><th class="th !h-8 text-right" title="Clicks per page">/ page</th><th class="th !h-8 text-right" title="Indexed of checked, from the stored URL Inspection sample">Indexed</th><th class="th !h-8 text-right">noindex</th><th class="th !h-8">Verdict</th></tr></thead><tbody>
							{#each rows as s (s.folder)}
								<tr>
									<td class="td pii !py-1.5 font-medium">{s.folder}</td>
									<td class="td tnum !py-1.5 text-right">{fmtInt(s.urls)}</td>
									<td class="td !py-1.5"><div class="flex items-center gap-2" title="{fmtInt(s.shown)} of {fmtInt(s.urls)} shown"><span class="h-1.5 w-14 shrink-0 rounded-full bg-muted" aria-hidden="true"><span class="block h-full rounded-full" style="width:{Math.max(3, s.shownShare * 100)}%; background:{s.shownShare >= 0.5 ? 'var(--good)' : s.shownShare >= 0.2 ? 'var(--warn)' : 'var(--bad)'}"></span></span><span class="tnum text-xs">{fmtInt(s.shown)} <span class="text-muted-foreground">({fmtPct(s.shownShare, 0)})</span></span></div></td>
									<td class="td tnum cellbar !py-1.5 text-right" style="--w:{s.clicks / maxSectionClicks}">{fmtInt(s.clicks)}</td>
									<td class="td tnum !py-1.5 text-right text-xs text-muted-foreground">{s.clicksPerUrl.toFixed(2)}</td>
									<td class="td tnum !py-1.5 text-right">{s.inspected ? `${s.indexed} of ${s.inspected}` : '–'}</td>
									<td class="td tnum !py-1.5 text-right">{s.noindex || '–'}</td>
									<td class="td !py-1.5"><StatusPill tone={vtone[s.verdict] ?? 'muted'} title={s.advice}>{data.labels.verdict[s.verdict]}</StatusPill></td>
								</tr>
							{/each}
						</tbody></table></div>
					{/snippet}
				</ShowMore>
				<details class="mt-2 text-xs text-muted-foreground"><summary class="cursor-pointer">What to do about each verdict</summary>
					<ul class="mt-1 space-y-1">{#each pub.sections.filter((s) => s.verdict === 'stalled' || s.verdict === 'slow') as s}<li class="pii"><b class="text-foreground">{s.folder}</b>: {s.advice}{#if s.reasons.length} Google's reasons in the sample: {s.reasons.map((r) => `${r.reason} (${r.count})`).join(', ')}.{/if}</li>{/each}</ul>
				</details>
			</div>
			<div class="min-w-0">
				<h4 class="mb-2 text-sm font-medium">By age of page <span class="font-normal text-xs text-muted-foreground">· pages, shown part filled</span></h4>
				<ul class="space-y-2">
					{#each cohorts as c (c.bucket)}
						<li>
							<div class="mb-1 flex items-baseline gap-2 text-xs"><span class="text-sm">{c.bucket}</span><span class="tnum ml-auto"><b>{fmtInt(c.urls)}</b> <span class="text-muted-foreground">· {fmtInt(c.shown)} shown ({fmtPct(c.shownShare, 0)}) · {fmtInt(c.clicks)} clicks</span></span></div>
							<div class="h-2 rounded-full bg-muted" aria-hidden="true"><div class="flex h-full overflow-hidden rounded-full" style="width:{Math.max(2, (c.urls / maxCohort) * 100)}%"><span style="flex:{c.shown} 1 0; background:var(--chart-1)"></span><span style="flex:{c.urls - c.shown} 1 0; background:var(--chart-1); opacity:.3"></span></div></div>
						</li>
					{/each}
				</ul>
				<div class="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
					<span>Updated in</span>
					<span class="chip gap-1.5 tnum"><b class="text-foreground">{pub.velocity.last30}</b> 30 days</span>
					<span class="chip gap-1.5 tnum"><b class="text-foreground">{pub.velocity.last90}</b> 90 days</span>
					<InfoTip label="Which pages count" text="Pages with a trustworthy date only: {pub.velocity.known} of {pub.totals.urls} pages have one." />
				</div>
			</div>
		</div>
	{/if}
	{#if data.neverShown.length}
		<details class="mt-4 rounded-lg border p-3" id="never-shown">
			<summary class="cursor-pointer text-sm font-medium select-none">Sitemap pages never shown in 90 days <span class="tnum font-normal text-muted-foreground">· {data.neverShown.length === 25 ? 'first 25' : data.neverShown.length}</span></summary>
			<div class="mt-2 flex flex-wrap gap-2">
				<a class="btn btn-xs" href="/sites/{data.site.id}/inspect?{data.neverShown.slice(0, 10).map((u) => 'url=' + encodeURIComponent(u)).join('&')}">Inspect the first 10</a>
				<a class="btn btn-xs" href="/sites/{data.site.id}/submit" title="Its “Never shown” button fills in this list">Open Submit</a>
			</div>
			<ul class="mt-2 divide-y text-sm">
				{#each data.neverShown as u (u)}
					<li class="flex items-center gap-2 py-1"><span class="pii min-w-0 flex-1 truncate" title={u}>{u.replace(/^https?:\/\/[^/]+/, '') || '/'}</span><a class="btn btn-ghost btn-xs" href="/sites/{data.site.id}/inspect?url={encodeURIComponent(u)}">Inspect</a></li>
				{/each}
			</ul>
		</details>
	{/if}
</section>

<section class="card mb-4 scroll-mt-20 p-4" id="niche">
	<h3 class="flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><Target class="size-3.5" /></span>Niche: what you actually win</h3>
	<p class="pii mt-1 text-sm text-muted-foreground">{n.headline}</p>
	<div class="mt-3 grid grid-cols-1 gap-x-6 gap-y-4 lg:grid-cols-3">
		{#if n.topics.length}
			<div class="min-w-0 lg:col-span-2">
				<ShowMore items={n.topics} limit={6} noun="topics">
					{#snippet children(rows)}
						<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr><th class="th !h-8">Topic</th><th class="th !h-8">Status</th><th class="th !h-8 text-right">Searches</th><th class="th !h-8 text-right">Clicks</th><th class="th !h-8 text-right" title="Impressions">Impr.</th><th class="th !h-8 text-right" title="Average position">Pos.</th><th class="th !h-8">Examples</th></tr></thead><tbody>
							{#each rows as t (t.topic)}
								<tr><td class="td pii !py-1.5 font-medium">{t.topic}</td><td class="td !py-1.5"><StatusPill tone={stone[t.status] ?? 'muted'} title={data.labels.advice[t.status]}>{data.labels.status[t.status]}</StatusPill></td><td class="td tnum !py-1.5 text-right">{fmtInt(t.queries)}</td><td class="td tnum cellbar !py-1.5 text-right" style="--w:{t.clicks / maxTopicClicks}">{fmtInt(t.clicks)}</td><td class="td tnum !py-1.5 text-right">{fmtCompact(t.impressions)}</td><td class="td tnum !py-1.5 text-right">{t.position.toFixed(1)}</td><td class="td pii max-w-52 truncate !py-1.5 text-xs text-muted-foreground" title={t.examples.join(' · ')}>{t.examples.join(' · ')}</td></tr>
							{/each}
						</tbody></table></div>
					{/snippet}
				</ShowMore>
			</div>
		{/if}
		<div class="min-w-0 {n.topics.length ? '' : 'lg:col-span-3'}">
			<form method="GET" class="rounded-lg border bg-muted/20 p-3 text-xs">
				<label class="mb-1.5 flex items-center gap-1.5 font-medium" for="kw"><Gauge class="size-3.5 text-muted-foreground" aria-hidden="true" />Score candidate keywords against what already wins (one per line)</label>
				<textarea id="kw" name="kw" rows="3" class="input w-full" placeholder="elon musk book recommendations&#10;best fiction books">{n.kw}</textarea>
				<div class="mt-1.5"><button class="btn btn-sm"><Gauge class="size-3.5" />Score them</button></div>
			</form>
			{#if n.candidates.length}
				<ul class="mt-3 space-y-2">
					{#each n.candidates as c}
						<li>
							<div class="mb-1 flex items-baseline gap-2 text-sm"><span class="pii min-w-0 truncate" title={c.keyword}>{c.keyword}</span><span class="shrink-0 text-xs text-muted-foreground">{data.labels.fit[c.fit]}</span><span class="tnum ml-auto shrink-0 font-medium">{c.score.toFixed(2)}</span></div>
							<div class="h-1.5 rounded-full bg-muted" aria-hidden="true"><div class="h-full rounded-full" style="width:{Math.max(2, c.score * 100)}%; background:{c.fit === 'core' ? 'var(--good)' : c.fit === 'adjacent' ? 'var(--warn)' : 'var(--bad)'}"></div></div>
							{#if c.note}<div class="mt-0.5 text-[11px] text-muted-foreground">{c.note}</div>{/if}
						</li>
					{/each}
				</ul>
			{/if}
		</div>
	</div>
</section>

<div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
	<section class="card scroll-mt-20 p-4 {bad ? 'lg:col-span-2' : ''}" id="links">
		<div class="flex flex-wrap items-center gap-2">
			<h3 class="flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-amber" aria-hidden="true"><Unlink class="size-3.5" /></span>Links: broken or detoured</h3>
			<form method="POST" action="?/verifyLinks" use:enhance={busy} class="ml-auto"><button class="btn btn-sm" disabled={!l.uncheckedTotal} title="Fetches up to {data.verifyMax} link targets from your own site"><ShieldCheck class="size-3.5" />Check {Math.min(l.uncheckedTotal, data.verifyMax)} unchecked</button></form>
		</div>
		<div class="mt-3 flex items-center gap-3">
			<ScoreRing value={l.targets ? l.checked : null} max={Math.max(1, l.targets)} size={48} stroke={5} color={bad ? 'var(--bad)' : 'var(--good)'} label={l.targets ? `${Math.round((l.checked / l.targets) * 100)}%` : '–'} title="{l.checked} of {l.targets} link targets checked; {bad} broken or detoured" />
			<p class="pii min-w-0 text-sm">{l.headline}</p>
		</div>
		{#if !l.pagesCrawled}<p class="mt-1 text-xs text-muted-foreground">The crawl is on the <a class="underline" href="links">Internal links</a> tab.</p>{/if}
		{#if form?.ok}<p class="mt-2 text-xs text-good">{form.ok}</p>{/if}
		{#if form?.error}<p class="mt-2 text-xs text-bad">{form.error}</p>{/if}
		{#each groups as g (g.title)}
			{#if g.list.length}
				<h4 class="mb-1 mt-3 text-sm font-medium">{g.title} <span class="tnum font-normal text-muted-foreground">{g.list.length}</span></h4>
				<ShowMore items={g.list} limit={5} noun="links">
					{#snippet children(rows)}
						<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr><th class="th !h-8">Link target</th><th class="th !h-8 text-right">Status</th><th class="th !h-8 text-right">Pages linking</th><th class="th !h-8">From (first)</th></tr></thead><tbody>
							{#each rows as t}
								<tr><td class="td pii max-w-72 truncate !py-1.5" title={t.target}>{t.target}{#if t.finalUrl && g.detour}<span class="text-xs text-muted-foreground"> → {shortUrl(t.finalUrl)}</span>{/if}</td><td class="td tnum !py-1.5 text-right">{t.status || '–'}</td><td class="td tnum !py-1.5 text-right">{t.sources.length}</td><td class="td pii max-w-72 truncate !py-1.5 text-xs text-muted-foreground" title={t.sources[0].page}>{shortUrl(t.sources[0].page)}{#if t.sources[0].anchor} · “{t.sources[0].anchor}”{/if}</td></tr>
							{/each}
						</tbody></table></div>
					{/snippet}
				</ShowMore>
			{/if}
		{/each}
		<details class="mt-2 text-xs text-muted-foreground"><summary class="cursor-pointer">What this check cannot see</summary>
			<p class="mt-1">The crawl keeps only the final address after redirects, so chains of several redirects cannot be counted. A 401, 403 or 429 answer is not called broken: a site's own bot protection often answers a crawler that way.</p>
		</details>
	</section>

	<section class="card scroll-mt-20 p-4 {nf ? 'lg:col-span-2' : ''}" id="notfound">
		<h3 class="flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-red" aria-hidden="true"><FileX class="size-3.5" /></span>Not-found pages visitors reach</h3>
		{#if !data.notFound.ga4}
			<EmptyState compact icon={ChartLine} tone="violet" title="Needs GA4" text="Pages are found by the title GA4 records for them (“404”, “Page not found” and the same in six more languages).">
				<a class="btn btn-primary btn-sm" href="/sites/{page.params.id}/analytics"><img src="/logos/ga4.svg" alt="" width="14" height="14" class="size-3.5 object-contain" />Link GA4</a>
			</EmptyState>
		{:else if !nf}
			<div class="mt-3 flex items-start gap-3">
				<span class="ibadge ibadge-sm tone-green shrink-0" aria-hidden="true"><CircleCheck class="size-3.5" /></span>
				<div class="min-w-0"><div class="text-sm font-medium">No page GA4 saw in the last 28 days has a not-found title.</div><div class="text-xs text-muted-foreground">If your 404 page has an ordinary title, it cannot be found this way.</div></div>
			</div>
		{:else}
			<p class="mt-1 text-sm">{nf} address{nf === 1 ? '' : 'es'} answered “not found”{#if invented}; <b>{invented}</b> look made up by an AI assistant{/if}.</p>
			<ShowMore items={data.notFound.rows.slice(0, 40)} limit={8} noun="addresses">
				{#snippet children(rows)}
					<div class="mt-2 overflow-x-auto"><table class="w-full text-sm">
						<thead><tr><th class="th !h-8">Address</th><th class="th !h-8 text-right">Views</th><th class="th !h-8 text-right" title="Sessions an AI assistant sent here (GA4 referrer)">From AI</th><th class="th !h-8">Known to</th><th class="th !h-8"></th></tr></thead>
						<tbody>
							{#each rows as r (r.path)}
								<tr>
									<td class="td pii max-w-96 truncate !py-1.5" title={r.title}>{r.path}</td>
									<td class="td tnum cellbar !py-1.5 text-right" style="--w:{r.views / maxNotFoundViews}">{r.views}</td>
									<td class="td tnum !py-1.5 text-right" title={r.assistants.join(', ')}>{r.ai || '–'}{#if r.assistants.length} <span class="text-xs text-muted-foreground">{r.assistants.join(', ')}</span>{/if}</td>
									<td class="td !py-1.5 text-xs text-muted-foreground">{[r.inSearch ? 'Google' : '', r.inSitemap ? 'sitemap' : ''].filter(Boolean).join(', ') || 'neither'}</td>
									<td class="td !py-1.5 text-xs whitespace-nowrap">{#if r.likelyInvented}<StatusPill tone="bad">likely made up by AI: redirect it</StatusPill>{:else if r.inSitemap}<StatusPill tone="warn">in a sitemap: fix or remove</StatusPill>{/if}
										{#if host}<a class="btn btn-ghost btn-xs ml-1 !px-1.5" href={meantSearch(r.path)} target="_blank" rel="noreferrer noopener" title="Search Google for the page on this site it probably meant, to redirect to"><Search class="size-3" /><span class="hidden lg:inline">Find the page it meant</span></a>{/if}</td>
								</tr>
							{/each}
						</tbody>
					</table></div>
				{/snippet}
			</ShowMore>
			<div class="mt-2 flex flex-wrap items-start gap-2">
				<p class="min-w-0 flex-1 text-xs text-muted-foreground">“Likely made up” means an AI assistant sent visits here and neither Google nor a sitemap has ever known the address. Redirect it to the page it meant.</p>
				<button type="button" class="btn btn-xs shrink-0" onclick={copyNotFound}><Copy class="size-3" />Copy all {data.notFound.rows.length} addresses</button>
			</div>
		{/if}
	</section>
</div>
