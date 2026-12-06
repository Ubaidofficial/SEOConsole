<script lang="ts">
	import { fmtWhen } from '$lib/format';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import { ago } from '$lib/format';
	import { ClipboardList, Copy, Download } from '@lucide/svelte';
	let { data } = $props();

	let copied = $state(false);
	async function copyAll() {
		try {
			await navigator.clipboard.writeText(data.rows.map((r) => r.email).join('\n'));
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			/* the addresses stay selectable in the table */
		}
	}
	const csvHref = $derived(`data:text/csv;charset=utf-8,${encodeURIComponent(data.csv)}`);
</script>

<PageHeader page="/waitlist" level={1} title="Waitlist" lead="People who asked to hear when the hosted plan opens, from the form on seoconsole.app.">
	<p>Each address is stored once, when someone sends the form at the foot of seoconsole.app. Nobody gets an email from SEOConsole: write to them yourself when the hosted plan opens.</p>
	<p>Only the owner and admins can open this page. A new address is also announced on the default webhook (<code>DIGEST_WEBHOOK_URL</code>) when one is set.</p>
	{#snippet actions()}
		{#if data.total}
			<button type="button" class="btn btn-sm" onclick={copyAll}><Copy class="size-3.5" />{copied ? 'Copied' : 'Copy emails'}</button>
			<a class="btn btn-primary btn-sm" href={csvHref} download="seoconsole-waitlist.csv"><Download class="size-3.5" />Download CSV</a>
		{/if}
	{/snippet}
</PageHeader>

{#if data.demo}<p class="mb-4 text-sm text-muted-foreground"><span class="chip">demo</span> These addresses are examples.</p>{/if}

<div class="mb-4 grid grid-cols-3 gap-3">
	<div class="card p-4"><p class="text-xs text-muted-foreground">Waiting</p><p class="text-2xl font-semibold tabular-nums">{data.total}</p></div>
	<div class="card p-4"><p class="text-xs text-muted-foreground">Last 7 days</p><p class="text-2xl font-semibold tabular-nums">{data.thisWeek}</p></div>
	<div class="card p-4"><p class="text-xs text-muted-foreground">Today (UTC)</p><p class="text-2xl font-semibold tabular-nums">{data.today}</p></div>
</div>

{#if data.total}
	<div class="card overflow-x-auto">
		<table class="w-full text-sm">
			<thead><tr class="text-left text-xs text-muted-foreground"><th class="p-3 font-medium">Email</th><th class="p-3 font-medium">Joined</th><th class="p-3 font-medium">Page</th></tr></thead>
			<tbody>
				{#each data.rows as r (r.email)}
					<tr class="border-t">
						<td class="p-3"><span class="pii">{r.email}</span></td>
						<td class="p-3 whitespace-nowrap" title={fmtWhen(r.createdAt)}>{ago(r.createdAt)}</td>
						<td class="p-3 text-muted-foreground">{r.source ?? '—'}</td>
					</tr>
				{/each}
			</tbody>
		</table>
	</div>
{:else}
	<EmptyState icon={ClipboardList} title="Nobody yet" text="Addresses appear here as soon as someone sends the waitlist form on seoconsole.app." />
{/if}
