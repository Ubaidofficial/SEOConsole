<script lang="ts">
	import Explainer from '$lib/components/Explainer.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import { CalendarClock, ExternalLink, Copy, ScanSearch } from '@lucide/svelte';
	import { page } from '$app/state';
	import ShowMore from '$lib/components/ShowMore.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { ago } from '$lib/format';
	let { data, form } = $props();
	let busy = $state(false);
	// One-at-a-time mode: shows only the first unanswered row. Recording or skipping it reloads the list, so the next one takes its place.
	let focus = $state(false);
	let total = $state(0);
	const start = () => { total = q.pending.length; focus = true; };
	const q = $derived(data.queue);
	const run = () => {
		busy = true;
		return async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) => {
			await update({ reset: false });
			await invalidateAll();
			busy = false;
		};
	};
	const until = (t: number) => {
		const h = Math.round((t - Date.now()) / 3600_000);
		return h < 1 ? 'within the hour' : h < 48 ? `in ${h} h` : `in ${Math.round(h / 24)} days`;
	};
	const copy = (u: string) => navigator.clipboard?.writeText(u).then(() => toast.success('URL copied'), () => toast.error('Could not copy'));
	const stateText = { indexed: 'indexed', not_indexed: 'not indexed', unknown: 'unknown' } as const;
	const TIER = ['', 'new or changed', 'pinned', 'never shown', 'sent, not indexed'];
	const TIER_COLOR = ['var(--muted-foreground)', 'var(--chart-1)', 'var(--violet)', 'var(--chart-3)', 'var(--warn)'];
	const tierCount = (t: number) => q.pending.filter((i) => i.tier === t).length;
	const verdictCount = (v: string | null) => q.recent.filter((r) => r.verdict === v || (v === 'waiting' && r.verdict !== 'indexed' && r.verdict !== 'still_not_indexed')).length;
	const short = (u: string) => u.replace(/^https?:\/\/(www\.)?/, '');
	const fixFirst = $derived(q.problems.length ? `${q.problems.length} other page${q.problems.length === 1 ? '' : 's'} need fixing first: asking would not help.` : '');
</script>

<PageHeader tab="/request" title="Request indexing" lead="Search Console's Request Indexing button has no API, so no tool can press it. This page prepares the list and tracks the result.">
	{#snippet meta()}<StatusPill tone={data.auto ? 'good' : 'muted'}>{data.auto ? 'Daily list: on' : 'Daily list: off'}</StatusPill><StatusPill tone={q.budget.left === 0 ? 'warn' : 'info'}>{q.budget.left} of about {q.budget.perDay} left today</StatusPill>{/snippet}
	{#snippet actions()}<form method="POST" action="?/auto" use:enhance><input type="hidden" name="on" value={data.auto ? '0' : '1'} /><button class="btn btn-sm"><CalendarClock class="size-3.5" />{data.auto ? 'Switch off' : 'Build it every morning'}</button></form>{/snippet}
	<p>Search Console's <b class="text-foreground">Request Indexing</b> button is the one official way to ask Google to look at a page soon, and it has <b class="text-foreground">no API</b>, so no tool can press it for you. What this page does is the slow part: it picks the few pages worth asking about,
		skips what Google already has, sets aside pages where asking is pointless, links you straight to each, and keeps track of what you asked and whether it worked. It asks Google about the candidates first, which uses URL Inspection quota.</p>
	<p>The daily list is built for you each morning (it spends URL Inspection quota){data.webhookSet ? ' and posted to your webhook when pages are ready' : '; set DIGEST_WEBHOOK_URL to also get a message'}. It never presses the button for you.</p>
</PageHeader>
<!-- The opening sentence: what to do today, from the list, the allowance and the pages set aside. -->
{#if q.pending.length && q.budget.left === 0}
	<Verdict tone="warn" text="Today's allowance is used up: {q.pending.length} page{q.pending.length === 1 ? ' waits' : 's wait'}{q.budget.nextSlotAt ? `, next slot ${until(q.budget.nextSlotAt)}` : ''}." detail={fixFirst} />
{:else if q.pending.length}
	<Verdict tone={q.problems.length ? 'warn' : 'info'} detail={fixFirst}>{q.pending.length} page{q.pending.length === 1 ? ' is' : 's are'} worth requesting today; start with <span class="pii">{short(q.pending[0].url)}</span>.</Verdict>
{:else if q.builtAt}
	<Verdict tone={q.problems.length ? 'warn' : 'good'} text="Nothing is worth requesting right now." detail={fixFirst} />
{/if}

<!-- At a glance: today's allowance, what is on the list, and how earlier requests turned out. -->
<div class="stagger snap-row mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
	<section class="card flex items-center gap-4 p-4" aria-labelledby="budget-h">
		<ScoreRing value={q.budget.left} max={Math.max(1, q.budget.perDay)} size={72} color={q.budget.left === 0 ? 'var(--warn)' : 'var(--good)'} label={String(q.budget.left)} sub="left" title="{q.budget.left} of about {q.budget.perDay} requests left today" />
		<div class="min-w-0 text-sm">
			<h3 id="budget-h" class="font-medium">Today's allowance</h3>
			<p class="tnum mt-0.5 text-xs text-muted-foreground"><b class="text-foreground">{q.budget.usedLast24h}</b> asked in the last 24 hours of about <b class="text-foreground">{q.budget.perDay}</b> a day.</p>
			{#if q.budget.left === 0}<p class="mt-1 text-xs text-warn">Allowance used up{q.budget.nextSlotAt ? `: next slot ${until(q.budget.nextSlotAt)}` : ''}.</p>{/if}
			<p class="mt-1 text-[11px] text-muted-foreground"><span title="Google does not publish its limit. Third-party sources say about 10 to 12 a day, which is unverified. Change it with REQUEST_INDEXING_PER_DAY.">(Google does not publish its limit)</span></p>
		</div>
	</section>
	<section class="card p-4" aria-labelledby="list-h">
		<h3 id="list-h" class="text-sm font-medium">On today's list <span class="tnum font-normal text-muted-foreground">· {q.pending.length}</span>{#if q.problems.length}<span class="ml-2 text-xs font-normal text-warn">{q.problems.length} to fix first</span>{/if}</h3>
		{#if q.pending.length}
			<div class="mt-2"><SegBar tall={false} title="Today's list by reason" parts={[1, 2, 3, 4].map((t) => ({ label: TIER[t], value: tierCount(t), color: TIER_COLOR[t] })).filter((p) => p.value > 0).concat(tierCount(0) ? [{ label: 'added by you', value: tierCount(0), color: TIER_COLOR[0] }] : [])} /></div>
		{:else}<p class="mt-2 text-xs text-muted-foreground">{q.builtAt ? 'Nothing worth asking about right now.' : 'No list yet.'}</p>{/if}
	</section>
	<section class="card p-4 sm:col-span-2 lg:col-span-1" aria-labelledby="res-h">
		<h3 id="res-h" class="text-sm font-medium">Asked in the last {data.cooldownDays} days <span class="tnum font-normal text-muted-foreground">· {q.recent.length}</span></h3>
		{#if q.recent.length}
			<div class="mt-2"><SegBar tall={false} title="Results of earlier requests" parts={[{ label: 'Indexed', value: verdictCount('indexed'), color: 'var(--good)' }, { label: 'Waiting', value: verdictCount('waiting'), color: 'var(--muted-foreground)' }, { label: 'Still not indexed', value: verdictCount('still_not_indexed'), color: 'var(--bad)' }]} /></div>
		{:else}<p class="mt-2 text-xs text-muted-foreground">Nothing recorded yet.</p>{/if}
	</section>
</div>

{#if form?.ok}<p class="mb-3 text-sm text-good">{form.ok}</p>{/if}{#if form?.error}<p class="mb-3 text-sm text-bad">{form.error}</p>{/if}

<section class="card mb-4 overflow-hidden">
	<div class="flex flex-wrap items-center gap-3 px-4 py-3">
		<h3 class="flex items-center gap-2 font-medium"><span class="step-n !static {q.pending.length ? 'border-primary !bg-primary !text-primary-foreground' : ''}" aria-hidden="true">1</span>Today's list</h3>
		{#if q.builtAt}<span class="text-xs text-muted-foreground">built {ago(q.builtAt)}</span>{/if}
		{#if q.pending.length && !focus}<button class="btn btn-sm" type="button" onclick={start}>Go through them one by one</button>{/if}
		<form method="POST" action="?/build" use:enhance={run} class="ml-auto"><button class="btn btn-primary btn-sm" disabled={busy || q.budget.left === 0}>{busy ? 'Asking Google…' : q.pending.length ? 'Rebuild the list' : 'Build today\'s list'}</button></form>
	</div>
	{#if q.pending.length && focus}
		{@const it = q.pending[0]}
		<div class="mx-4 mb-4 rounded border p-4" style="border-color:var(--border)">
			<div class="mb-2 flex items-center gap-2 text-xs"><span class="chip chip-on tnum">{Math.max(1, total - q.pending.length + 1)} of {total}</span><span class="chip">{TIER[it.tier]}</span>
				{#if it.state}<span class="chip {it.state === 'indexed' ? 'text-good' : it.state === 'not_indexed' ? 'text-warn' : ''}">Google: {stateText[it.state]}</span>{/if}
				<button class="btn btn-ghost btn-xs ml-auto" type="button" onclick={() => (focus = false)}>Show the whole list</button></div>
			<div class="pii break-all text-base font-medium">{it.url}</div>
			<p class="mt-1 text-xs text-muted-foreground">{it.reason}</p>
			<ol class="mt-3 list-decimal space-y-2 pl-5 text-sm">
				<li>{#if it.link}<a class="btn btn-sm btn-primary" href={it.link} target="_blank" rel="noreferrer noopener">Open in Search Console ↗</a>{:else}<a class="btn btn-sm" href="https://search.google.com/search-console" target="_blank" rel="noreferrer noopener">Open Search Console ↗</a> <button class="btn btn-sm" type="button" onclick={() => copy(it.url)}>Copy URL</button> <span class="text-xs text-muted-foreground">then paste it into the inspection bar</span>{/if}</li>
				<li>Press <b>Request indexing</b> there (Google may run a live test first).</li>
				<li>Come back and press <b>Done, next</b>. Only press it after you really requested it: it starts the day 1, 3 and 5 checks.</li>
			</ol>
			<div class="mt-3 flex flex-wrap gap-2">
				<form method="POST" action="?/requested" use:enhance={run}><input type="hidden" name="url" value={it.url} /><button class="btn btn-primary" disabled={busy}>Done, next →</button></form>
				<form method="POST" action="?/dismiss" use:enhance={run}><input type="hidden" name="url" value={it.url} /><button class="btn" disabled={busy} title="Hide it for 30 days">Skip, next</button></form>
			</div>
		</div>
	{:else if q.pending.length}
		<ol class="divide-y border-t">
			{#each q.pending as it, i (it.url)}
				<li class="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5">
					<span class="tnum grid size-5 shrink-0 place-items-center rounded-full bg-muted text-xs font-semibold">{i + 1}</span>
					<div class="min-w-0 flex-1 basis-64">
						<div class="flex min-w-0 items-center gap-2">
							<span class="size-2 shrink-0 rounded-full" style="background:{TIER_COLOR[it.tier] ?? TIER_COLOR[0]}" aria-hidden="true"></span>
							<span class="pii truncate text-sm font-medium" title={it.url}>{short(it.url)}</span>
						</div>
						<div class="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
							<span class="font-medium">{TIER[it.tier]}</span>
							{#if it.state}<span class={it.state === 'indexed' ? 'text-good' : it.state === 'not_indexed' ? 'text-warn' : ''}>· Google: {stateText[it.state]}</span>{/if}
							<span class="line-clamp-2 min-w-0 basis-full sm:basis-auto sm:flex-1 sm:truncate" title={it.reason}>{it.reason}</span>
						</div>
					</div>
					<div class="flex flex-wrap items-center gap-1.5">
						{#if it.link}<a class="btn btn-xs btn-primary" href={it.link} target="_blank" rel="noreferrer noopener"><ExternalLink class="size-3" />Open in Search Console</a>
						{:else}<a class="btn btn-xs" href="https://search.google.com/search-console" target="_blank" rel="noreferrer noopener" title="Paste the URL into the inspection bar at the top"><ExternalLink class="size-3" />Open Search Console</a>{/if}
						<button class="btn btn-xs" type="button" onclick={() => copy(it.url)} title="Copy URL" aria-label="Copy URL"><Copy class="size-3" /></button>
						<form method="POST" action="?/requested" use:enhance={run}><input type="hidden" name="url" value={it.url} /><button class="btn btn-xs" disabled={busy} title="After you pressed Request Indexing there">I requested it</button></form>
						<form method="POST" action="?/dismiss" use:enhance={run}><input type="hidden" name="url" value={it.url} /><button class="btn btn-xs btn-ghost" disabled={busy} title="Hide it for 30 days">Skip</button></form>
					</div>
				</li>
			{/each}
		</ol>
		<div class="border-t px-4 pt-3 pb-1">
			<Explainer lead="Open each link, press Request indexing there, then mark it done.">
	<p>In Search Console the inspection of that URL opens: press <b>Request indexing</b> there (Google may run a live test first), then come back and press <i>I requested it</i> so the result is tracked. Pressing the button does not guarantee indexing: Google still decides.</p>
</Explainer>
		</div>
	{:else}
		<p class="px-4 pb-4 text-sm text-muted-foreground">{q.builtAt ? 'Nothing is worth asking about right now: what Google has not indexed is blocked or already requested, or everything is indexed.' : 'No list yet. Build it to ask Google about your best candidates.'}</p>
	{/if}
</section>

<div class="grid grid-cols-1 gap-4 {q.problems.length ? 'lg:grid-cols-2' : ''}">
	{#if q.problems.length}
		<section class="card min-w-0 p-4">
			<h3 class="mb-1 flex items-center gap-2 font-medium"><span class="step-n !static !border-[color:var(--warn)] !text-warn" aria-hidden="true">!</span>Fix these first ({q.problems.length})</h3>
			<p class="mb-2 text-xs text-muted-foreground">Asking Google about these would not help: something stops them being indexed.</p>
			<ShowMore items={q.problems} limit={5} noun="URLs">
				{#snippet children(rows)}
					<ul class="divide-y text-sm">{#each rows as it (it.url)}<li class="flex items-center gap-2 py-1.5"><div class="min-w-0 flex-1"><span class="pii block truncate font-medium" title={it.url}>{short(it.url)}</span><div class="text-xs text-warn">{it.reason}</div></div>
						<a class="btn btn-ghost btn-xs shrink-0" href="/sites/{page.params.id}/inspect?url={encodeURIComponent(it.url)}" title="Ask Google what it sees on this page now"><ScanSearch class="size-3" /><span class="hidden sm:inline">Inspect</span></a>
						<a class="btn btn-ghost btn-xs shrink-0 !px-1.5" href={it.url} target="_blank" rel="noreferrer noopener" aria-label="Open the page"><ExternalLink class="size-3" /></a></li>{/each}</ul>
				{/snippet}
			</ShowMore>
		</section>
	{/if}

	<section class="card min-w-0 p-4">
		<h3 class="mb-2 flex items-center gap-2 font-medium"><span class="step-n !static" aria-hidden="true">2</span>Asked in the last {data.cooldownDays} days <span class="font-normal text-muted-foreground">· re-checked with Google</span></h3>
		<ShowMore items={q.recent} limit={8} noun="URLs">
		{#snippet children(rows)}
		<div class="overflow-x-auto"><table class="w-full text-sm"><thead><tr><th class="th">URL</th><th class="th">Asked</th><th class="th">Result</th><th class="th">Next check</th></tr></thead><tbody>
			{#each rows as r (r.url)}
				<tr><td class="td pii max-w-72 truncate !py-1.5 text-xs" title={r.url}>{short(r.url)}</td><td class="td whitespace-nowrap !py-1.5 text-xs text-muted-foreground">{r.actedAt ? ago(r.actedAt) : ''}</td>
					<td class="td !py-1.5 text-xs">{#if r.verdict === 'indexed'}<span class="text-good">indexed</span>{:else if r.verdict === 'still_not_indexed'}<span class="text-bad">still not indexed after {r.daysSince} days</span>{:else}<span class="text-muted-foreground">waiting</span>{/if}</td>
					<td class="td whitespace-nowrap !py-1.5 text-xs text-muted-foreground">{r.nextCheckAt ? (r.nextCheckAt <= Date.now() ? 'due' : until(r.nextCheckAt)) : r.verdict === 'indexed' ? 'done' : 'none left'}</td></tr>
			{:else}<tr><td class="td text-muted-foreground" colspan="4">Nothing recorded yet.</td></tr>{/each}
		</tbody></table></div>
		{/snippet}
		</ShowMore>
		<div class="mt-3"></div>
		<Explainer lead="Each request is re-checked with Google at day 1, 3 and 5.">
	<p>Each request is checked with Google again at day 1, 3 and 5 (see also the Submit tab). A URL you asked about stays off the list for {data.cooldownDays} days, so you are not asked to repeat it.</p>
</Explainer>
	</section>
</div>
