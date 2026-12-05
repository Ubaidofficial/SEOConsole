<script lang="ts">
	import PageHeader from '$lib/components/PageHeader.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import { Check, Send, X } from '@lucide/svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import CountUp from '$lib/components/CountUp.svelte';
	import { ago, fmtInt } from '$lib/format';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	let { data, form } = $props();
	let urls = $state('');
	let busy = $state(false);
	// Only the channels that can take URLs start ticked; the others are greyed out with a link to set them up.
	const readiness = () => ({
		indexnow: !!(data.channels.indexnow.hasKey && data.channels.indexnow.verifiedHosts),
		bing: !!data.channels.bing.linked,
		google_indexing_api: !!data.channels.googleIndexing.enabled
	});
	const canSend = $derived(readiness());
	let channels = $state<Record<string, boolean>>(readiness());
	// A preset only fills the box: nothing is sent until the owner presses Submit.
	$effect(() => {
		if (form?.prefill) urls = form.prefill;
	});
	// reset: false keeps the URLs in the box, so a dry run can be followed by the real submit without typing them again.
	const run = () => {
		busy = true;
		return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			await invalidateAll();
			busy = false;
		};
	};
	const LABEL: Record<string, string> = { indexnow: 'IndexNow', bing: 'Bing', google_indexing_api: 'Google Indexing API', search_console: 'Requested in Search Console' };
	const count = $derived(urls.split(/\s+/).filter(Boolean).length);
	// `ago` is for the past; these are for a time still to come.
	const until = (t: number) => {
		const h = Math.round((t - Date.now()) / 3600_000);
		return h < 1 ? 'within the hour' : h < 48 ? `in ${h} h` : `in ${Math.round(h / 24)} days`;
	};
	const q = $derived(data.quota);
	const stillNot = $derived(data.submissions.filter((x) => x.verdict === 'still_not_indexed').length);
	const stateText = { indexed: 'indexed', not_indexed: 'not indexed', unknown: 'unknown' } as const;
	const anyChannel = $derived(Object.entries(channels).some(([k, v]) => v && canSend[k as keyof typeof canSend]));
	/** Where each submitted URL stands with Google, for the summary bar. */
	const states = $derived.by(() => {
		const c = { indexed: 0, waiting: 0, notIndexed: 0, still: 0, none: 0 };
		for (const x of data.submissions) {
			if (x.verdict === 'indexed' || x.google?.state === 'indexed') c.indexed++;
			else if (x.verdict === 'still_not_indexed') c.still++;
			else if (!x.google) c.none++;
			else if (x.google.state === 'not_indexed') c.notIndexed++;
			else c.waiting++;
		}
		return c;
	});
	const ready = $derived([
		{ label: 'IndexNow', on: !!(data.channels.indexnow.hasKey && data.channels.indexnow.verifiedHosts), note: !data.channels.indexnow.hasKey ? 'no key yet' : !data.channels.indexnow.verifiedHosts ? 'not verified' : 'ready', href: 'indexnow' },
		{ label: 'Bing', on: data.channels.bing.linked, note: data.channels.bing.linked ? 'linked' : 'not linked', href: '/connect' },
		{ label: 'Google Indexing API', on: data.channels.googleIndexing.enabled, note: data.channels.googleIndexing.enabled ? 'jobs and livestreams' : 'off', href: null }
	]);
	/** A used-of-limit meter: share and colour. */
	const meter = (used: number, cap: number) => {
		const p = cap > 0 ? Math.min(1, used / cap) : 0;
		return { w: Math.max(used ? 2 : 0, p * 100), color: p >= 0.9 ? 'var(--bad)' : p >= 0.6 ? 'var(--warn)' : 'var(--chart-1)' };
	};
	const mi = $derived(meter(q.indexnow.used24h, q.indexnow.cap));
	const mg = $derived(meter(q.googleIndexingApi.usedToday, q.googleIndexingApi.cap));
	const mu = $derived(meter(q.urlInspection.storedToday, q.urlInspection.approxDailyLimit));
	/** The opening sentence: where submitted URLs stand with Google, and (second line) whether any channel can take new ones. */
	const verdict = $derived.by(() => {
		const total = data.submissions.length;
		const noChannel = !ready.some((c) => c.on) ? 'No channel can take URLs yet: set up IndexNow or link Bing.' : '';
		if (!total) return noChannel ? { tone: 'warn' as const, text: noChannel, detail: '' } : null;
		const last = data.recheckDays[data.recheckDays.length - 1];
		if (stillNot) return { tone: 'warn' as const, text: `${states.indexed} of ${total} submitted URLs are indexed; ${stillNot} still ${stillNot === 1 ? 'is' : 'are'} not after ${last} days.`, detail: noChannel };
		if (states.indexed === total) return { tone: 'good' as const, text: `All ${total} submitted URLs are indexed.`, detail: noChannel };
		return { tone: 'info' as const, text: `${states.indexed} of ${total} submitted URLs are indexed; the rest wait for Google's re-check.`, detail: noChannel };
	});
	const stepState = (done: boolean, current: boolean) => (done ? 'step step-done' : current ? 'step step-current' : 'step');
</script>

<PageHeader tab="/submit" title="Submit" lead="Send new or changed pages to the search engines that take them. For Google, keep your sitemap current and watch the table below.">
	{#snippet meta()}{#if data.readOnly}<StatusPill tone="warn">read-only server: dry runs only</StatusPill>{/if}{/snippet}
	<p>One place to tell the search engines that accept it about new or changed pages. <b class="text-foreground">Google has no "request indexing" button for ordinary pages that a tool can press</b>:
		for Google, keep your sitemap current (below), then watch whether each page got indexed in the table at the bottom. Google's Indexing API exists, but Google documents it for <b>job-posting and livestream pages only</b>, so every other page is refused, not sent.
		A channel saying <i>accepted</i> means it received the URL, not that the page is indexed.</p>
	<p><b class="text-foreground">The queue.</b> URLs that do not fit a channel's daily limit, or that you chose to spread over several days, wait in the queue and go automatically (every 15 minutes the server looks; the app must be running). Anything still unsent 7 days after it was due is dropped, and the log says so. The Google inspection limit is the figure Google documents as I understand it: verify it if it matters to you.</p>
	<p><b class="text-foreground">After sending.</b> Each accepted URL is checked with Google again at day {data.recheckDays.join(', ')} automatically (and sits on the indexing monitor's watch list until then). "Not indexed" soon after sending is normal: Google decides on its own time, and the reason (such as "Crawled – currently not indexed") shows in the table at the bottom once it is inspected.</p>
</PageHeader>
{#if verdict}<Verdict tone={verdict.tone} text={verdict.text} detail={verdict.detail} />{/if}

<!-- At a glance: what happened to what was sent, what is waiting, and which channels can take URLs. -->
<div class="stagger snap-row mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
	<a href="#results" class="card p-4 transition-colors hover:bg-accent/30 sm:col-span-2">
		<div class="mb-2 flex items-baseline gap-2"><span class="text-sm font-medium">Submitted URLs</span><span class="tnum text-xs text-muted-foreground">{data.submissions.length} · what Google says</span>{#if stillNot}<span class="ml-auto text-xs font-medium text-bad">{stillNot} still not indexed</span>{/if}</div>
		{#if data.submissions.length}
			<SegBar tall={false} title="Submitted URLs by Google state" format={(v) => `${v} URL${v === 1 ? '' : 's'}`} parts={[{ label: 'Indexed', value: states.indexed, color: 'var(--good)' }, { label: 'Not indexed yet', value: states.notIndexed, color: 'var(--warn)' }, { label: 'Still not indexed', value: states.still, color: 'var(--bad)' }, { label: 'Other state', value: states.waiting, color: 'var(--ord-3)' }, { label: 'Not inspected yet', value: states.none, color: 'var(--muted-foreground)' }].filter((p) => p.value)} />
		{:else}<div class="h-2 rounded-full bg-muted" aria-hidden="true"></div><p class="mt-2 text-xs text-muted-foreground">Nothing submitted yet.</p>{/if}
	</a>
	<a href="#limits" class="card relative flex flex-col p-4 transition-colors hover:bg-accent/30">
		<span class="text-sm font-medium">Queue</span>
		<span class="tnum mt-1 text-2xl font-semibold tracking-tight"><CountUp value={q.queue.total} format={fmtInt} /></span>
		<span class="text-xs text-muted-foreground">{#if !q.queue.total}nothing waiting{:else if q.queue.releasableNow}{q.queue.releasableNow} go at the next run{:else if q.queue.nextReleaseAt}next release {until(q.queue.nextReleaseAt)}{:else}waiting to be sent{/if}</span>
	</a>
	<section class="card p-4" aria-labelledby="ready-h">
		<h2 id="ready-h" class="mb-2 text-sm font-medium">Channels</h2>
		<ul class="space-y-1.5 text-xs">
			{#each ready as c (c.label)}
				<li class="flex items-center gap-2 {c.on ? '' : 'text-muted-foreground'}">{#if c.on}<Check class="size-3.5 shrink-0 text-good" aria-label="ready" />{:else}<X class="size-3.5 shrink-0" aria-label="not ready" />{/if}<span class="font-medium">{c.label}</span>{#if c.href && !c.on}<a class="ml-auto text-warn underline" href={c.href}>{c.note}</a>{:else}<span class="ml-auto">{c.note}</span>{/if}</li>
			{/each}
		</ul>
	</section>
</div>

{#if form?.ok}<p class="mb-3 text-sm text-good">{form.ok}</p>{/if}{#if form?.error}<p class="mb-3 text-sm text-bad">{form.error}</p>{/if}

<div class="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
<section class="card min-w-0 p-4 lg:col-span-2">
	<form method="POST" action="?/submit" use:enhance={run}>
	<div class={stepState(count > 0, true)}>
		<span class="step-n" aria-hidden="true">{#if count > 0}<Check class="size-3.5" />{:else}1{/if}</span>
		<h3 class="mb-2 font-medium">URLs <span class="font-normal text-muted-foreground">{count ? `· ${count} ready` : '· paste them or pick a preset'}</span></h3>
		<textarea class="input h-20 w-full" name="urls" bind:value={urls} aria-label="Full URLs of this site" placeholder="Full URLs of this site, one per line (up to {data.maxUrls})"></textarea>
		<div class="mt-2 flex flex-wrap gap-2">
			<button class="btn btn-sm" formaction="?/preset" name="preset" value="new" formnovalidate disabled={busy || !data.presets.new} title="Sitemap URLs whose date is in the last 7 days">New pages ({data.presets.new})</button>
			<button class="btn btn-sm" formaction="?/preset" name="preset" value="never_shown" formnovalidate disabled={busy || !data.presets.never_shown} title="In a sitemap but never shown in search in 90 days: where indexing problems hide">Never shown ({data.presets.never_shown})</button>
			<button class="btn btn-sm" formaction="?/preset" name="preset" value="removed" formnovalidate disabled={busy || !data.presets.removed} title="Pages the indexing monitor saw return 404">Removed pages ({data.presets.removed})</button>
		</div>
	</div>
	<div class={stepState(count > 0 && anyChannel, count > 0)}>
		<span class="step-n" aria-hidden="true">{#if count > 0 && anyChannel}<Check class="size-3.5" />{:else}2{/if}</span>
		<h3 class="mb-2 font-medium">Where to send them</h3>
		{#if !Object.values(canSend).some(Boolean)}<p class="mb-2 text-xs text-warn">No channel can take URLs yet: set one up with the links below, then come back.</p>{/if}
		<div class="space-y-2 text-sm">
			<label class="flex items-start gap-2"><input type="checkbox" name="channel" value="indexnow" bind:checked={channels.indexnow} disabled={!canSend.indexnow} class="mt-1" />
				<span><b>IndexNow</b> <span class="text-xs text-muted-foreground">Bing, Yandex, Naver, Seznam, Yep. Not Google.</span>
					{#if !data.channels.indexnow.hasKey}<span class="ml-1 text-xs text-warn">no key yet: <a class="underline" href="indexnow">set it up</a></span>
					{:else if !data.channels.indexnow.verifiedHosts}<span class="ml-1 text-xs text-warn">key file not verified yet: <a class="underline" href="indexnow">verify</a></span>
					{:else}<span class="ml-1"><StatusPill tone="good">ready · {data.channels.indexnow.verifiedHosts} verified host{data.channels.indexnow.verifiedHosts === 1 ? '' : 's'}</StatusPill></span>{/if}</span></label>
			<label class="flex items-start gap-2"><input type="checkbox" name="channel" value="bing" bind:checked={channels.bing} disabled={!canSend.bing} class="mt-1" />
				<span><b>Bing URL submission</b> <span class="text-xs text-muted-foreground">Bing's own API, up to 500 URLs a call within its daily allowance.</span>
					{#if data.channels.bing.linked}<span class="ml-1"><StatusPill tone="good">Bing linked</StatusPill></span>{:else}<span class="ml-1 text-xs text-warn">Bing not linked: <a class="underline" href="/connect">connect it</a></span>{/if}</span></label>
			<label class="flex items-start gap-2"><input type="checkbox" name="channel" value="google_indexing_api" bind:checked={channels.google_indexing_api} disabled={!canSend.google_indexing_api} class="mt-1" />
				<span><b>Google Indexing API</b> <span class="text-xs text-muted-foreground">JobPosting or livestream pages only.</span>
					{#if data.channels.googleIndexing.enabled}<span class="ml-1 text-xs text-good">on ({data.channels.googleIndexing.cap - data.channels.googleIndexing.used} of {data.channels.googleIndexing.cap} left today)</span>
					{:else}<span class="ml-1 text-xs text-muted-foreground">off on this server</span>{/if}
					<details class="text-xs text-muted-foreground"><summary class="cursor-pointer select-none">Details</summary>Only pages with JobPosting or livestream (BroadcastEvent) structured data; the page is read first and any other page is refused.{#if !data.channels.googleIndexing.enabled} Set <code>GOOGLE_INCLUDE_INDEXING=1</code> and reconnect Google to use it for those pages.{/if}</details></span></label>
		</div>
	</div>
	<div class={stepState(!!form?.report, count > 0 && anyChannel)}>
		<span class="step-n" aria-hidden="true">{#if form?.report}<Check class="size-3.5" />{:else}3{/if}</span>
		<h3 class="mb-2 font-medium">Send</h3>
		<div class="flex flex-wrap items-center gap-3">
			<button class="btn btn-primary" disabled={busy || !count}><Send class="size-3.5" />{busy ? 'Working…' : `Submit ${count || ''} URL${count === 1 ? '' : 's'}`}</button>
			<label class="flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" name="dry" /> dry run (show what would happen, send nothing)</label>
			<label class="flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" name="force" /> IndexNow: even if sent in the last 24 hours</label>
		</div>
		<div class="mt-2 flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
			<label class="flex items-center gap-1.5">Spread over <input class="input !h-7 w-16" type="number" name="drip" min="1" max={data.maxDrip} value="1" aria-label="Days to spread the list over" /> day(s) <span>(1 = all now; otherwise an even share goes each day)</span></label>
			<label class="flex items-center gap-1.5"><input type="checkbox" name="queue" checked /> queue what does not fit today's limits and send it on the following days</label>
		</div>
	</div>
	</form>

	{#if form?.report}
		{@const r = form.report}
		<div class="mt-4 border-t pt-3 text-sm" style="border-color:var(--border)">
			<h3 class="mb-1 font-medium">{r.dryRun ? 'Dry run: nothing was sent' : 'Result'} · {r.urls.length} URL{r.urls.length === 1 ? '' : 's'}</h3>
			<ul class="space-y-1.5">
				{#each r.channels as c}
					<li>
						<b>{LABEL[c.channel]}:</b>
						{#if !c.available}<span class="text-warn">not used: {c.reason}</span>
						{:else if r.dryRun}would take {c.attempted}
						{:else}<span class={c.accepted ? 'text-good' : 'text-bad'}>{c.accepted} of {c.attempted} accepted</span>{/if}
						{#if c.available && c.queued}<span class="text-xs text-muted-foreground"> · {c.queued} {r.dryRun ? 'would be ' : ''}queued for later</span>{/if}
						{#each c.skipped as s}<span class="text-xs text-muted-foreground"> · {s.count} skipped: {s.reason}</span>{/each}
						{#if c.error}<span class="text-xs text-bad"> · {c.error}</span>{/if}
						{#each c.notes as n}<div class="text-xs text-muted-foreground">{n}</div>{/each}
					</li>
				{/each}
			</ul>
			{#if r.rejected.length}<p class="mt-2 text-xs text-warn">{r.rejected.length} not used: {r.rejected.slice(0, 3).map((x: { url: string; reason: string }) => `${x.url} (${x.reason})`).join('; ')}{r.rejected.length > 3 ? '…' : ''}</p>{/if}
			{#if !r.dryRun && r.watching}<p class="mt-2 text-xs text-muted-foreground">{r.watching} URL{r.watching === 1 ? '' : 's'} added to the indexing monitor's watch list: it checks them first on its next run (or press <i>Check now</i> below).</p>{/if}
		</div>
	{/if}
</section>

<div class="flex min-w-0 flex-col gap-4">
<section class="card scroll-mt-20 p-4" id="limits">
	<div class="mb-2 flex items-center gap-3">
		<h2 class="font-medium">Limits and queue</h2>
		{#if q.bing.linked}<form method="POST" action="?/refreshQuota" use:enhance={run} class="ml-auto"><button class="btn btn-sm" disabled={busy} title="Ask Bing now how many URLs it still takes (read-only)">Refresh Bing's figure</button></form>{/if}
	</div>
	<ul class="space-y-3 text-sm">
		<li><div class="flex items-baseline gap-2"><span class="text-xs text-muted-foreground">IndexNow, last 24 h</span><span class="tnum ml-auto font-medium">{q.indexnow.used24h.toLocaleString('en-US')} <span class="text-xs font-normal text-muted-foreground">of {q.indexnow.cap.toLocaleString('en-US')}</span></span></div>
			<div class="mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true"><div class="h-full rounded-full" style="width:{mi.w}%; background:{mi.color}"></div></div>
			<div class="mt-0.5 text-[11px] {q.indexnow.pausedUntil ? 'text-warn' : q.indexnow.ready ? 'text-good' : 'text-muted-foreground'}">{q.indexnow.pausedUntil ? 'paused: the engines asked us to slow down' : q.indexnow.ready ? 'ready' : 'not set up'}</div></li>
		<li><div class="flex items-baseline gap-2"><span class="text-xs text-muted-foreground">Bing, still allowed</span>
			{#if !q.bing.linked}<span class="ml-auto text-xs text-muted-foreground">Bing not linked</span>
			{:else if q.bing.checkedAt == null}<span class="ml-auto text-xs text-muted-foreground">not read yet: refresh, or send once</span>
			{:else}<span class="tnum ml-auto font-medium">{q.bing.daily == null ? 'unknown' : q.bing.daily.toLocaleString('en-US')} <span class="text-xs font-normal text-muted-foreground">today</span></span>{/if}</div>
			{#if q.bing.linked && q.bing.checkedAt != null}<div class="text-[11px] text-muted-foreground">{q.bing.monthly == null ? '' : q.bing.monthly.toLocaleString('en-US') + ' this month · '}read {ago(q.bing.checkedAt)}</div>{/if}</li>
		<li><div class="flex items-baseline gap-2"><span class="text-xs text-muted-foreground">Google Indexing API, today</span>
			{#if q.googleIndexingApi.enabled}<span class="tnum ml-auto font-medium">{q.googleIndexingApi.usedToday} <span class="text-xs font-normal text-muted-foreground">of {q.googleIndexingApi.cap}</span></span>{:else}<span class="ml-auto text-xs text-muted-foreground">off on this server</span>{/if}</div>
			{#if q.googleIndexingApi.enabled}<div class="mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true"><div class="h-full rounded-full" style="width:{mg.w}%; background:{mg.color}"></div></div><div class="mt-0.5 text-[11px] text-muted-foreground">job and livestream pages only</div>{/if}</li>
		<li><div class="flex items-baseline gap-2"><span class="text-xs text-muted-foreground">URL Inspection, today (UTC)</span><span class="tnum ml-auto font-medium">{q.urlInspection.storedToday.toLocaleString('en-US')} <span class="text-xs font-normal text-muted-foreground">of ≈ {q.urlInspection.approxDailyLimit.toLocaleString('en-US')}</span></span></div>
			<div class="mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true"><div class="h-full rounded-full" style="width:{mu.w}%; background:{mu.color}"></div></div>
			<div class="mt-0.5 text-[11px] text-muted-foreground" title="Google URL Inspection, shared by this page, the monitor and re-checks">shared by this page, the monitor ({q.urlInspection.monitorPerRun} a run) and re-checks ({q.urlInspection.rechecksPerRun} a run)</div></li>
	</ul>
	<div class="mt-3 flex flex-wrap items-center gap-3 border-t pt-3 text-sm" style="border-color:var(--border)">
		{#if q.queue.total}
			<span><b>{q.queue.total.toLocaleString('en-US')}</b> URL{q.queue.total === 1 ? '' : 's'} waiting to be sent{#each Object.entries(q.queue.byChannel) as [ch, n]}{#if n} · {LABEL[ch]} {n}{/if}{/each}.
				{#if q.queue.releasableNow}{q.queue.releasableNow} may go at the next run (every 15 minutes).{:else if q.queue.nextReleaseAt}Next release {until(q.queue.nextReleaseAt)}.{/if}</span>
			<form method="POST" action="?/clearQueue" use:enhance={run} class="ml-auto"><button class="btn btn-sm" disabled={busy || data.readOnly}>Clear the queue</button></form>
		{:else}<span class="text-muted-foreground">Nothing is waiting in the queue.</span>{/if}
	</div>
	<p class="mt-2 text-xs text-muted-foreground">Over-limit or spread-out URLs wait here and go automatically.</p>
</section>

<section class="card p-4">
	<h2 class="mb-1 font-medium">Sitemaps (Google)</h2>
	<p class="mb-2 text-xs text-muted-foreground">Google's real route for ordinary pages.</p>
	<details class="mb-2 text-xs text-muted-foreground"><summary class="cursor-pointer select-none">Why resubmitting does not hurry Google</summary><p class="mt-1">This is Google's real route for ordinary pages. Search Console reads a sitemap on its own schedule: submitting it again is allowed but does not make Google read it sooner. Check a sitemap first to see why it may be pending.</p></details>
	<form method="POST" use:enhance={run} class="flex flex-wrap items-center gap-2">
		<input class="input w-full min-w-0" name="feed" aria-label="Sitemap address" placeholder="https://example.com/sitemap.xml" />
		<button class="btn" formaction="?/sitemapCheck" disabled={busy}>Check</button>
		<button class="btn btn-primary" formaction="?/sitemapSubmit" disabled={busy || data.readOnly}>Submit sitemap</button>
		<button class="btn" formaction="?/sitemapResubmit" formnovalidate disabled={busy || data.readOnly} title="Submit again every sitemap Search Console already lists for this site">Resubmit all listed</button>
	</form>
	{#if form?.check}
		{@const c = form.check}
		<div class="mt-3 text-sm">
			<div class="text-xs text-muted-foreground"><span class="pii">{c.url}</span> · {c.reachable ? `HTTP ${c.status}` : 'not reachable'} · {c.kind} · {c.urls.toLocaleString('en-US')} URLs{c.googlePending ? ' · Google: pending' : ''}</div>
			<ul class="mt-1 list-disc pl-5 text-xs">{#each c.notes as n}<li class={n.level === 'bad' ? 'text-bad' : n.level === 'warn' ? 'text-warn' : 'text-muted-foreground'}>{n.text}</li>{/each}</ul>
		</div>
	{/if}
</section>
</div>
</div>

<section class="card scroll-mt-20 p-4" id="results">
	<div class="mb-2 flex flex-wrap items-center gap-3">
		<h2 class="font-medium">What happened to submitted URLs</h2>
		<a class="btn btn-sm ml-auto" href="submit/export" download title="The table below as a spreadsheet">Download CSV</a>
		<form method="POST" action="?/check" use:enhance={run}><button class="btn btn-sm" disabled={busy || data.readOnly} title="Re-inspect the watch list now (spends URL Inspection quota)">Check now</button></form>
	</div>
	{#if stillNot}<div class="mb-2 text-sm text-warn"><p><b>{stillNot}</b> URL{stillNot === 1 ? '' : 's'} still not indexed after {data.recheckDays[data.recheckDays.length - 1]} days. The coverage text below says why.</p>
		<details class="mt-1 text-xs text-muted-foreground"><summary class="cursor-pointer select-none">What do these mean?</summary><p class="mt-1 max-w-2xl">“Crawled – currently not indexed” usually means Google saw the page and did not think it worth keeping yet: improve the content and link to it from other pages. “Discovered – currently not indexed” means it knows the address but has not crawled it.</p></details></div>{/if}
	{#if !data.submissions.length}<p class="py-2 text-sm text-muted-foreground">Nothing submitted yet.</p>{:else}
	<ShowMore items={data.submissions} limit={10} noun="URLs">
	{#snippet children(rows)}
	<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr><th class="th">URL</th><th class="th">Sent</th><th class="th">Channels</th><th class="th">Google says</th><th class="th">Next check</th></tr></thead><tbody>
		{#each rows as s (s.url)}
			<tr>
				<td class="td pii max-w-80 truncate text-xs" title={s.url}>{s.url}</td>
				<td class="td whitespace-nowrap text-xs text-muted-foreground">{ago(s.submittedAt)}</td>
				<td class="td text-xs">{#each s.channels as c}<span class="mr-2 whitespace-nowrap {c.ok ? 'text-good' : 'text-bad'}" title={c.message}>{c.ok ? '✓' : '✕'} {LABEL[c.channel] ?? c.channel}</span>{/each}</td>
				<td class="td text-xs">
					{#if s.verdict === 'still_not_indexed'}<span class="chip mr-1 !border-[color:var(--bad)] text-bad">still not indexed</span>{:else if s.verdict === 'indexed'}<span class="chip mr-1 text-good">indexed</span>{/if}
					{#if !s.google}<span class="text-muted-foreground">not inspected yet</span>
					{:else}<span class={s.google.state === 'indexed' ? 'text-good' : s.google.state === 'not_indexed' ? 'text-warn' : 'text-muted-foreground'}>{stateText[s.google.state as keyof typeof stateText]}</span>{#if s.google.coverage}<span class="text-muted-foreground"> · {s.google.coverage}</span>{/if}
						<span class="text-muted-foreground"> · checked {ago(s.google.checkedAt)}{s.google.checkedAfterSubmit ? '' : ' (before this submission)'}</span>{/if}
				</td>
				<td class="td whitespace-nowrap text-xs text-muted-foreground">{s.nextCheckAt ? (s.nextCheckAt <= Date.now() ? 'due' : until(s.nextCheckAt)) : s.verdict === 'indexed' ? 'done' : 'none left'}</td>
			</tr>
		{:else}<tr><td class="td text-muted-foreground" colspan="5">Nothing submitted yet.</td></tr>{/each}
	</tbody></table></div>
	{/snippet}
	</ShowMore>
	{/if}
	<p class="mt-2 text-xs text-muted-foreground">Each accepted URL is re-checked with Google at day {data.recheckDays.join(', ')}.</p>
</section>
