<script lang="ts">
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { LoaderCircle, Play, Trash2, Sparkles, KeyRound, Megaphone, Quote, MessageSquareText, Plus, Save, ChevronRight } from '@lucide/svelte';
	import ScoreRing from '$lib/components/viz/ScoreRing.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import { ago } from '$lib/format';
	import { ENGINE_LABEL } from '$lib/aivis';
	let { data, form } = $props();
	const r = $derived(data.report);
	/** The prompt box, so a suggested question can be added to it with one click before pressing Add. */
	let draft = $state('');
	const addDraft = (q: string) => (draft = draft.split('\n').some((l) => l.trim().toLowerCase() === q.toLowerCase()) ? draft : (draft.trim() ? draft.trimEnd() + '\n' : '') + q);
	const pct = (x: number) => `${Math.round(x * 100)}%`;
	const usd = (x: number, digits: number) => '$' + x.toFixed(digits);
	const maxMention = $derived(Math.max(0.0001, ...r.summary.voice.map((v) => v.mentionShare)));
	const maxCited = $derived(Math.max(1, ...r.summary.topCited.map((t) => t.answers)));
	/** The opening sentence, from the share-of-voice table: how often assistants name and cite you, and whether a competitor is named more. */
	const voice = $derived.by(() => {
		const ours = r.summary.voice.find((v) => v.ours);
		if (!r.summary.runs || !ours) return null;
		const rival = r.summary.voice.filter((v) => !v.ours).sort((a, b) => b.mentionShare - a.mentionShare)[0];
		const base = `Assistants name you in ${pct(ours.mentionShare)} of answers and cite you in ${pct(ours.citationShare)}`;
		if (rival && rival.mentionShare > ours.mentionShare) return { tone: 'warn' as const, base: `${base}; `, rival: rival.domain, tail: ` is named more often (${pct(rival.mentionShare)}).` };
		if (rival && rival.mentionShare === ours.mentionShare) return { tone: 'info' as const, base: `${base}; `, rival: rival.domain, tail: ' is named as often.' };
		return { tone: (rival ? 'good' : 'info') as 'good' | 'info', base: `${base}${rival ? '; no competitor is named more often' : ''}.`, rival: '', tail: '' };
	});
	$effect(() => {
		if (!data.running) return;
		const t = setInterval(() => invalidateAll(), 4000);
		return () => clearInterval(t);
	});
</script>

<PageHeader tab="/ai" title="AI answers" lead="Ask AI assistants the questions your customers ask, and see whether they mention or cite you.">
	<p>Each prompt is put to every assistant you have set up (your own API keys, or DataForSEO), with web search on, every {r.limits.everyDays} days. The answer is checked for your brand or domain (a <b>mention</b>), for links to your pages among its sources (a <b>citation</b>, and its rank among the cited sites), and for the competitors you list. Answers vary from run to run and person to person, so read the rates over several runs, not a single answer. These are API answers: the consumer apps add personal context, so they are a consistent sample, not a copy of what each person sees.</p>
	<p>With <b>DataForSEO</b> (<code>DATAFORSEO_LOGIN</code>, <code>DATAFORSEO_PASSWORD</code>), ChatGPT and Gemini are asked in their real apps for the location you set, which is closer to what people see; Claude and Perplexity go through DataForSEO only when you have no key of your own for them (<code>AI_VIS_SOURCE</code> changes that).</p>
	<p>Every run is billed to your own accounts (tokens, plus each provider's search fee where it has one; DataForSEO per task), so runs are capped at {r.limits.runsPerDay} a day across all sites (<code>AI_VIS_RUNS_PER_DAY</code>); today {r.limits.runsToday} have run.</p>
	{#snippet meta()}{#if r.demo}<span class="chip" title="Demo mode: the answers are made up, so the page has something to show">simulated answers</span>{/if}{#if data.running}<StatusPill tone="info" pulse>asking…</StatusPill>{/if}{/snippet}
	{#snippet actions()}
		{#if r.engines.length && r.prompts.length}
			<form method="POST" action="?/run" use:enhance><button class="btn btn-primary btn-sm" disabled={data.running}>{#if data.running}<LoaderCircle class="size-3.5 animate-spin" />Asking…{:else}<Play class="size-3.5" />Run now{/if}</button></form>
		{/if}
	{/snippet}
</PageHeader>
{#if voice}<Verdict tone={voice.tone} detail={r.demo ? 'Simulated answers (demo mode).' : `Over ${r.summary.runs} answers in the last ${r.days} days; answers vary from run to run.`}>{voice.base}{#if voice.rival}<span class="pii">{voice.rival}</span>{voice.tail}{/if}</Verdict>{/if}
{#if form?.ok}<p class="mb-3 text-sm text-good">{form.ok}</p>{/if}{#if form?.error}<p class="mb-3 text-sm text-bad">{form.error}</p>{/if}

{#if !r.engines.length}
	<div class="mb-4"><EmptyState icon={Sparkles} tone="violet" title="Connect at least one assistant" text="Set a key in .env and restart: an assistant's own API key, or one DataForSEO login for all four (ChatGPT and Gemini as seen in their apps). Nothing is asked until one is set.">
		<a class="btn btn-primary btn-sm" href="#ai-setup"><KeyRound class="size-3.5" />Connect an assistant</a>
	</EmptyState></div>
{/if}
{#if !r.engines.length || !data.dataForSeo.set}
	<section id="ai-setup" class="card mb-4 scroll-mt-20 p-4 text-sm">
		<h3 class="mb-1 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-violet" aria-hidden="true"><KeyRound class="size-3.5" /></span>{r.engines.length ? 'How each assistant is asked' : 'Keys for each assistant'}</h3>
		{#if r.engines.length}<p class="mb-2 text-xs text-muted-foreground">Set a key in <code>.env</code> and restart: an assistant's own API key, or one DataForSEO login for all four (ChatGPT and Gemini as seen in their apps).</p>{/if}
		<ul class="flex flex-wrap gap-x-5 gap-y-1 text-xs">{#each data.setup as s (s.engine)}<li><b>{ENGINE_LABEL[s.engine]}</b>: {#if s.route}<StatusPill tone="good">{s.routeLabel}</StatusPill>{s.model ? ` · model ${s.model}` : ''}{:else}<StatusPill tone="muted">not set up</StatusPill> ({s.keyEnv ? `${s.keyEnv} or ` : ''}DataForSEO){/if}</li>{/each}</ul>
	</section>
{:else}
	<p class="mb-3 text-xs text-muted-foreground">{#each data.setup.filter((x) => x.route) as s, i (s.engine)}{i ? ' · ' : ''}<b>{ENGINE_LABEL[s.engine]}</b>: {s.routeLabel}{/each} · DataForSEO location {data.dataForSeo.location.location_code}, language {data.dataForSeo.location.language_code}{#if r.reportedCost > 0} · DataForSEO cost, last {r.days} days: {usd(r.reportedCost, 2)}{/if}</p>
{/if}

{#if r.summary.runs}
	<div class="stagger snap-row mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
		{#each r.summary.byEngine as e (e.engine)}
			<div class="card flex items-center gap-3 p-3 text-sm">
				<ScoreRing value={e.mentionRate * 100} size={56} color="var(--violet)" label={String(Math.round(e.mentionRate * 100))} sub="% mention" title="{pct(e.mentionRate)} of {ENGINE_LABEL[e.engine]}'s answers name your brand or domain" />
				<div class="min-w-0 flex-1">
					<div class="text-sm font-medium">{ENGINE_LABEL[e.engine]} <span class="text-xs font-normal text-muted-foreground">· {e.runs} answer{e.runs === 1 ? '' : 's'}, {r.days}d</span></div>
					<div class="mt-1.5 flex items-center gap-2 text-xs" title="Answers that cite one of your pages as a source"><span class="h-1.5 flex-1 rounded-full bg-muted" aria-hidden="true"><span class="block h-full rounded-full" style="width:{Math.max(2, e.citationRate * 100)}%; background:var(--chart-1)"></span></span><span class="tnum shrink-0"><b>{pct(e.citationRate)}</b> cite you</span></div>
					<div class="mt-1 text-[11px] text-muted-foreground" title="Where your domain ranks among the cited sites, when cited (1 = first)">{e.avgPosition != null ? `cited at rank ${e.avgPosition.toFixed(1)} on average` : 'never cited'}</div>
				</div>
			</div>
		{/each}
	</div>
	<div class="mb-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
		<section class="card p-3 text-sm">
			<h3 class="mb-1 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-violet" aria-hidden="true"><Megaphone class="size-3.5" /></span>Share of voice</h3>
			<table class="w-full"><thead><tr><th class="th">Domain</th><th class="th text-right" title="Share of answers that name it">Mentioned</th><th class="th text-right" title="Share of answers that cite one of its pages">Cited</th></tr></thead>
				<tbody>{#each r.summary.voice as v (v.domain)}<tr><td class="td !py-1.5 pii {v.ours ? 'font-medium' : ''}">{v.domain}{v.ours ? ' (you)' : ''}</td><td class="td tnum cellbar !py-1.5 text-right" style="--w:{v.mentionShare / maxMention}">{pct(v.mentionShare)}</td><td class="td tnum !py-1.5 text-right">{pct(v.citationShare)}</td></tr>{/each}</tbody></table>
			{#if !r.competitors.length}<p class="mt-2 text-xs text-muted-foreground">Add competitors below to compare.</p>{/if}
		</section>
		<section class="card p-3 text-sm">
			<h3 class="mb-1 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-violet" aria-hidden="true"><Quote class="size-3.5" /></span>Most-cited sites</h3>
			<table class="w-full"><thead><tr><th class="th">Domain</th><th class="th text-right" title="Answers that cite it at least once">Answers</th></tr></thead>
				<tbody>{#each r.summary.topCited as t (t.domain)}<tr><td class="td pii !py-1.5">{t.domain}{#if t.ours}<span class="chip chip-on ml-2">you</span>{:else if t.competitor}<span class="chip ml-2">competitor</span>{/if}</td><td class="td tnum cellbar !py-1.5 text-right" style="--w:{t.answers / maxCited}">{t.answers}</td></tr>{:else}<tr><td class="td text-muted-foreground" colspan="2">No citations yet.</td></tr>{/each}</tbody></table>
		</section>
	</div>
{/if}

<h3 class="mb-1 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-violet" aria-hidden="true"><MessageSquareText class="size-3.5" /></span>Prompts</h3>
{#if r.prompts.length}
	{@const engines = r.prompts[0].answers.map((a) => a.engine)}
	<div class="card mb-5 overflow-hidden text-sm">
		<div class="hidden items-center gap-2 border-b px-3 py-2 text-xs text-muted-foreground lg:flex" style="border-color:var(--border)">
			<span class="w-3.5 shrink-0" aria-hidden="true"></span><span class="flex-1">Prompt <span class="opacity-70">· click one for the answers</span></span>
			{#each engines as en (en)}<span class="w-28 shrink-0">{ENGINE_LABEL[en]}</span>{/each}<span class="w-7 shrink-0" aria-hidden="true"></span>
		</div>
		<ul class="divide-y">
			{#each r.prompts as p (p.id)}
				<li class="flex items-start gap-2 px-3 py-2">
					<details class="group min-w-0 flex-1">
						<summary class="flex cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1.5 lg:flex-nowrap">
							<ChevronRight class="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />
							<span class="pii min-w-0 basis-[calc(100%-1.5rem)] font-medium lg:flex-1 lg:basis-auto lg:truncate" title={p.prompt}>{p.prompt}</span>
							{#each p.answers as a (a.engine)}
								<span class="inline-flex shrink-0 items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[11px] lg:w-28 lg:border-0 lg:px-0" style="border-color:var(--border)">
									<span class="lg:hidden font-medium">{ENGINE_LABEL[a.engine]}</span>
									{#if !a.ran}<span class="size-2 rounded-full border" style="border-color:var(--muted-foreground)" aria-hidden="true"></span><span class="text-muted-foreground">not asked</span>
									{:else if !a.ok}<span class="size-2 rounded-full" style="background:var(--bad)" aria-hidden="true"></span><span class="text-bad">failed</span>
									{:else if a.verdict?.cited}<span class="size-2 rounded-full" style="background:var(--good)" aria-hidden="true"></span><span>cited #{a.verdict.position}</span>
									{:else if a.verdict?.mentioned}<span class="size-2 rounded-full" style="background:var(--violet)" aria-hidden="true"></span><span>mentioned</span>
									{:else}<span class="size-2 rounded-full opacity-40" style="background:var(--muted-foreground)" aria-hidden="true"></span><span class="text-muted-foreground">not mentioned</span>{/if}
								</span>
							{/each}
						</summary>
						<div class="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-4">
							{#each p.answers as a (a.engine)}
								<div class="rounded border p-2 text-xs" style="border-color:var(--border)">
									<div class="mb-1 flex flex-wrap items-center gap-1.5"><b>{ENGINE_LABEL[a.engine]}</b>
										{#if !a.ran}<StatusPill tone="muted">not asked yet</StatusPill>
										{:else if !a.ok}<StatusPill tone="bad" title={a.error ?? ''}>failed</StatusPill>
										{:else if a.verdict}
											<span class="chip {a.verdict.mentioned ? 'chip-on' : ''}">{a.verdict.mentioned ? 'mentioned' : 'not mentioned'}</span>
											<span class="chip {a.verdict.cited ? 'chip-on' : ''}">{a.verdict.cited ? `cited #${a.verdict.position}` : 'not cited'}</span>
										{/if}
									</div>
									{#if a.ran}
										<div class="text-muted-foreground">{ago(a.at)}{a.model ? ` · ${a.model}` : ''}{a.via === 'dataforseo-scraper' ? ' · in the app, via DataForSEO' : a.via === 'dataforseo-responses' ? ' · via DataForSEO' : ''}{a.cost != null ? ` · ${usd(a.cost, 4)}` : ''}</div>
										{#if !a.ok}<div class="mt-1 text-bad">{a.error}</div>{/if}
										{#if a.ok && a.verdict && (a.verdict.competitorsMentioned.length || a.verdict.competitorsCited.length)}<div class="pii mt-1">Competitors: {[...new Set([...a.verdict.competitorsMentioned, ...a.verdict.competitorsCited])].join(', ')}</div>{/if}
										{#if a.ok && a.answer}
											<details class="mt-1"><summary class="cursor-pointer text-muted-foreground">Answer and {a.citations.length} source{a.citations.length === 1 ? '' : 's'}</summary>
												<p class="pii mt-1 max-h-48 overflow-auto whitespace-pre-wrap">{a.answer}</p>
												{#if a.citations.length}<ul class="mt-1 space-y-0.5">{#each a.citations as c}<li class="pii break-all"><a class="hover:underline" href={c.url} target="_blank" rel="noreferrer noopener nofollow">{c.title || c.url}</a></li>{/each}</ul>{/if}
											</details>
										{/if}
									{/if}
								</div>
							{/each}
						</div>
					</details>
					<form method="POST" action="?/deletePrompt" use:enhance class="shrink-0"><input type="hidden" name="id" value={p.id} /><button class="btn btn-xs" title="Remove this prompt and its answers" aria-label="Remove prompt"><Trash2 class="size-3.5" /></button></form>
				</li>
			{/each}
		</ul>
	</div>
{:else}
	<div class="mb-5">
		<EmptyState icon={MessageSquareText} tone="violet" title="No prompts yet." text="Add the questions a customer would ask an assistant before buying what you sell.">
			<a class="btn btn-primary btn-sm" href="#add-prompts"><Plus class="size-3.5" />Add prompts</a>
		</EmptyState>
	</div>
{/if}

<div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
	<form id="add-prompts" method="POST" action="?/addPrompts" use:enhance={() => async ({ result, update }) => { await update(); if (result.type === 'success') draft = ''; }} class="card scroll-mt-20 p-3 text-sm">
		<label class="grid gap-1.5 text-xs font-medium text-muted-foreground">Add prompts, one per line (up to {r.limits.maxPrompts} per site)
			<textarea class="input min-h-20 py-2 text-foreground" name="prompts" bind:value={draft} placeholder="best garden tools for a small yard&#10;is greenleaf or acme better for beginners?"></textarea>
		</label>
		{#if data.suggestions.length}
			<div class="mt-2">
				<p class="mb-1 text-xs text-muted-foreground">Questions people already find you for on Google (click to add):</p>
				<div class="flex flex-wrap gap-1.5">{#each data.suggestions as sg (sg.prompt)}<button type="button" class="chip pii" title="{sg.impressions.toLocaleString('en-US')} impressions in 90 days" onclick={() => addDraft(sg.prompt)}><Plus class="size-3" aria-hidden="true" />{sg.prompt}</button>{/each}</div>
			</div>
		{/if}
		<button class="btn btn-sm mt-2"><Plus class="size-3.5" />Add</button>
	</form>
	<form method="POST" action="?/competitors" use:enhance class="card p-3 text-sm">
		<label class="grid gap-1.5 text-xs font-medium text-muted-foreground">Competitors to compare with (domains, comma or line separated, up to 10)
			<textarea class="input min-h-20 py-2 text-foreground" name="competitors" placeholder="acme.com, example-rival.com">{r.competitors.join('\n')}</textarea>
		</label>
		<button class="btn btn-sm mt-2"><Save class="size-3.5" />Save</button>
	</form>
</div>
