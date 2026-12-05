<script lang="ts">
	import Explainer from '$lib/components/Explainer.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import { ConfirmButton } from '$lib/components/ui/confirm';
	import { enhance } from '$app/forms';
	import { busy as sending } from '$lib/busy';
	import { LoaderCircle, Send, Map as MapIcon, ScanSearch, RefreshCw, Trash2, Bot, CalendarClock, CircleX, TriangleAlert, CircleCheck, Info, FileSearch } from '@lucide/svelte';
	import { fmtInt, ago } from '$lib/format';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	import { mayOverlap, pagesListed } from '$lib/sitemapcount';
	let { data, form } = $props();
	let busy = $state(false);
	const r = $derived(data.lastmod.report);
	const rb = $derived(data.robots);
	let robotsBusy = $state(false);
	const noteIcon = (level: string) => (level === 'bad' ? CircleX : level === 'warn' ? TriangleAlert : level === 'good' ? CircleCheck : Info);
	const noteTone = (level: string) => (level === 'bad' ? 'text-bad' : level === 'warn' ? 'text-warn' : level === 'good' ? 'text-good' : 'text-muted-foreground');
	type Sm = (typeof data.sitemaps)[number];
	const urlsOf = (s: Sm) => pagesListed(s);
	const overlap = $derived(mayOverlap(data.sitemaps));
	const smUrls = $derived(data.sitemaps.reduce((a, s) => a + urlsOf(s), 0));
	const maxUrls = $derived(Math.max(1, ...data.sitemaps.map(urlsOf)));
	const smWarnings = $derived(data.sitemaps.reduce((a, s) => a + Number(s.warnings ?? 0), 0));
	const smErrors = $derived(data.sitemaps.reduce((a, s) => a + Number(s.errors ?? 0), 0));
	const pending = $derived(data.sitemaps.filter((s) => s.isPending).length);
	const lastRead = $derived(data.sitemaps.map((s) => s.lastDownloaded ?? '').sort().pop()?.slice(0, 10) ?? '');
	const robotsBad = $derived(rb.blocked.length > 0 || rb.hosts.some((h) => h.state === 'error' && h.failStreak >= rb.errorStreak));
	/** The opening sentence, worst first: robots.txt blocking pages, sitemap errors, untrustworthy dates, warnings, then all clear. */
	const verdict = $derived.by(() => {
		if (!data.sitemaps.length) return null;
		const s = (n: number) => (n === 1 ? '' : 's');
		if (rb.blocked.length) return { tone: 'bad' as const, text: `robots.txt blocks ${rb.blocked.length} page${s(rb.blocked.length)} that earn clicks: fix that first.` };
		if (robotsBad) return { tone: 'bad' as const, text: 'robots.txt keeps answering with errors: fix that first.' };
		if (smErrors) return { tone: 'bad' as const, text: `Search Console reports ${fmtInt(smErrors)} sitemap error${s(smErrors)}: check the sitemap below.` };
		if (r.verdict === 'bad') return { tone: 'bad' as const, text: 'The dates in your sitemap need fixing: Google may ignore them.' };
		if (smWarnings) return { tone: 'warn' as const, text: `Search Console reports ${fmtInt(smWarnings)} sitemap warning${s(smWarnings)}, no errors.` };
		if (r.verdict === 'warn') return { tone: 'warn' as const, text: 'No sitemap errors, but the dates in your sitemap are worth a look.' };
		return { tone: 'good' as const, text: `No sitemap errors${rb.hosts.length ? ', nothing blocked by robots.txt' : ''}${r.verdict === 'good' ? ', and the dates look believable' : ''}.` };
	});
	const verdictLabel = $derived(r.verdict === 'good' ? 'looks good' : r.verdict === 'warn' ? 'worth a look' : r.verdict === 'bad' ? 'needs fixing' : 'not checked');
</script>

<PageHeader tab="/sitemaps" title="Sitemaps" lead="Your sitemaps as Google sees them, with a check that each can be fetched and read.">
	<p>Live from Search Console — not cached. Google reads a sitemap on its own schedule; resubmitting nudges it but does not guarantee immediate indexing.</p>
</PageHeader>
{#if verdict}<Verdict tone={verdict.tone} text={verdict.text} detail={pending ? `${pending} sitemap${pending === 1 ? ' is' : 's are'} pending: Google has not read ${pending === 1 ? 'it' : 'them'} yet.` : ''} />{/if}

{#if data.error}<p class="mb-3 text-sm text-bad">{data.error}</p>{/if}

{#if !data.sitemaps.length && data.found?.feeds.length}
	<!-- Found on the site by the daily read while Search Console lists none: one click to submit it. -->
	<div class="mb-4 rounded-xl border border-[color:var(--warn)]/40 bg-card p-4 text-sm shadow-xs">
		<p class="mb-2"><b>Search Console has no sitemap for this site, but {data.found.feeds.length === 1 ? 'one was' : `${data.found.feeds.length} were`} found {data.found.from === 'robots' ? 'in robots.txt' : 'at a usual address'}.</b> The daily read already uses {data.found.feeds.length === 1 ? 'it' : 'them'} for sitemap coverage; submitting tells Google about {data.found.feeds.length === 1 ? 'it' : 'them'} too. (With <i>Resubmit sitemaps when pages change</i> on, this happens on its own.)</p>
		{#each data.found.feeds as f}
			<form method="POST" action="?/submit" use:enhance={sending} class="flex flex-wrap items-center gap-2 py-1"><input type="hidden" name="feed" value={f} /><a class="pii truncate hover:underline" href={f} target="_blank" rel="noreferrer noopener">{f}</a><button class="btn btn-sm btn-primary"><Send class="size-3.5" />Submit</button></form>
		{/each}
	</div>
{:else if !data.sitemaps.length && data.found && !data.found.feeds.length}
	<div class="mb-4"><EmptyState icon={MapIcon} tone="amber" title="Search Console has no sitemap for this site." text="The daily read found none in robots.txt or at /sitemap.xml, /sitemap_index.xml or /wp-sitemap.xml.">
		<a class="btn btn-primary btn-sm" href="#submit-sitemap"><Send class="size-3.5" />Submit a sitemap</a>
	</EmptyState></div>
{/if}

<!-- At a glance: what Google holds, whether robots.txt blocks anything, and whether the dates can be trusted. Each tile jumps to its detail. -->
<div class="stagger snap-row mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
	<a href="#list" class="card relative flex flex-col p-4 transition-colors hover:bg-accent/30">
		<span class="flex items-center gap-2 text-sm font-medium"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><MapIcon class="size-3.5" /></span>In Search Console{#if smErrors}<span class="ml-auto"><StatusPill tone="bad">{fmtInt(smErrors)} errors</StatusPill></span>{:else if smWarnings}<span class="ml-auto"><StatusPill tone="warn">{fmtInt(smWarnings)} warnings</StatusPill></span>{:else if data.sitemaps.length}<span class="ml-auto"><StatusPill tone="good">no errors</StatusPill></span>{/if}</span>
		<div class="mt-3 grid grid-cols-3 gap-2">
			<div><div class="tnum text-2xl font-semibold tracking-tight"><CountUp value={smUrls} format={fmtInt} /></div><div class="text-[11px] text-muted-foreground" title={overlap ? 'A sitemap index is listed next to other sitemaps: if those are its own files, their pages are counted twice here.' : 'Pages listed, as Google last counted them (images and videos are not included).'}>{overlap ? 'URLs, may overlap' : 'URLs'}</div></div>
			<div><div class="tnum text-2xl font-semibold tracking-tight {smWarnings ? 'text-warn' : ''}"><CountUp value={smWarnings} format={fmtInt} /></div><div class="text-[11px] text-muted-foreground">warnings</div></div>
			<div><div class="tnum text-2xl font-semibold tracking-tight {smErrors ? 'text-bad' : ''}"><CountUp value={smErrors} format={fmtInt} /></div><div class="text-[11px] text-muted-foreground">errors</div></div>
		</div>
		<div class="tnum mt-2 text-xs text-muted-foreground">{data.sitemaps.length} sitemap{data.sitemaps.length === 1 ? '' : 's'}{#if lastRead}{' · '}read {lastRead}{/if}{#if pending}{' · '}{pending} pending{/if}</div>
	</a>
	<a href="#robots" class="card flex items-center gap-4 p-4 transition-colors hover:bg-accent/30" aria-label="robots.txt: {!rb.hosts.length ? 'not read yet' : robotsBad ? 'needs fixing' : 'nothing blocked'}">
		<span class="ibadge ibadge-lg {!rb.hosts.length ? 'tone-gray' : robotsBad ? 'tone-red' : 'tone-green'} shrink-0" aria-hidden="true">{#if !rb.hosts.length}<Bot class="size-5" />{:else if robotsBad}<CircleX class="size-5" />{:else}<CircleCheck class="size-5" />{/if}</span>
		<div class="min-w-0 text-sm">
			<div class="font-medium">robots.txt</div>
			{#if !rb.hosts.length}<div class="mt-0.5 text-xs text-muted-foreground">Not read yet</div>
			{:else}
				<div class="mt-0.5 text-xs {robotsBad ? 'text-bad' : 'text-good'}">{rb.blocked.length ? `blocks ${rb.blocked.length} page${rb.blocked.length === 1 ? '' : 's'} with clicks` : robotsBad ? 'keeps answering with errors' : 'nothing blocked for Googlebot'}</div>
				<div class="tnum mt-1 text-xs text-muted-foreground">{rb.hosts.length} host{rb.hosts.length === 1 ? '' : 's'} · read {ago(Math.max(...rb.hosts.map((h) => h.checkedAt)))}{#if rb.changes.length}{' · '}{rb.changes.length} change{rb.changes.length === 1 ? '' : 's'}{/if}</div>
			{/if}
		</div>
	</a>
	<a href="#lastmod" class="card flex items-center gap-4 p-4 transition-colors hover:bg-accent/30 sm:col-span-2 lg:col-span-1" aria-label="Sitemap dates: {r.verdict === 'unknown' ? 'not checked' : verdictLabel}">
		<ScoreRing value={r.synced && r.total ? r.withDate : null} max={Math.max(1, r.total)} size={64} color={r.verdict === 'bad' ? 'var(--bad)' : r.verdict === 'warn' ? 'var(--warn)' : r.verdict === 'good' ? 'var(--good)' : null} label={r.synced && r.total ? `${Math.round((r.withDate / r.total) * 100)}%` : '–'} sub="dated" title="{r.withDate} of {r.total} URLs carry a date" />
		<div class="min-w-0 text-sm">
			<div class="flex flex-wrap items-center gap-2 font-medium">Sitemap dates{#if r.verdict !== 'unknown'}<StatusPill tone={r.verdict === 'bad' ? 'bad' : r.verdict === 'warn' ? 'warn' : 'good'}>{verdictLabel}</StatusPill>{/if}</div>
			{#if r.synced}
				<div class="tnum mt-1 text-xs text-muted-foreground"><b class="text-foreground">{fmtInt(r.withDate)}</b> of {fmtInt(r.total)} URLs dated · <b class="text-foreground">{fmtInt(r.distinctDays)}</b> different days</div>
				<div class="tnum mt-0.5 text-xs text-muted-foreground"><b class="text-foreground">{fmtInt(r.changedLast7d)}</b> changed in 7 days{#if r.oldest}{' · '}{r.oldest} → {r.newest}{/if}</div>
			{:else}<div class="mt-1 text-xs text-muted-foreground">No sitemap read yet</div>{/if}
		</div>
	</a>
</div>

<div id="list" class="scroll-mt-20 overflow-hidden rounded-xl border bg-card shadow-xs">
	<form id="submit-sitemap" method="POST" action="?/submit" use:enhance={() => { busy = true; return async ({ update }) => { await update(); busy = false; }; }} class="flex scroll-mt-20 flex-wrap items-center gap-2 border-b p-3" style="border-color:var(--border)">
		<label for="feed-new" class="w-full text-xs font-medium text-muted-foreground sm:w-auto">Submit a sitemap to Search Console</label>
		<span class="flex w-full min-w-0 gap-2 sm:ml-auto sm:w-auto">
			<input id="feed-new" class="input !h-8 min-w-0 flex-1 text-sm text-foreground sm:w-[24rem] sm:flex-none" name="feed" placeholder="https://example.com/sitemap.xml" required />
			<button class="btn btn-primary btn-sm shrink-0" disabled={busy}>{#if busy}<LoaderCircle class="size-3.5 animate-spin" />Submitting…{:else}<Send class="size-3.5" />Submit sitemap{/if}</button>
		</span>
	</form>
	<div class="overflow-x-auto">
	<table class="w-full">
		<thead><tr><th class="th">Sitemap</th><th class="th">Submitted</th><th class="th">Last read</th><th class="th text-right">URLs</th><th class="th text-right">Warnings</th><th class="th text-right">Errors</th><th class="th relative"><span class="sr-only">Actions</span></th></tr></thead>
		<tbody>
			{#each data.sitemaps as s (s.path)}
				{@const urls = urlsOf(s)}
				<tr>
					<td class="td max-w-[28rem] truncate"><a class="pii hover:underline" href={s.path} target="_blank" rel="noreferrer noopener">{s.path}</a>{#if s.isPending}<span class="chip ml-2" title="Google accepted the submission but has not processed the sitemap yet. Normal after a (re)submit: the Last read date stays the old one until Google fetches the file again.">pending</span>{/if}{#if s.isSitemapsIndex}<span class="chip ml-2">index</span>{/if}</td>
					<td class="td tnum whitespace-nowrap">{s.lastSubmitted?.slice(0, 10) ?? '–'}</td>
					<td class="td tnum whitespace-nowrap">{s.lastDownloaded?.slice(0, 10) ?? '–'}</td>
					<td class="td tnum text-right {data.sitemaps.length > 1 ? 'cellbar' : ''}" style="--w:{urls / maxUrls}">{fmtInt(urls)}</td>
					<td class="td tnum text-right {Number(s.warnings) ? 'text-warn' : ''}">{fmtInt(Number(s.warnings ?? 0))}</td>
					<td class="td tnum text-right">{#if Number(s.errors)}<StatusPill tone="bad">{fmtInt(Number(s.errors))} errors</StatusPill>{:else}0{/if}</td>
					<td class="td whitespace-nowrap text-right">
						<form method="POST" action="?/check" use:enhance={sending} class="inline"><input type="hidden" name="feed" value={s.path} /><button class="btn btn-sm" title="Fetch the sitemap like a crawler and compare it with what Google reported"><ScanSearch class="size-3.5" />Check</button></form>
						<form method="POST" action="?/submit" use:enhance={sending} class="inline"><input type="hidden" name="feed" value={s.path} /><button class="btn btn-sm"><RefreshCw class="size-3.5" />Resubmit</button></form>
						<form method="POST" action="?/delete" use:enhance class="inline"><input type="hidden" name="feed" value={s.path} /><ConfirmButton class="btn btn-danger btn-sm" title="Remove this sitemap from Search Console?" description="This removes the sitemap entry in Google Search Console itself, for everyone with access to the property." confirmLabel="Remove sitemap"><Trash2 class="size-3.5" />Remove</ConfirmButton></form>
					</td>
				</tr>
			{:else}
				<tr><td class="td" colspan="7"><EmptyState compact icon={MapIcon} title="No sitemaps submitted for this property." /></td></tr>
			{/each}
		</tbody>
	</table>
	</div>
</div>
{#if form?.check}
	{@const c = form.check}
	<section class="card mt-4 p-4 text-sm">
		<h3 class="mb-1 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-green" aria-hidden="true"><FileSearch class="size-3.5" /></span><span>Check: <span class="pii break-all font-normal">{c.url}</span></span></h3>
		<p class="mb-2 text-xs text-muted-foreground">{c.reachable ? `Fetched: HTTP ${c.status}, ${c.contentType || 'no content type'}, ${(c.bytes / 1024).toFixed(0)} KB` : 'Could not be fetched'} · {c.kind === 'urlset' ? 'URL sitemap' : c.kind === 'index' ? 'sitemap index' : c.kind}{c.reachable ? ` · ${c.urls.toLocaleString('en-US')} ${c.kind === 'index' ? 'sitemap files' : 'URLs'}${c.withLastmod ? `, ${c.withLastmod.toLocaleString('en-US')} with a date` : ''}` : ''}{c.googleCounted != null ? ` · Google last counted ${c.googleCounted.toLocaleString('en-US')}` : ''}{c.googleRead ? `, read ${c.googleRead.slice(0, 10)}` : ''}</p>
		<ul class="space-y-1.5">{#each c.notes as n}{@const I = noteIcon(n.level)}<li class="flex gap-2 text-xs"><I class="mt-px size-3.5 shrink-0 {noteTone(n.level)}" aria-label={n.level} /><span>{n.text}</span></li>{/each}</ul>
	</section>
{/if}
{#if data.sitemaps.some((s) => s.isPending)}<Explainer lead="Pending: Google has the submission and has not processed it yet.">
	<p><b>Pending</b> means Google has accepted the submission and has not processed the file yet. After a resubmit it is normal: “Last read” and the URL count stay at their old values until Google fetches the sitemap again, which Google decides. Use <b>Check</b> to confirm the file itself is fine.</p>
</Explainer>{/if}
<div class="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
<section id="robots" class="card min-w-0 scroll-mt-20 p-4 text-sm">
	<div class="mb-1 flex flex-wrap items-center gap-2">
		<h3 class="flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-green" aria-hidden="true"><Bot class="size-3.5" /></span>robots.txt watch</h3>
		{#if rb.hosts.length}
			{#if robotsBad}<StatusPill tone="bad">needs fixing</StatusPill>{:else}<StatusPill tone="good">nothing blocked</StatusPill>{/if}
		{/if}
		<form method="POST" action="?/robotsCheck" use:enhance={() => { robotsBusy = true; return async ({ update }) => { await update(); robotsBusy = false; }; }} class="ml-auto">
			<button class="btn btn-sm" disabled={robotsBusy}>{#if robotsBusy}<LoaderCircle class="size-3.5 animate-spin" />Reading…{:else}<RefreshCw class="size-3.5" />Check now{/if}</button>
		</form>
	</div>
	<Explainer lead="Read once a day; pages that earn clicks are tested against the rules Googlebot obeys.">
		<p>Once a day SEOConsole reads <code>/robots.txt</code> on each host your clicks come from (up to three), keeps every change in what the rules mean (comments and blank lines are ignored), and tests the pages that earned clicks in the last 28 days against the group Googlebot obeys. A rule that blocks them, or a file that keeps answering with server errors, goes to the top of the action queue and to urgent alerts. Matching follows the published robots.txt standard as this app understands it; confirm a surprising result in Search Console's robots.txt report.</p>
	</Explainer>
	{#if !rb.hosts.length}
		<EmptyState compact icon={Bot} title="Not read yet." text="It is read within a day of adding the site, or now with Check now." />
	{:else}
		<ul class="mb-2 divide-y rounded-lg border text-xs" style="border-color:var(--border)">
			{#each rb.hosts as h (h.origin)}
				<li class="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2">
					<a class="pii font-medium hover:underline" href="{h.origin}/robots.txt" target="_blank" rel="noreferrer noopener">{h.origin.replace(/^https?:\/\//, '')}</a>
					{#if h.state === 'error'}<StatusPill tone="bad">error</StatusPill>{/if}<span class={h.state === 'error' ? 'text-bad' : 'text-muted-foreground'}>{h.state === 'ok' ? `HTTP ${h.status}` : h.state === 'missing' ? `no file (HTTP ${h.status}): everything may be crawled` : `error: ${h.error ?? 'no answer'} (${h.failStreak} read${h.failStreak === 1 ? '' : 's'} in a row)`}</span>
					{#if h.group}<span class="text-muted-foreground">Googlebot obeys the <code>{h.group}</code> group: {h.rules} rule{h.rules === 1 ? '' : 's'}</span>{:else if h.body != null}<span class="text-muted-foreground">no group applies to Googlebot</span>{/if}
					<span class="text-muted-foreground">read {ago(h.checkedAt)}{h.changedAt ? ` · last changed ${ago(h.changedAt)}` : ''}</span>
				</li>
			{/each}
		</ul>
		{#if rb.blocked.length}
			<p class="mb-1 flex items-center gap-1.5 text-xs text-bad"><CircleX class="size-3.5 shrink-0" aria-hidden="true" />Blocks {rb.blocked.length} page{rb.blocked.length === 1 ? '' : 's'} that earned clicks in the last 28 days:</p>
			<ul class="mb-2 space-y-0.5 text-xs">{#each rb.blocked.slice(0, 10) as b (b.url)}<li class="break-all"><span class="pii">{b.url}</span> <span class="text-muted-foreground">· {fmtInt(b.clicks)} clicks · <code>{b.rule}</code></span></li>{/each}</ul>
		{:else}
			<p class="mb-2 flex items-center gap-1.5 text-xs text-good"><CircleCheck class="size-3.5 shrink-0" aria-hidden="true" />No page that earned clicks in the last 28 days is blocked for Googlebot.</p>
		{/if}
		{#if rb.changes.length}
			<details class="text-xs"><summary class="cursor-pointer text-muted-foreground">Changes ({rb.changes.length} most recent)</summary>
				<ul class="mt-1 space-y-2">
					{#each rb.changes as c (c.id)}
						<li>
							<div class="text-muted-foreground">{new Date(c.at).toISOString().slice(0, 16).replace('T', ' ')} UTC · <span class="pii">{c.origin.replace(/^https?:\/\//, '')}</span>{c.beforeState !== c.afterState ? ` · ${c.beforeState} → ${c.afterState}` : ''}</div>
							<ul class="pii font-mono">{#each c.removed as l}<li class="text-bad">− {l}</li>{/each}{#each c.added as l}<li class="text-good">+ {l}</li>{/each}</ul>
							{#if c.beforeBody}<details><summary class="cursor-pointer text-muted-foreground">The file before this change</summary><pre class="pii mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded border p-2">{c.beforeBody}</pre></details>{/if}
						</li>
					{/each}
				</ul>
			</details>
		{/if}
		{#each rb.hosts.filter((h) => h.body != null) as h (h.origin)}
			<details class="mt-1 text-xs"><summary class="cursor-pointer text-muted-foreground">The file as read on <span class="pii">{h.origin.replace(/^https?:\/\//, '')}</span></summary><pre class="pii mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded border p-2">{h.body}</pre></details>
		{/each}
	{/if}
</section>
<section id="lastmod" class="card min-w-0 scroll-mt-20 p-4 text-sm">
	<div class="mb-1 flex flex-wrap items-center gap-2">
		<h3 class="flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-green" aria-hidden="true"><CalendarClock class="size-3.5" /></span>Are the dates in your sitemap believable?</h3>
		{#if r.verdict !== 'unknown'}<StatusPill tone={r.verdict === 'bad' ? 'bad' : r.verdict === 'warn' ? 'warn' : 'good'}>{verdictLabel}</StatusPill>{/if}
	</div>
	<Explainer lead="Google re-crawls using each URL's lastmod, but only if it can trust it.">
	<p>Google uses each URL's <code>lastmod</code> to decide what to re-crawl, but only when the date is valid and it can trust it: dates that keep claiming changes that did not happen get ignored. This checks yours from the last sitemap read{r.readAt ? ` (${ago(r.readAt)})` : ''}. The thresholds are this app's own rules of thumb, not Google's.</p>
</Explainer>
	<ul class="space-y-1.5">{#each r.findings as n}{@const I = noteIcon(n.level)}<li class="flex gap-2 text-xs"><I class="mt-px size-3.5 shrink-0 {noteTone(n.level)}" aria-label={n.level} /><span>{n.text}</span></li>{/each}</ul>
	{#if r.recrawl.examples.length}
		<details class="mt-2 text-xs"><summary class="cursor-pointer text-muted-foreground">Pages Google had not re-crawled after their date ({r.recrawl.examples.length} shown)</summary>
			<ul class="mt-1 space-y-0.5">{#each r.recrawl.examples as e}<li class="pii break-all">{e.url} · dated {e.lastmod}, last crawled {e.lastCrawl}</li>{/each}</ul></details>
	{/if}
	<div class="mt-3 border-t pt-3" style="border-color:var(--border)">
		<form method="POST" action="?/lastmodCompare" use:enhance={sending} class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
			<button class="btn btn-sm" disabled={!r.synced || r.withDate === 0} title="Fetches up to {data.lastmod.sample} of your pages and reads the Last-Modified header each sends"><CalendarClock class="size-3.5" />Compare with the pages' own dates</button>
			<span class="text-xs text-muted-foreground">Fetches up to {data.lastmod.sample} pages from your site (only your own host). Many sites send no such header; then it says it cannot tell.</span>
		</form>
		{#if data.lastmod.live}
			{@const l = data.lastmod.live}
			<ul class="mt-2 space-y-1.5">{#each l.findings as n}{@const I = noteIcon(n.level)}<li class="flex gap-2 text-xs"><I class="mt-px size-3.5 shrink-0 {noteTone(n.level)}" aria-label={n.level} /><span>{n.text} <span class="text-muted-foreground">(checked {ago(l.at)})</span></span></li>{/each}</ul>
			{#if l.examples.length}<ul class="pii mt-1 space-y-0.5 text-xs text-muted-foreground">{#each l.examples.slice(0, 5) as e}<li class="break-all">{e.url} · sitemap {e.lastmod}, page header {e.header} (sitemap date {Math.abs(e.daysApart)} days {e.daysApart > 0 ? 'later' : 'earlier'})</li>{/each}</ul>{/if}
		{/if}
	</div>
</section>
</div>
