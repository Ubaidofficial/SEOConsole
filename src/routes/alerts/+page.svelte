<script lang="ts">
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { CheckCheck, Inbox, RefreshCw } from '@lucide/svelte';
	import AlertList from '$lib/components/AlertList.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	let { data } = $props();
	let checking = $state(false);
	const href = (o: Record<string, string>) => `?${new URLSearchParams({ show: data.show, ...(data.site ? { site: String(data.site) } : {}), ...o })}`;
	const tabs = [['open', 'Open'], ['resolved', 'Resolved'], ['dismissed', 'Dismissed'], ['cleared', 'Ended by itself']] as const;
	const EMPTY = { open: 'No open alerts.', resolved: 'No resolved alerts yet.', dismissed: 'No dismissed alerts.', cleared: 'No alerts have ended by themselves yet.' };
	const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
	const confirmations = $derived((data.inbound?.messages ?? []).filter((m) => m.kind === 'forwarding'));
	const openIds = $derived(data.alerts.filter((a) => a.status === 'open').map((a) => a.id));
</script>

<PageHeader page="/alerts" level={1} title="Alerts" lead="Each site's alert rules, checked every hour against the stored data. Thresholds and custom alerts are on each site's Alerts tab.">
	<p>An alert opens when a rule's condition starts to hold and is sent once, to the site's own Slack or Discord webhook if it has one, else to DIGEST_WEBHOOK_URL. While the condition holds the same alert is updated rather than repeated, and it ends by itself when the condition stops.</p>
	<p>Resolve means you dealt with it; dismiss means it was not relevant. Either way the rule stays quiet until the condition has ended and starts again. Alerts are also emailed when SMTP is set up in .env.</p>
	{#snippet actions()}
		{#if data.show === 'open' && openIds.length > 1}
			<form method="POST" action="?/resolve" use:enhance>{#each openIds as id}<input type="hidden" name="id" value={id} />{/each}<button class="btn btn-sm"><CheckCheck class="size-3.5" />Resolve all shown</button></form>
		{/if}
		<form method="POST" action="?/check" use:enhance={() => { checking = true; return async ({ update }) => { await update(); checking = false; }; }}><button class="btn btn-primary btn-sm" disabled={checking}><RefreshCw class="size-3.5 {checking ? 'animate-spin' : ''}" />{checking ? 'Checking…' : 'Check now'}</button></form>
	{/snippet}
</PageHeader>

<div class="mb-4 flex flex-wrap items-center gap-3">
	<nav class="seg" aria-label="Which alerts">
		{#each tabs as [key, label] (key)}
			{#if key !== 'cleared' || data.counts.cleared || data.show === 'cleared'}
				<a class="seg-item {data.show === key ? 'seg-on' : ''}" aria-current={data.show === key ? 'page' : undefined} href={href({ show: key })}>{label} · <span class="tnum">{data.counts[key]}</span></a>
			{/if}
		{/each}
	</nav>
	{#if data.sites.length > 1}
		<select class="input" aria-label="Site" value={data.site ? String(data.site) : ''} onchange={(e) => { const u = new URL(page.url); const v = e.currentTarget.value; v ? u.searchParams.set('site', v) : u.searchParams.delete('site'); goto(u.pathname + u.search); }}>
			<option value="">All sites</option>
			{#each data.sites as s}<option value={String(s.id)} class="pii">{s.name}</option>{/each}
		</select>
	{/if}
</div>

<AlertList alerts={data.alerts} cards={data.cards} empty={EMPTY[data.show]} />

{#if data.inbound}
	{@const ib = data.inbound}
	<details class="card mt-6 p-4" open={!ib.on || confirmations.length > 0 || undefined}>
		<summary class="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-semibold"><Inbox class="size-4" />Search Console emails{#if ib.on}<StatusPill tone="good">Receiving</StatusPill>{:else}<StatusPill tone="muted">Not set up</StatusPill>{/if}</summary>
		<div class="mt-3 grid gap-3 text-[13px]">
			<p class="text-muted-foreground">Search Console's API has no messages inbox, so manual actions, security issues and other notices reach you only by email. Forward them here and each becomes an alert on its site.</p>
			<ol class="ml-5 list-decimal space-y-1.5 text-muted-foreground">
				<li class={ib.on ? 'line-through opacity-70' : ''}>Set <code>INBOUND_EMAIL_TOKEN</code> in .env to a random string of 16 or more characters, then restart.</li>
				<li>Point an inbound-email service (Postmark, Mailgun, SendGrid, or a Cloudflare Email Worker) at <code class="pii break-all">{ib.url}&lt;token&gt;</code>.</li>
				<li>In Gmail, add that service's address as a forwarding address. Its confirmation code shows up below.</li>
				<li>Add a Gmail filter: from <code>sc-noreply@google.com</code>, forward to that address.</li>
			</ol>
			{#each confirmations.slice(0, 3) as m (m.id)}
				<div class="rounded-lg bg-muted/40 p-3">
					<div class="font-medium">Gmail forwarding confirmation{#if m.code}: code <span class="tnum select-all">{m.code}</span>{/if}</div>
					<div class="text-xs text-muted-foreground"><span class="pii">{m.subject}</span> · {when(m.receivedAt)}{#if m.confirmLink}<span aria-hidden="true"> · </span><a class="underline" href={m.confirmLink} target="_blank" rel="noopener noreferrer">Confirm in Gmail ↗</a>{/if}</div>
				</div>
			{/each}
			{#if ib.messages.some((m) => m.kind !== 'forwarding')}
				<div>
					<div class="mb-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Latest emails</div>
					<ul class="divide-y divide-border">
						{#each ib.messages.filter((m) => m.kind !== 'forwarding') as m (m.id)}
							<li class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5">
								<span class="pii min-w-0 flex-1 basis-64 truncate">{m.subject}</span>
								{#if m.kind === 'ignored'}<span class="text-xs text-muted-foreground">Not from Search Console: ignored</span>
								{:else if m.siteId}<a class="pii text-xs hover:underline" href="/sites/{m.siteId}/alerts">{m.site}</a>
								{:else}<span class="text-xs text-bad" title={m.property ?? undefined}>No matching site{#if m.property} (<span class="pii">{m.property}</span>){/if}</span>{/if}
								<span class="text-xs text-muted-foreground tnum">{when(m.receivedAt)}</span>
							</li>
						{/each}
					</ul>
				</div>
			{:else if ib.on}
				<p class="text-muted-foreground">No Search Console email has arrived yet.</p>
			{/if}
		</div>
	</details>
{/if}
