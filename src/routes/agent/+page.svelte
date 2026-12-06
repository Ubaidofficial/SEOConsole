<script lang="ts">
	import When from '$lib/components/When.svelte';
	import ChatKeyForm from '$lib/components/ChatKeyForm.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import { Compass, Play, Check, X } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import { ago } from '$lib/format';
	let { data, form } = $props();
	/** which button is working: 'run' or 'approve', each with its own label, while the other stays usable */
	let busy = $state<'run' | 'approve' | null>(null);
	const TOOL_LABEL: Record<string, string> = { run_onpage_check: 'On-page checks', read_sitemaps: 'Sitemap reads', sync_site: 'Data syncs', watch_urls: 'Watching pages', track_queries: 'Tracking searches', submit_indexnow: 'IndexNow submissions', submit_sitemap: 'Sitemap resubmits' };
	/** What each proposal would do, in words, instead of the tool's name. */
	const ACTION_LABEL: Record<string, string> = {
		mark_action: 'Mark a finding', log_change: 'Log a change', start_seo_test: 'Start an SEO test', track_queries: 'Track searches', close_alert: 'Close an alert', watch_urls: 'Watch pages',
		run_onpage_check: 'Run the on-page check', read_sitemaps: 'Read the sitemaps', sync_site: 'Sync the site', submit_urls_for_indexing: 'Ask Google to index pages', submit_sitemap: 'Resubmit a sitemap',
		submit_indexnow: 'Send pages to IndexNow', inspect_and_submit_urls: 'Inspect and submit pages', build_request_indexing_queue: 'Build the Request list', set_automation: 'Change an automation'
	};
	/** Argument names as words; lists show their first few items and how many more. */
	const ARG_LABEL: Record<string, string> = { urls: 'Pages', url: 'Page', add: 'Add', untrack: 'Stop tracking', key: 'Finding', state: 'Set to', title: 'Title', date: 'Date', sitemap: 'Sitemap', id: 'Alert', status: 'Status', switch: 'Switch', on: 'On' };
	const argRows = (a: Record<string, unknown>) =>
		Object.entries(a)
			.filter(([k]) => k !== 'site')
			.map(([k, v]) => [ARG_LABEL[k] ?? k.replace(/_/g, ' '), Array.isArray(v) ? `${v.slice(0, 3).map(String).join(', ')}${v.length > 3 ? ` and ${v.length - 3} more` : ''}` : typeof v === 'object' && v ? JSON.stringify(v) : String(v)] as const);
</script>

<PageHeader page="/agent" level={1} title="Agent" lead="A daily brief for each site, written by a model from your own data. It proposes changes; you approve them.">
	<p>Once a day per site it picks the specialists the open findings call for (Technical, Performance, Keyword, Content, AI visibility) and each writes a short brief from your data.</p>
	<p>It changes nothing itself. A change it wants waits below until someone approves it, then runs as that person, audited like any other change. Low-risk kinds you tick under Run without asking run at once.</p>
	<p>It uses the Ask chat's provider, so runs are billed there: at most <code>AGENT_RUNS_PER_DAY</code> runs a day and <code>AGENT_MAX_ROUNDS</code> model calls per run.</p>
	{#snippet meta()}<StatusPill tone={data.enabled ? 'good' : 'muted'}>{data.enabled ? 'on' : 'off'}</StatusPill>{/snippet}
	{#snippet actions()}
		<form method="POST" action="?/toggle" use:enhance><input type="hidden" name="on" value={data.enabled ? '0' : '1'} /><button class="btn btn-sm {data.enabled ? '' : 'btn-primary'}" disabled={!!data.setupProblem}>{data.enabled ? 'Switch off' : 'Switch on'}</button></form>
	{/snippet}
</PageHeader>
{#if data.setupProblem}<div class="mb-3 text-sm"><p class="text-warn">{data.setupProblem}</p>{#if data.keyForm?.provider}<div class="max-w-xl"><ChatKeyForm provider={data.keyForm.provider} /></div>{/if}</div>{/if}

<section class="card mb-4 flex flex-wrap items-center gap-3 p-4 text-sm">
	<span>Runs today: <b>{data.budget.usedToday}</b> of {data.budget.perDay}</span>
	<span class="text-muted-foreground">Daily runs start at {String(data.budget.hourUtc).padStart(2, '0')}:00 UTC, up to {data.budget.perSite} specialists per site</span>
	{#if data.sites.length}
		<form method="POST" action="?/run" use:enhance={() => { busy = 'run'; return async ({ update }) => { await update(); busy = null; }; }} class="flex w-full min-w-0 flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
			<select class="input pii !h-8 min-w-0 max-w-full flex-1 !py-0 text-sm sm:flex-none" name="siteId" aria-label="Site">{#each data.sites as s}<option value={s.id}>{s.name} · today: {s.today.join(', ')}</option>{/each}</select>
			<select class="input !h-8 min-w-0 max-w-full !py-0 text-sm" name="specialist" aria-label="Specialist"><option value="auto">Picked from findings</option>{#each data.specialists as sp}<option value={sp.key}>{sp.name}</option>{/each}<option value="all">All-round</option></select>
			<button class="btn btn-sm" disabled={busy === 'run' || !!data.setupProblem}><Play class="size-3.5" />{busy === 'run' ? 'Writing…' : 'Run now'}</button>
		</form>
	{/if}
</section>

<details class="card mb-4 p-4 text-sm" open={data.autoApprove.on.length > 0}>
	<summary class="cursor-pointer font-medium">Run without asking ({data.autoApprove.on.length ? data.autoApprove.on.length + ' on' : 'off'})</summary>
	<p class="mt-2 text-muted-foreground">Ticked kinds of change run as soon as the agent proposes them, on that one site, and are logged below as decided by auto-approve. Only low-risk ones are offered.</p>
	<form method="POST" action="?/autoApprove" use:enhance class="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
		{#each data.autoApprove.options as t}
			<label class="flex items-center gap-1.5"><input type="checkbox" name="tool" value={t} checked={data.autoApprove.on.includes(t)} />{TOOL_LABEL[t] ?? t}</label>
		{/each}
		<button class="btn btn-sm ml-auto">Save</button>
	</form>
</details>

<div class="mb-2 flex items-center gap-2"><h2 class="font-medium">Waiting for you ({data.proposals.length})</h2>
	{#if data.proposals.length > 1}<form method="POST" action="?/approveAll" use:enhance={() => { busy = 'approve'; return async ({ update }) => { await update(); busy = null; }; }} class="ml-auto"><button class="btn btn-sm" disabled={busy === 'approve'}><Check class="size-3.5" />{busy === 'approve' ? 'Running…' : `Approve all ${data.proposals.length}`}</button></form>{/if}
</div>
{#if data.proposals.length}
	<div class="mb-6 space-y-2">
		{#each data.proposals as p (p.id)}
			<div class="card p-3 text-sm">
				<div class="flex flex-wrap items-center gap-2"><span class="font-medium">{ACTION_LABEL[p.tool] ?? p.tool}</span><span class="chip pii">{p.site}</span><span class="text-xs text-muted-foreground" title={p.tool}>{ago(p.createdAt)}</span>
					<span class="ml-auto flex gap-1">
						<form method="POST" action="?/approve" use:enhance><input type="hidden" name="id" value={p.id} /><button class="btn btn-primary btn-xs"><Check class="size-3.5" />Approve</button></form>
						<form method="POST" action="?/decline" use:enhance><input type="hidden" name="id" value={p.id} /><button class="btn btn-xs"><X class="size-3.5" />Decline</button></form>
					</span></div>
				<p class="pii mt-1">{p.reason}</p>
				{#if argRows(p.args).length}<dl class="pii mt-1.5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">{#each argRows(p.args) as [k, v]}<dt class="text-muted-foreground">{k}</dt><dd class="break-all">{v}</dd>{/each}</dl>{/if}
			</div>
		{/each}
	</div>
{:else}
	<p class="mb-6 text-sm text-muted-foreground">Nothing is waiting.</p>
{/if}

<h2 class="mb-2 font-medium">Briefs</h2>
{#if data.runs.length}
	<div class="space-y-3">
		{#each data.runs as r (r.id)}
			<details class="card p-4" open={r === data.runs[0]}>
				<summary class="flex cursor-pointer list-none flex-wrap items-center gap-2 text-sm [&::-webkit-details-marker]:hidden"><span class="pii font-medium">{r.site}</span><span class="chip">{r.specialist ?? 'All-round'}</span><span class="text-xs text-muted-foreground"><When ms={r.startedAt} /> · {r.trigger}</span>
					<StatusPill tone={r.status === 'done' ? 'good' : r.status === 'running' ? 'info' : 'bad'}>{r.status}</StatusPill>
					<span class="ml-auto text-xs text-muted-foreground">{r.rounds} model calls · {r.toolCalls} tool calls · {(r.inputTokens + r.outputTokens).toLocaleString()} tokens</span></summary>
				{#if r.html}<div class="md pii mt-3 text-sm">{@html r.html}</div>{:else if r.error}<p class="mt-2 text-sm text-bad">{r.error}</p>{/if}
			</details>
		{/each}
	</div>
{:else}
	<EmptyState icon={Compass} tone="blue" title="No briefs yet." text="Switch the agent on, or run it once for a site." />
{/if}

{#if data.decided.length}
	<details class="mt-6">
		<summary class="cursor-pointer text-sm font-medium">Decided proposals ({data.decided.length})</summary>
		<ul class="mt-2 space-y-1 text-xs">{#each data.decided as p (p.id)}<li><span class="pii">{p.site}</span> · {ACTION_LABEL[p.tool] ?? p.tool} · <b>{p.status}</b>{p.decidedBy ? ` by ${p.decidedBy}` : ''}{p.result && p.status === 'failed' ? `: ${p.result}` : ''}</li>{/each}</ul>
	</details>
{/if}
