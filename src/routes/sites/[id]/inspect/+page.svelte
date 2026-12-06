<script lang="ts">
	import { flip } from 'svelte/animate';
	import { fade } from 'svelte/transition';
	import { ms } from '$lib/motion';
	import { privacy } from '$lib/privacy.svelte';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { LoaderCircle, ScanSearch, ListOrdered, Send, ListPlus, SquareCheck, Square } from '@lucide/svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import BarList from '$lib/components/viz/BarList.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import { ago, shortUrl } from '$lib/format';
	let { data, form } = $props();
	/** Pages handed over from another tab (?url=…&url=…), filled in ready to inspect. */
	const prefill = page.url.searchParams.getAll('url').slice(0, 20).join('\n');
	let busy = $state(false);
	/** which of the ticked-URL buttons is running, so it cannot be pressed twice and shows it is working */
	let sending = $state<string | null>(null);
	let resultEl = $state<HTMLElement>();
	let picked = $state<string[]>([]);
	let show = $state<'all' | 'pass' | 'not' | 'error'>('all');
	const notIndexed = $derived(data.results.filter((x) => !x.r.error && x.r.indexStatusResult?.verdict !== 'PASS').map((x) => x.url));
	const allShown = $derived(data.results.map((x) => x.url));
	const tone = (v?: string) => (v === 'PASS' ? 'good' : v === 'FAIL' ? 'bad' : v ? 'warn' : 'muted');
	/** Counts for the summary: indexed (PASS), not indexed (any other verdict), failed (FAIL), and lookups that errored. */
	const n = $derived.by(() => {
		const c = { pass: 0, neutral: 0, fail: 0, error: 0, mismatch: 0 };
		for (const { r } of data.results) {
			const s = r.indexStatusResult;
			if (r.error) c.error++;
			else if (s?.verdict === 'PASS') c.pass++;
			else if (s?.verdict === 'FAIL') c.fail++;
			else c.neutral++;
			if (!r.error && s?.googleCanonical && s?.userCanonical && s.googleCanonical !== s.userCanonical) c.mismatch++;
		}
		return c;
	});
	const coverage = $derived.by(() => {
		const m = new Map<string, number>();
		for (const { r } of data.results) if (!r.error) m.set(r.indexStatusResult?.coverageState ?? '–', (m.get(r.indexStatusResult?.coverageState ?? '–') ?? 0) + 1);
		return [...m].map(([label, value]) => ({ label, value }));
	});
	/** The opening sentence, from the verdict counts above: failures first, then other not-indexed verdicts, then lookups that errored. */
	const verdict = $derived.by(() => {
		const total = data.results.length;
		if (!total) return null;
		const not = n.neutral + n.fail;
		const err = n.error ? ` ${n.error} lookup${n.error === 1 ? '' : 's'} failed.` : '';
		if (not) return { tone: (n.fail ? 'bad' : 'warn') as 'bad' | 'warn', text: `${not} of ${total} inspected URLs are not indexed: tick them and add them to the Request list.${err}` };
		if (n.error) return { tone: 'warn' as const, text: `${n.pass} of ${total} inspected URLs are indexed;${err}` };
		return { tone: 'good' as const, text: `All ${total} inspected URLs are indexed.` };
	});
	const kindOf = (x: (typeof data.results)[number]) => (x.r.error ? 'error' : x.r.indexStatusResult?.verdict === 'PASS' ? 'pass' : 'not');
	const rows = $derived(show === 'all' ? data.results : data.results.filter((x) => kindOf(x) === show));
</script>

<PageHeader tab="/inspect" title="Inspect" lead="Look up Google's index status for specific URLs (URL Inspection).">
	<p>Uses the URL Inspection API (quota is per property, roughly 2,000 inspections per day — verify current limits in Google’s docs). Results are cached for 12 hours.</p>
</PageHeader>
{#if verdict}<Verdict tone={verdict.tone} text={verdict.text} detail={n.mismatch ? `${n.mismatch} canonical mismatch${n.mismatch === 1 ? '' : 'es'}: Google chose another URL.` : ''} />{/if}

<div class="mb-4 grid grid-cols-1 gap-3 {data.results.length ? 'md:grid-cols-2 xl:grid-cols-4' : ''}">
	<section class="card min-w-0 p-4 {data.results.length ? 'md:col-span-2' : ''}" aria-label="Inspect URLs">
		<form method="POST" action="?/inspect" use:enhance={() => { busy = true; return async ({ update }) => { await update(); busy = false; }; }}>
			<textarea class="input w-full font-mono text-xs {data.results.length ? 'h-16' : 'h-24'}" name="urls" aria-label="URLs to inspect, one per line" placeholder="One URL per line (max 20 per run)">{prefill}</textarea>
			<div class="mt-2 flex flex-wrap items-center gap-2">
				<button class="btn btn-primary btn-sm" disabled={busy}>{#if busy}<LoaderCircle class="size-3.5 animate-spin" />Inspecting…{:else}<ScanSearch class="size-3.5" />Inspect URLs{/if}</button>
				<button class="btn btn-sm" formaction="?/top" disabled={busy}><ListOrdered class="size-3.5" />Inspect top 10 pages</button>
				<label class="flex items-center gap-1 text-xs"><input type="checkbox" name="force" /> bypass 12h cache</label>
			</div>
		</form>
		{#if form?.error}<p class="mt-2 text-sm text-bad">{form.error}</p>{/if}
		{#if form && 'live' in form}<p class="mt-2 text-xs text-muted-foreground">{form.live} fetched from Google, {form.cached} from cache{form.failed ? `, ${form.failed} failed` : ''}{form.skipped ? `, ${form.skipped} not sent` : ''}{form.outside ? `, ${form.outside} outside the property (Google only inspects URLs inside it)` : ''}.{form.truncated ? ' Only the first 20 URLs were used.' : ''}</p>{#if form.stopped}<p class="mt-1 text-xs text-warn">{form.stopped}</p>{/if}{/if}
	</section>
	{#if data.results.length}
		<section class="card flex items-center gap-4 p-4" aria-labelledby="verdict-h">
			<ScoreRing value={n.pass} max={data.results.length} size={72} color="var(--good)" label="{Math.round((n.pass / data.results.length) * 100)}%" sub="pass" title="{n.pass} of {data.results.length} inspected URLs indexed" />
			<div class="min-w-0 flex-1">
				<h3 id="verdict-h" class="text-sm font-medium">Verdicts <span class="tnum font-normal text-muted-foreground">· {data.results.length}</span></h3>
				<div class="mt-2"><SegBar tall={false} title="Verdicts" parts={[{ label: 'Pass', value: n.pass, color: 'var(--good)' }, { label: 'Neutral', value: n.neutral, color: 'var(--warn)' }, { label: 'Fail', value: n.fail, color: 'var(--bad)' }, ...(n.error ? [{ label: 'Error', value: n.error, color: 'var(--muted-foreground)' }] : [])]} /></div>
				{#if n.mismatch}<div class="mt-1.5 text-xs text-warn">{n.mismatch} canonical mismatch{n.mismatch === 1 ? '' : 'es'}</div>{/if}
			</div>
		</section>
		<section class="card min-w-0 p-4" aria-labelledby="cov-h">
			<h3 id="cov-h" class="mb-2 text-sm font-medium">Coverage</h3>
			<BarList items={coverage} color="var(--muted-foreground)" limit={3} />
		</section>
	{/if}
</div>

<form method="POST" use:enhance={({ submitter, cancel }) => {
	if (sending) return cancel();
	sending = (submitter as HTMLButtonElement | null)?.value || 'submit';
	return async ({ update }) => {
		await update({ reset: false });
		sending = null;
		// the result is printed by the buttons that sent it; bring it into view if the list pushed it away
		resultEl?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
	};
}}>
<div class="mb-2 flex flex-wrap items-center gap-2 text-xs">
	{#if data.results.length}
		<div class="mr-1 flex flex-wrap gap-1.5" role="group" aria-label="Show">
			<button type="button" class="chip {show === 'all' ? 'chip-on' : ''}" aria-pressed={show === 'all'} onclick={() => (show = 'all')}>All <span class="tnum ml-1 opacity-70">{data.results.length}</span></button>
			<button type="button" class="chip {show === 'not' ? 'chip-on' : ''}" aria-pressed={show === 'not'} onclick={() => (show = show === 'not' ? 'all' : 'not')} disabled={!notIndexed.length}>Not indexed <span class="tnum ml-1 opacity-70">{notIndexed.length}</span></button>
			<button type="button" class="chip {show === 'pass' ? 'chip-on' : ''}" aria-pressed={show === 'pass'} onclick={() => (show = show === 'pass' ? 'all' : 'pass')} disabled={!n.pass}>Indexed <span class="tnum ml-1 opacity-70">{n.pass}</span></button>
			{#if n.error}<button type="button" class="chip {show === 'error' ? 'chip-on' : ''}" aria-pressed={show === 'error'} onclick={() => (show = show === 'error' ? 'all' : 'error')}>Errors <span class="tnum ml-1 opacity-70">{n.error}</span></button>{/if}
		</div>
	{/if}
	<span class="text-muted-foreground sm:ml-auto">With the ticked URLs{picked.length ? ` (${picked.length})` : ''}:</span>
	<button class="btn btn-sm" formaction="?/submitSelected" value="submit" disabled={!picked.length || !!sending} title="Send them to IndexNow, Bing and (for job and livestream pages) Google's Indexing API">{#if sending === 'submit'}<LoaderCircle class="size-3.5 animate-spin" />Submitting…{:else}<Send class="size-3.5" />Submit for indexing{/if}</button>
	<button class="btn btn-sm" formaction="?/addToRequests" value="request" disabled={!picked.length || !!sending} title="Put them on the Request indexing list, where you press Search Console's button">{#if sending === 'request'}<LoaderCircle class="size-3.5 animate-spin" />Adding…{:else}<ListPlus class="size-3.5" />Add to the Request list{/if}</button>
	<button class="btn btn-sm" type="button" onclick={() => (picked = [...notIndexed])} disabled={!notIndexed.length}><SquareCheck class="size-3.5" />Tick the not-indexed ({notIndexed.length})</button>
	<button class="btn btn-sm" type="button" onclick={() => (picked = picked.length ? [] : [...allShown])}>{#if picked.length}<Square class="size-3.5" />Untick all{:else}<SquareCheck class="size-3.5" />Tick all{/if}</button>
</div>
<div bind:this={resultEl} aria-live="polite">{#if form?.submitted}<p class="mb-2 rounded-lg border bg-card px-3 py-2 text-sm text-good">{form.submitted}</p>{/if}</div>
<ShowMore items={rows} limit={12} noun="URLs">
	{#snippet children(list)}
	<!-- ticked URLs that the filter or the fold hides still go with the form -->
	{#each picked.filter((u) => !list.some((x) => x.url === u)) as u (u)}<input type="hidden" name="url" value={u} />{/each}
	<div class="overflow-x-auto rounded-xl border bg-card shadow-xs">
		<table class="w-full text-sm">
			<thead><tr><th class="th relative w-px"><span class="sr-only">Pick</span></th><th class="th">URL</th><th class="th">Verdict</th><th class="th">Coverage</th><th class="th">Last crawl</th><th class="th">Canonical</th><th class="th">Checked</th></tr></thead>
			<tbody>
				{#each list as { url, at, r } (url)}
					{@const s = r.indexStatusResult}
					<tr animate:flip={{ duration: ms(240) }} in:fade={{ duration: ms(160) }}>
						<td class="td w-px !py-1.5"><input type="checkbox" name="url" value={url} bind:group={picked} aria-label="Pick {url}" /></td>
						<td class="td max-w-[26rem] truncate !py-1.5"><a class="pii hover:underline" href={url} target="_blank" rel="noreferrer noopener" title={privacy.on ? undefined : url}>{shortUrl(url)}</a></td>
						{#if r.error}
							<td class="td !py-1.5 text-bad" colspan="4">{r.error}</td>
						{:else}
							<td class="td !py-1.5"><StatusPill tone={tone(s?.verdict)}>{s?.verdict ?? '–'}</StatusPill></td>
							<td class="td !py-1.5 text-xs whitespace-nowrap">{s?.coverageState ?? '–'}</td>
							<td class="td tnum !py-1.5 text-xs whitespace-nowrap">{s?.lastCrawlTime?.slice(0, 10) ?? '–'}</td>
							<td class="td !py-1.5">
								{#if s?.googleCanonical && s?.userCanonical && s.googleCanonical !== s.userCanonical}<StatusPill tone="warn" title="Google chose {s.googleCanonical}">mismatch</StatusPill>{:else}<StatusPill tone="good">ok</StatusPill>{/if}
							</td>
						{/if}
						<td class="td !py-1.5 text-xs whitespace-nowrap text-muted-foreground">{ago(at)}</td>
					</tr>
				{:else}
					<tr><td class="td" colspan="7"><EmptyState compact icon={ScanSearch} title="Nothing inspected yet." text="Paste URLs above, or inspect your top 10 pages." /></td></tr>
				{/each}
			</tbody>
		</table>
	</div>
	{/snippet}
</ShowMore>
</form>
