<script lang="ts">
	import PageHeader from '$lib/components/PageHeader.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import { ChevronDown, FlaskConical, Plus, X } from '@lucide/svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import { enhance } from '$app/forms';
	import { busy } from '$lib/busy';
	import { ConfirmButton } from '$lib/components/ui/confirm';
	import LineChart from '$lib/components/LineChart.svelte';
	import { fmtInt, fmtPos } from '$lib/format';
	let { data, form } = $props();
	let kind = $state<'before_after' | 'split' | 'switch'>('before_after');
	let controlMode = $state<'matched' | 'rest' | 'named'>('matched');
	let metric = $state<'clicks' | 'ai_sessions'>('clicks');
	const kinds = { before_after: 'Before / after', split: 'Split (control pages)', switch: 'Redirect / URL switch' } as const;
	const pct = (v: number | null) => (v == null ? '–' : `${v >= 0 ? '+' : ''}${(v * 100).toFixed(1)}%`);
	const verdictText: Record<string, [string, string]> = {
		positive: ['Likely a real gain', 'text-good'],
		negative: ['Likely a real loss', 'text-bad'],
		inconclusive: ['No clear effect', 'text-muted-foreground'],
		'too-little-data': ['Not enough data yet', 'text-warn'],
		'estimate-only': ['Estimate only: no verdict', 'text-warn']
	};
	const aiVerdictText: Record<string, [string, string]> = { ...verdictText, 'too-little-ai-traffic': ['Too little AI traffic to tell', 'text-warn'] };
	const perDay = (v: number) => (v >= 10 ? String(Math.round(v)) : v.toFixed(1));
	/** The verdict as a pill on each test card, so the list reads at a glance (as SEOTesting's "Finished" and SEO Gets' "Change positive"). */
	const TONE: Record<string, 'good' | 'bad' | 'muted' | 'warn'> = { positive: 'good', negative: 'bad', inconclusive: 'muted', 'too-little-data': 'warn', 'estimate-only': 'warn', 'too-little-ai-traffic': 'warn' };
	const verdictOf = (t: (typeof data.tests)[number]) => (t.outcome ? (t.metric === 'ai_sessions' ? (t.outcome.ai?.verdict ?? 'too-little-data') : t.outcome.clicks.verdict) : null);
	const tally = $derived(data.tests.reduce((m, t) => { const v = verdictOf(t); if (v) m[v] = (m[v] ?? 0) + 1; return m; }, {} as Record<string, number>));
	const VCOLOR: Record<string, string> = { positive: 'var(--good)', negative: 'var(--bad)', inconclusive: 'var(--muted-foreground)', 'too-little-data': 'var(--warn)', 'estimate-only': 'var(--ord-3)', 'too-little-ai-traffic': 'var(--ord-4)' };
	/** The headline lift of a test: clicks, or AI sessions for an LLM test. */
	const liftOf = (t: (typeof data.tests)[number]) => (t.outcome ? (t.metric === 'ai_sessions' ? (t.outcome.ai?.sessions?.lift ?? null) : t.outcome.clicks.lift) : null);
	const evaluated = $derived(data.tests.filter((t) => t.outcome).length);
	const decided = $derived((tally.positive ?? 0) + (tally.negative ?? 0));
	const lifts = $derived(data.tests.map((t) => ({ t, lift: liftOf(t) })).filter((x): x is { t: (typeof data.tests)[number]; lift: number } => x.lift != null));
	const maxLift = $derived(Math.max(0.05, ...lifts.map((x) => Math.abs(x.lift))));
	/** The first test whose verdict is a likely real loss: the one to look at. */
	const loss = $derived(data.tests.find((t) => verdictOf(t) === 'negative') ?? null);
	let adding = $state(false);
	const showForm = $derived(adding || data.tests.length === 0);
</script>

<PageHeader tab="/tests" title="Tests" lead="Did a change move the pages it touched? Each test compares them with control pages over the same days.">
	{#snippet meta()}{#if data.tests.length}<span class="text-xs text-muted-foreground">{data.tests.length} test{data.tests.length === 1 ? '' : 's'}</span>{#each Object.entries(tally) as [v, n]}<StatusPill tone={TONE[v] ?? 'muted'}>{n} {aiVerdictText[v]?.[0].toLowerCase() ?? v}</StatusPill>{/each}{/if}{/snippet}
	{#snippet actions()}{#if data.tests.length}<button type="button" class="btn btn-primary btn-sm" aria-expanded={showForm} onclick={() => (adding = !adding)}>{#if adding}<X class="size-3.5" />Close{:else}<Plus class="size-3.5" />New test{/if}</button>{/if}{/snippet}
	<p>A test can be measured on search clicks, or on visits from AI assistants (an LLM test: ChatGPT, Perplexity, Gemini, Claude and Copilot sessions from GA4), for changes such as rewriting pages for AI answers or adding FAQs and schema. GA4 only sees assistants that send a referrer; visits from the rest land in Direct and are not counted.</p>
	<p>It is observational, not randomised: a significant result means “unlikely to be noise given the control”, not proof that the change caused it. Traffic drifts on its own, so the noise level is measured on this site's own earlier windows of the same length; that takes at least four windows of history before the change (112 days for 28-day windows, 56 for 14-day ones). With less, you get an estimate and no verdict. Real changes of around 40% are detectable on steady sites; on very drifty traffic only larger ones are.</p>
</PageHeader>

{#if evaluated}
	{#if loss}
		<Verdict tone="bad"><b class="tnum">{tally.negative}</b> test{tally.negative === 1 ? '' : 's'} show{tally.negative === 1 ? 's' : ''} a likely real loss; look at <a class="underline underline-offset-2" href="#test-{loss.id}">{loss.name}</a> first.</Verdict>
	{:else if tally.positive}
		<Verdict tone="good" text="{tally.positive} of {evaluated} tests show a likely real gain, and none a loss." />
	{:else}
		<Verdict tone="info" text="No test shows a clear gain or loss yet." />
	{/if}
{/if}

{#if data.tests.length}
	<!-- At a glance: how the tests came out, and each one's lift on one scale. -->
	<div class="stagger snap-row relative mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
		<section class="card flex items-center gap-4 p-4" aria-labelledby="t-sum-h">
			<ScoreRing value={decided} max={Math.max(1, evaluated)} size={72} color="var(--good)" label={String(data.tests.length)} sub="tests" title="{decided} of {evaluated} evaluated tests have a clear result" />
			<div class="min-w-0 text-sm">
				<h2 id="t-sum-h" class="font-medium">Results</h2>
				<div class="tnum mt-0.5 text-xs text-muted-foreground"><b class="text-good">{tally.positive ?? 0}</b> gain · <b class="text-bad">{tally.negative ?? 0}</b> loss</div>
				<div class="tnum mt-0.5 text-xs text-muted-foreground">{decided} of {evaluated} with a clear result</div>
			</div>
		</section>
		<section class="card p-4" aria-labelledby="t-v-h">
			<h2 id="t-v-h" class="mb-2 text-sm font-medium">By verdict</h2>
			<SegBar tall={false} title="Tests by verdict" format={(v) => `${v} test${v === 1 ? '' : 's'}`} parts={Object.entries(tally).map(([v, n]) => ({ label: aiVerdictText[v]?.[0] ?? v, value: n, color: VCOLOR[v] ?? 'var(--muted-foreground)' }))} />
		</section>
		<section class="card p-4 sm:col-span-2" aria-labelledby="t-l-h">
			<div class="mb-2 flex items-baseline gap-2"><h2 id="t-l-h" class="text-sm font-medium">Lift vs control</h2><span class="text-xs text-muted-foreground">clicks, or AI sessions for LLM tests</span></div>
			{#if lifts.length}
				<ul class="space-y-1.5">
					{#each lifts.slice(0, 4) as x (x.t.id)}
						<li class="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_3.5rem] items-center gap-2 text-xs">
							<a class="truncate hover:underline" href="#test-{x.t.id}" title={x.t.name}>{x.t.name}</a>
							<span class="relative h-2 rounded-full bg-muted" aria-hidden="true"><span class="absolute inset-y-0 left-1/2 w-px bg-border"></span><span class="absolute inset-y-0 rounded-full" style="{x.lift >= 0 ? 'left:50%' : `right:50%`}; width:{Math.max(1, (Math.abs(x.lift) / maxLift) * 50)}%; background:{VCOLOR[verdictOf(x.t) ?? ''] ?? 'var(--chart-1)'}"></span></span>
							<span class="tnum text-right font-medium">{pct(x.lift)}</span>
						</li>
					{/each}
				</ul>
				{#if lifts.length > 4}<p class="mt-1.5 text-[11px] text-muted-foreground">and {lifts.length - 4} more below</p>{/if}
			{:else}<p class="text-xs text-muted-foreground">No test has a measured lift yet.</p>{/if}
		</section>
	</div>
{/if}

{#if showForm}
<div class="mb-5 grid grid-cols-1 gap-4 {data.tests.length ? '' : 'lg:grid-cols-3'}">
<section class="card min-w-0 p-4 lg:col-span-2">
	<h3 class="mb-2 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-amber" aria-hidden="true"><FlaskConical class="size-3.5" /></span>New test</h3>
	<form method="POST" action="?/create" use:enhance={busy} class="grid grid-cols-1 gap-x-3 gap-y-2.5 text-sm md:grid-cols-2">
		<input class="input" name="name" aria-label="Name" placeholder="Name, e.g. New titles on /guides/" required />
		<select class="input" name="kind" aria-label="Kind of test" bind:value={kind}>{#each Object.entries(kinds) as [k, l]}<option value={k}>{l}</option>{/each}</select>
		<label class="flex items-center gap-2"><span class="w-36 shrink-0 text-xs text-muted-foreground">Change went live on</span><input class="input min-w-0" type="date" name="startDate" max={data.today} required /></label>
		<label class="flex items-center gap-2"><span class="w-36 shrink-0 text-xs text-muted-foreground">Measure on</span><select class="input min-w-0" name="metric" bind:value={metric}><option value="clicks">Search clicks</option><option value="ai_sessions">AI-assistant sessions (LLM test)</option></select></label>
		{#if metric === 'ai_sessions'}
			<label class="flex items-center gap-2"><span class="w-36 shrink-0 text-xs text-muted-foreground">Assistant</span><select class="input min-w-0" name="assistant"><option value="">All assistants</option>{#each data.assistants as a}<option value={a}>{a}</option>{/each}</select></label>
			<p class="text-xs text-muted-foreground md:col-span-2">{#if !data.ga4Linked}<span class="text-warn">Link a GA4 property on the Connect page first.</span> {/if}Measured on GA4 sessions from AI assistants. With little AI traffic the result says “too little AI traffic to tell”. Assistants that send no referrer land in Direct and are not counted.</p>
			{#if data.demoAi}<p class="text-xs text-muted-foreground md:col-span-2">Demo data: AI sessions to <code>{data.demoAi.liftPage}</code> rise from {data.demoAi.changeDate}; <code>{data.demoAi.flatPage}</code> did not change.</p>{/if}
		{/if}
		<label class="flex items-center gap-2"><span class="w-36 shrink-0 text-xs text-muted-foreground">Compare windows of</span><select class="input min-w-0" name="windowDays"><option value="14">14 days</option><option value="28" selected>28 days</option><option value="56">56 days</option></select></label>
		{#if kind !== 'switch'}
			<label class="md:col-span-2"><span class="mb-1 block text-xs text-muted-foreground">Test pages: a path such as <code>/guides/</code> (matches every host of the property), a full URL ending in <code>/</code> (that page and everything below it), or exact URLs, one per line</span><textarea class="input h-16 w-full" name="treatment" required></textarea></label>
		{:else}
			<label><span class="mb-1 block text-xs text-muted-foreground">Old URLs (path prefix or URLs)</span><textarea class="input h-20 w-full" name="old" required></textarea></label>
			<label><span class="mb-1 block text-xs text-muted-foreground">New URLs (path prefix or URLs)</span><textarea class="input h-20 w-full" name="new" required></textarea></label>
			<p class="text-xs text-muted-foreground md:col-span-2">Old and new are measured together, so traffic that simply moved from one to the other is not counted as a loss. The result shows whether the move kept the traffic.</p>
		{/if}
		<fieldset class="md:col-span-2">
			<legend class="mb-1 text-xs text-muted-foreground">Control pages: what the test pages are compared against</legend>
			<label class="flex items-start gap-2 text-xs"><input type="radio" name="controlMode" value="matched" bind:group={controlMode} class="mt-0.5" /><span><b>Match automatically (recommended).</b> Pages in the sections of the site whose weekly clicks moved together with the test pages before the change. Picked from pre-change data only. On drifting traffic this detects real changes far more often than comparing with the whole site.</span></label>
			<label class="mt-1 flex items-start gap-2 text-xs"><input type="radio" name="controlMode" value="rest" bind:group={controlMode} class="mt-0.5" /><span>The rest of the site (every other page)</span></label>
			<label class="mt-1 flex items-start gap-2 text-xs"><input type="radio" name="controlMode" value="named" bind:group={controlMode} class="mt-0.5" /><span>I will name the control pages</span></label>
			{#if controlMode === 'named'}<textarea class="input mt-2 h-16 w-full" name="control" aria-label="A path such as /blog/ or full URLs" placeholder="A path such as /blog/ or full URLs, one per line"></textarea>{/if}
		</fieldset>
		<input class="input md:col-span-2" name="note" aria-label="Note" placeholder="Note (optional): what exactly changed" />
		<div class="md:col-span-2"><button class="btn btn-primary">Save test</button>
			{#if form?.ok}<span class="ml-3 text-sm text-good">{form.ok}</span>{/if}{#if form?.error}<span class="ml-3 text-sm text-bad">{form.error}</span>{/if}</div>
	</form>
</section>
{#if !data.tests.length}
	<section class="card flex flex-col p-4" aria-labelledby="t-how-h">
		<div class="flex items-center gap-2"><span class="ibadge ibadge-sm tone-amber" aria-hidden="true"><FlaskConical class="size-3.5" /></span><h2 id="t-how-h" class="text-sm font-medium">No tests yet.</h2></div>
		<p class="mt-1 text-xs text-muted-foreground">Save one after you change a group of pages, then come back once a couple of weeks have passed.</p>
		<ol class="mt-4 space-y-3 text-sm">
			{#each [['Change a group of pages', 'new titles, FAQs, schema, a redirect'], ['Save the test here', 'the date it went live and which pages'], ['Wait a couple of weeks', 'the after-window fills with data'], ['Read the verdict', 'test pages against control pages']] as [h, sub], i}
				<li class="flex items-start gap-3"><span class="tnum grid size-6 shrink-0 place-items-center rounded-full border text-xs font-semibold text-muted-foreground">{i + 1}</span><span class="min-w-0"><span class="block font-medium">{h}</span><span class="block text-xs text-muted-foreground">{sub}</span></span></li>
			{/each}
		</ol>
		<div class="mt-auto pt-4" aria-hidden="true">
			<svg viewBox="0 0 200 60" class="h-16 w-full" preserveAspectRatio="none"><line x1="110" y1="4" x2="110" y2="56" stroke="var(--border)" stroke-dasharray="3 3" /><polyline points="0,38 20,36 40,39 60,35 80,37 100,36 120,30 140,24 160,22 180,18 200,16" fill="none" stroke="var(--chart-1)" stroke-width="2" /><polyline points="0,40 20,39 40,41 60,38 80,40 100,39 120,39 140,38 160,40 180,39 200,38" fill="none" stroke="var(--muted-foreground)" stroke-width="1.5" stroke-dasharray="4 3" /></svg>
			<div class="relative h-4 text-[10.5px] text-muted-foreground"><span class="absolute left-0">before</span><span class="absolute left-[55%] -translate-x-1/2">change</span><span class="absolute right-0">after</span></div>
			<div class="mt-1 flex flex-wrap gap-x-3 text-[10.5px] text-muted-foreground"><span class="inline-flex items-center gap-1.5"><span class="h-0.5 w-3 rounded" style="background:var(--chart-1)"></span>test pages</span><span class="inline-flex items-center gap-1.5"><span class="h-0.5 w-3 rounded" style="background:var(--muted-foreground)"></span>control pages</span></div>
		</div>
	</section>
{/if}
</div>
{/if}

{#each data.tests as t, i (t.id)}
	{#if !t.outcome}
		<article id="test-{t.id}" class="card mb-3 scroll-mt-20 px-4 py-3"><div class="flex flex-wrap items-center gap-2"><span class="ibadge ibadge-sm tone-red" aria-hidden="true"><FlaskConical class="size-3.5" /></span><h3 class="font-medium">{t.name}</h3><StatusPill tone="bad">could not be evaluated</StatusPill><span class="text-xs text-bad">{t.error}</span>
			<form method="POST" action="?/remove" use:enhance class="ml-auto"><input type="hidden" name="id" value={t.id} /><ConfirmButton title="Delete this test?" description="Only the test definition is removed; your Search Console data is untouched." confirmLabel="Delete test">Delete</ConfirmButton></form></div></article>
	{:else}
	{@const o = t.outcome}
	{@const tv = verdictOf(t) ?? 'too-little-data'}
	{@const v = verdictText[o.clicks.verdict]}
	{@const cv = o.conversions}
	{@const ai = t.metric === 'ai_sessions' ? o.ai : null}
	{@const lift = liftOf(t)}
	<details id="test-{t.id}" class="rise card group mb-3 scroll-mt-20 overflow-hidden" open={i === 0}>
		<summary class="flex cursor-pointer list-none items-center gap-3 px-4 py-3 hover:bg-accent/40 [&::-webkit-details-marker]:hidden">
			<span class="ibadge ibadge-sm tone-{TONE[tv] === 'good' ? 'green' : TONE[tv] === 'bad' ? 'red' : TONE[tv] === 'warn' ? 'amber' : 'gray'} shrink-0" aria-hidden="true"><FlaskConical class="size-3.5" /></span>
			<div class="min-w-0 flex-1">
				<div class="flex flex-wrap items-center gap-x-2 gap-y-1"><h3 class="font-medium">{t.name}</h3><StatusPill tone={TONE[tv] ?? 'muted'}>{aiVerdictText[tv]?.[0] ?? tv}</StatusPill></div>
				<div class="mt-0.5 truncate text-xs text-muted-foreground">{kinds[t.kind]}{t.metric === 'ai_sessions' ? ' · LLM test' : ''} · change on {t.startDate} · {o.postDays} day{o.postDays === 1 ? '' : 's'} after</div>
			</div>
			{#if lift != null}
				<span class="hidden w-32 shrink-0 sm:block" aria-hidden="true"><span class="relative block h-2 rounded-full bg-muted"><span class="absolute inset-y-0 left-1/2 w-px bg-border"></span><span class="absolute inset-y-0 rounded-full" style="{lift >= 0 ? 'left:50%' : 'right:50%'}; width:{Math.max(1, (Math.abs(lift) / maxLift) * 50)}%; background:{VCOLOR[tv] ?? 'var(--chart-1)'}"></span></span></span>
				<span class="tnum w-16 shrink-0 text-right text-lg font-semibold {aiVerdictText[tv]?.[1] ?? ''}" title="{t.metric === 'ai_sessions' ? 'AI sessions' : 'Clicks'}, test vs control">{pct(lift)}</span>
			{/if}
			<ChevronDown class="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden="true" />
		</summary>
		<div class="border-t px-4 pt-3 pb-4" style="border-color:var(--border)">
		<div class="mb-3 flex flex-wrap items-center gap-2">
			<span class="chip">{kinds[t.kind]}</span>{#if t.metric === 'ai_sessions'}<span class="chip">LLM test{t.assistant ? `: ${t.assistant}` : ''}</span>{/if}{#if t.fromChangeLog}<span class="chip">from change log</span>{/if}
			<span class="text-xs text-muted-foreground">change on {t.startDate} · {o.postDays} day{o.postDays === 1 ? '' : 's'} of data after it · {ai ? ai.treatmentPages : o.treatmentPages} test pages vs {ai ? ai.controlPages : o.controlPages} control pages{t.restControl || ai?.controlFallback ? ' (rest of site)' : t.controlMethod === 'sections' ? ' (matched sections)' : t.controlMethod === 'traffic' ? ' (matched on traffic)' : ''}</span>
			<form method="POST" action="?/remove" use:enhance class="ml-auto"><input type="hidden" name="id" value={t.id} /><ConfirmButton title="Delete this test?" description="Only the test definition is removed; your Search Console data is untouched." confirmLabel="Delete test">Delete</ConfirmButton></form>
		</div>
		{#if t.note}<p class="mb-2 text-xs text-muted-foreground">{t.note}</p>{/if}
		<div class="grid grid-cols-1 gap-x-5 gap-y-3 xl:grid-cols-2">
		<div class="min-w-0">
		{#if !ai}
		<div class="mb-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
			<div class="rounded-lg border p-3 sm:col-span-2"><div class="text-xs text-muted-foreground">Clicks, test vs control</div><div class="tnum text-xl font-semibold {v[1]}">{pct(o.clicks.lift)}</div>
				<div class="text-xs {v[1]}">{v[0]}</div>
				{#if o.clicks.ciLow != null}<div class="text-[11px] text-muted-foreground">95% range {pct(o.clicks.ciLow)} to {pct(o.clicks.ciHigh)} · p = {o.clicks.p!.toFixed(3)}</div>{/if}
				{#if o.clicks.calibration.placebos}<div class="text-[11px] text-muted-foreground">normal drift measured on {o.clicks.calibration.placebos} earlier windows{#if o.clicks.calibration.detectable != null} · smallest change this test could detect: about ±{(o.clicks.calibration.detectable * 100).toFixed(0)}%{/if}</div>{/if}
				{#if o.clicks.verdict === 'inconclusive' && o.clicks.calibration.detectable != null && o.clicks.calibration.detectable > 0.25}<div class="mt-1 text-[11px] text-warn">“No clear effect” is weak evidence here: a change smaller than {(o.clicks.calibration.detectable * 100).toFixed(0)}% would have looked the same. Let it run longer, widen the test pages, or test a bigger change.</div>{/if}</div>
			<div class="rounded-lg border p-3"><div class="text-xs text-muted-foreground">Impressions, test vs control</div><div class="tnum text-xl font-semibold">{pct(o.impressions.lift)}</div>
				<div class="text-xs {verdictText[o.impressions.verdict][1]}">{verdictText[o.impressions.verdict][0]}</div></div>
			<div class="rounded-lg border p-3"><div class="text-xs text-muted-foreground">Average position of test pages</div>
				<div class="tnum text-xl font-semibold">{o.position ? `${fmtPos(o.position.before)} → ${fmtPos(o.position.after)}` : '–'}</div><div class="text-[11px] text-muted-foreground">lower is better; descriptive, not tested</div></div>
		</div>
		{#if o.clicks.note}<p class="mb-2 text-xs text-warn">{o.clicks.note}</p>{/if}
		<div class="mb-3 rounded-lg border p-3">
			<div class="text-xs text-muted-foreground">Conversions (GA4 key events from Google organic), test vs control</div>
			{#if cv.status === 'ok' && cv.keyEvents && cv.sessions}
				{@const kv = verdictText[cv.keyEvents.verdict]}
				<div class="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1">
					<div><span class="tnum text-xl font-semibold {kv[1]}">{pct(cv.keyEvents.lift)}</span> <span class="text-xs {kv[1]}">key events · {kv[0]}</span>{#if cv.keyEvents.ciLow != null}<div class="text-[11px] text-muted-foreground">95% range {pct(cv.keyEvents.ciLow)} to {pct(cv.keyEvents.ciHigh)}</div>{/if}</div>
					<div><span class="tnum text-base font-semibold">{pct(cv.sessions.lift)}</span> <span class="text-xs text-muted-foreground">organic sessions · {verdictText[cv.sessions.verdict][0].toLowerCase()}</span></div>
					{#if cv.rate && cv.rate.before != null && cv.rate.after != null}<div class="text-xs text-muted-foreground">key events per session on the test pages: {(cv.rate.before * 100).toFixed(2)}% → {(cv.rate.after * 100).toFixed(2)}% (not tested)</div>{/if}
				</div>
				{#if cv.keyEvents.note}<p class="mt-1 text-[11px] text-warn">{cv.keyEvents.note}</p>{/if}
				{#if o.clicks.verdict === 'positive' && cv.keyEvents.verdict === 'negative'}<p class="mt-2 rounded-md border border-[color:var(--bad)] p-2 text-xs text-bad">More clicks but fewer conversions. The change may be attracting the wrong audience (a broader or off-intent title or content). Do not roll it out on clicks alone.</p>{/if}
				{#if o.clicks.verdict === 'positive' && cv.keyEvents.verdict === 'inconclusive'}<p class="mt-2 text-[11px] text-muted-foreground">Clicks rose; key events show no clear change (they are rare, so this is often just too few to tell). Watch the key-event rate before rolling out.</p>{/if}
			{:else}
				<p class="mt-1 text-xs text-muted-foreground">{cv.note}</p>
			{/if}
		</div>
		{:else}
		{#if ai?.status === 'ok' && ai.sessions}
			{@const av = aiVerdictText[ai.verdict ?? 'too-little-data']}
			{@const sr = ai.sessions}
			<div class="mb-3 grid grid-cols-1 gap-3 md:grid-cols-3">
				<div class="rounded-lg border p-3 md:col-span-2"><div class="text-xs text-muted-foreground">AI-assistant sessions{ai.assistant ? ` from ${ai.assistant}` : ''}, test vs control</div>
					<div class="tnum text-xl font-semibold {ai.verdict === 'too-little-ai-traffic' ? 'text-muted-foreground' : av[1]}">{pct(sr.lift)}</div>
					<div class="text-xs {av[1]}">{av[0]}</div>
					{#if sr.ciLow != null}<div class="text-[11px] text-muted-foreground">95% range {pct(sr.ciLow)} to {pct(sr.ciHigh)} · p = {sr.p!.toFixed(3)}</div>{/if}
					{#if ai.detectable != null}<div class="text-[11px] text-muted-foreground">smallest change this test could detect: about ±{(ai.detectable * 100).toFixed(0)}%{ai.detectableBasis === 'counts' ? ' (from the session counts alone; normal drift adds to it)' : ` (normal drift measured on ${sr.calibration.placebos} earlier windows)`}</div>{/if}</div>
				<div class="rounded-lg border p-3"><div class="text-xs text-muted-foreground">Test pages by assistant, sessions a day (before → after)</div>
					{#each ai.assistants as a (a.assistant)}<div class="flex justify-between text-xs {ai.assistant && ai.assistant !== a.assistant ? 'text-muted-foreground' : ''}"><span>{a.assistant}</span><span class="tnum">{perDay(a.before)} → {perDay(a.after)}</span></div>{:else}<div class="text-xs text-muted-foreground">No AI-assistant sessions on the test pages.</div>{/each}</div>
			</div>
			{#if ai.note}<p class="mb-2 text-xs text-warn">{ai.note}</p>{/if}
			{#if ai.controlFallback}<p class="mb-2 text-xs text-muted-foreground">{ai.controlFallback}</p>{/if}
			<div class="mb-2 text-xs text-muted-foreground">AI sessions: test {fmtInt(sr.totals.tPre)} → {fmtInt(sr.totals.tPost)} · control {fmtInt(sr.totals.cPre)} → {fmtInt(sr.totals.cPost)} (before → after){#if o.clicks.lift != null} · search clicks on the same pages, for context: {pct(o.clicks.lift)} vs control ({verdictText[o.clicks.verdict][0].toLowerCase()}){/if}</div>
		{:else}
			<p class="mb-3 rounded-lg border p-3 text-xs text-muted-foreground">{ai?.note ?? 'No AI-assistant result yet.'}</p>
		{/if}
		{/if}
		{#each o.updates.filter((u) => u.window !== 'before' && (u.kind === 'core' || u.kind === 'spam')) as u}
			<p class="mb-2 rounded-md border border-[color:var(--warn)] p-2 text-xs text-warn">Google's <b>{u.name}</b> ({u.begin}{u.end ? ' to ' + u.end : ', still rolling out'}) overlaps this test's after-period. The control absorbs what hits the whole site, but an update can move one section and not another, so read this result with extra caution.</p>
		{/each}
		{#if t.controlNote}<p class="pii mb-2 text-xs text-muted-foreground">{t.controlNote}</p>{/if}
		</div>
		<div class="min-w-0">
		{#if !ai}<div class="mb-2 text-xs text-muted-foreground">Clicks: test {fmtInt(o.clicks.totals.tPre)} → {fmtInt(o.clicks.totals.tPost)} · control {fmtInt(o.clicks.totals.cPre)} → {fmtInt(o.clicks.totals.cPost)} (before → after)
			{#if o.parts} · old URLs {fmtInt(o.parts.oldPre)} → {fmtInt(o.parts.oldPost)}, new URLs {fmtInt(o.parts.newPre)} → {fmtInt(o.parts.newPost)}{/if}</div>{/if}
		{#if ai?.status === 'ok'}
			<LineChart xs={ai.series.map((s) => s.date)} zero={true} markers={[{ x: o.startDate, label: 'change' }]} height={200} format={(n) => (n >= 10 ? String(Math.round(n)) : n.toFixed(1))}
				series={[{ label: 'Test pages (AI sessions a day, 7-day average)', color: 'var(--c-clicks)', values: ai.series.map((s) => s.treatment) }, { label: 'Control pages, scaled to the test pages before the change', color: 'var(--muted-foreground)', values: ai.series.map((s) => s.control) }]} />
			<p class="mt-1 text-[11px] text-muted-foreground">From GA4 referrers: assistants that send none land in Direct and are not counted here.</p>
		{:else if !ai}
		<LineChart xs={o.series.map((s) => s.date)} baseline={100} zero={false} markers={[{ x: o.startDate, label: 'change' }, ...o.updates.map((u) => ({ x: u.begin, label: u.name, color: 'var(--c-pos)' }))]} height={200} format={(n) => String(Math.round(n))}
			series={[{ label: 'Test pages (clicks, 100 = average before)', color: 'var(--c-clicks)', values: o.series.map((s) => s.treatment) }, { label: 'Control pages', color: 'var(--muted-foreground)', values: o.series.map((s) => s.control) }]} />
		{/if}
		</div>
		</div>
		</div>
	</details>
	{/if}
{/each}
