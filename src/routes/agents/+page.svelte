<script lang="ts">
	import InfoTip from '$lib/components/InfoTip.svelte';
	import { ConfirmButton } from '$lib/components/ui/confirm';
	import { enhance } from '$app/forms';
	import { ago } from '$lib/format';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import StatusPill from '$lib/components/StatusPill.svelte';
	import { BookOpen, History, Key, KeyRound, Plus } from '@lucide/svelte';
	import McpGuide from '$lib/components/McpGuide.svelte';
	import { CLARITY_MCP_CONFIG, CLARITY_MCP_DOCS } from '$lib/clarityhandoff';
	let { data, form } = $props();
	const nameOf = (id: number) => data.sites.find((s) => s.id === id)?.name ?? `#${id}`;
</script>

<PageHeader page="/agents" level={1} title="MCP" lead="Connect Claude, ChatGPT or any MCP app to your search data. It reads by default, and changes things only where you allow it.">
	<p>SEOConsole is an MCP server: an AI app can query your Search Console, GA4, Tag Manager, Bing, Clarity and Core Web Vitals data in one place. Connect it next to OpenSEO's MCP: <code>get_openseo_project</code> hands a site's project id to OpenSEO's keyword, rank-tracking and audit tools.</p>
	<p>A key can also be given the <b>submit</b> permission (push URLs and sitemaps to IndexNow, Bing, Search Console and, for job and livestream pages, Google's Indexing API; start an indexing check), or <b>submit and delete</b>, which adds the few actions that cannot be undone and need a confirming second call. Nothing can delete your data or change a site's content.</p>
	<p>The table at the bottom lists every change an app made, and every time a key was given or lost a permission.</p>
	{#snippet actions()}<a class="btn btn-primary btn-sm" href="#create-key"><Plus class="size-3.5" />Create a key</a>{/snippet}
</PageHeader>

<McpGuide url={data.mcpUrl} chatgptCallbacks={data.chatgptCallbacks} publicOrigin={data.publicOrigin} />

{#if form?.newKey}
	<div class="card mb-4 border-[color:var(--good)] p-4">
		<p class="mb-1 text-sm font-medium">Copy your key now — it is shown only once.{#if form.newKeyPermission === 'delete'} <span class="chip ml-1">can submit and delete</span>{:else if form.newKeyPermission === 'submit'} <span class="chip ml-1">can submit URLs &amp; sitemaps</span>{:else} <span class="chip ml-1">read-only</span>{/if}</p>
		<code class="block break-all rounded bg-black/5 p-2 text-sm dark:bg-white/10">{form.newKey}</code>
		<p class="mt-3 mb-1 text-xs text-muted-foreground">Claude Code:</p>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex: a scrollable code block must be reachable by keyboard -->
		<pre tabindex="0" class="overflow-x-auto rounded bg-black/5 p-2 text-xs dark:bg-white/10">claude mcp add --transport http seoconsole {data.mcpUrl} --header "Authorization: Bearer {form.newKey}"</pre>
	</div>
{/if}

<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
	<section id="create-key" class="card scroll-mt-20 p-4">
		<h2 class="mb-2 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><KeyRound class="size-3.5" /></span>Create a key</h2>
		<form method="POST" action="?/create" use:enhance class="space-y-3 text-sm">
			<input class="input w-full" name="name" aria-label="Name" placeholder="Name, e.g. Claude Code (laptop)" required />
			<fieldset>
				<legend class="mb-1 text-xs text-muted-foreground">Limit to sites (none ticked = all sites). Out-of-scope sites are invisible to the key.</legend>
				<div class="grid max-h-40 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2">
					{#each data.sites as s}<label class="flex items-center gap-2"><input type="checkbox" name="site" value={s.id} /> <span class="pii">{s.name}</span></label>{/each}
				</div>
			</fieldset>
			<fieldset class="space-y-1.5 rounded border p-2 text-xs" style="border-color:var(--border)">
				<legend class="px-1 text-muted-foreground">What may the key do?</legend>
				<label class="flex items-start gap-2"><input type="radio" name="permission" value="read" checked class="mt-0.5" /> <span><b>Read only</b> (default).</span></label>
				<label class="flex items-start gap-2"><input type="radio" name="permission" value="submit" class="mt-0.5" disabled={data.readOnly} /> <span><b>Submit</b>: also send URLs and sitemaps to search engines, set up IndexNow, ask for checks and record Request-list actions. Limited per day by <code>MCP_SUBMIT_PER_KEY_DAY</code>.</span></label>
				<label class="flex items-start gap-2"><input type="radio" name="permission" value="delete" class="mt-0.5" disabled={data.readOnly} /> <span><b>Submit and delete</b>: also {data.writeTools.delete.join(' and ')}. Each needs a second, confirming call with a single-use token.</span></label>
				<details class="pl-6 text-muted-foreground"><summary class="cursor-pointer select-none hover:text-foreground">The {data.writeTools.submit.length} tools Submit allows</summary><p class="mt-1 font-mono leading-relaxed break-words">{data.writeTools.submit.join(', ')}</p></details>
				{#if data.readOnly}<p class="text-warn"><b>Disabled: this server runs with READ_ONLY=1.</b></p>{/if}
			</fieldset>
			<button class="btn btn-primary">Create key</button>
		</form>
	</section>

	<section class="card p-4 text-sm">
		<h2 class="mb-2 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-gray" aria-hidden="true"><BookOpen class="size-3.5" /></span>Using a key</h2>
		<p class="mt-2 text-xs text-muted-foreground">Send the key as <code>Authorization: Bearer osc_…</code> or <code>x-api-key</code>. Set <code>ORIGIN</code> to your public URL so this shows the right address.</p>
		<p class="mt-2 text-xs text-muted-foreground"><b>REST API</b> with the same keys: <code class="pii">{data.mcpUrl.replace(/\/mcp$/, '/v1')}</code> lists the endpoints. Read with <code>GET /api/v1/&lt;tool&gt;?site=1</code>; tools that change things take <code>POST</code> with a JSON body.</p>
		<p class="mt-2 text-xs text-muted-foreground"><b>{data.tools.length} tools</b> ({data.tools.length - data.changeTools.length} only read; {data.writeTools.submit.length} need submit, {data.writeTools.delete.length} need delete).</p>
		<details class="mt-1 text-xs text-muted-foreground"><summary class="cursor-pointer select-none underline-offset-2 hover:underline">All {data.tools.length} tool names</summary><p class="mt-1.5 font-mono leading-relaxed">{data.tools.join(', ')}</p></details>
		<details id="clarity-mcp" class="mt-2 text-xs text-muted-foreground">
			<summary class="cursor-pointer select-none underline-offset-2 hover:underline">Add Microsoft Clarity's MCP server too</summary>
			<p class="mt-1.5">Recordings, heatmap questions and AI visibility come from <a class="underline" href={CLARITY_MCP_DOCS} target="_blank" rel="noopener noreferrer">Microsoft's official Clarity MCP server</a>. Add it to the same app with this config from Microsoft's page:</p>
			<!-- svelte-ignore a11y_no_noninteractive_tabindex: a scrollable code block must be reachable by keyboard -->
			<pre tabindex="0" class="mt-1.5 overflow-x-auto rounded bg-black/5 p-2 dark:bg-white/10">{JSON.stringify(CLARITY_MCP_CONFIG, null, 2)}</pre>
			<p class="mt-1.5">Then ask the app to sign in to Microsoft Clarity. That sign-in stays between the app and Microsoft: SEOConsole never sees it. Clarity's server runs on your own computer, so add it in a desktop app such as Claude Desktop or VS Code, or in Claude Code.</p>
			<p class="mt-1.5"><code>get_clarity_project</code> gives the app the site's Clarity project id and, for search pages with rage or dead clicks, ready <code>list-session-recordings</code> arguments.</p>
		</details>
	</section>
</div>



<h2 class="mt-6 mb-2 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><Key class="size-3.5" /></span>Keys</h2>
<div class="card overflow-x-auto">
	<table class="w-full">
		<thead><tr><th class="th">Name</th><th class="th max-sm:hidden">Key</th><th class="th">Scope</th><th class="th">Can change things</th><th class="th max-sm:hidden">Last used</th><th class="th relative"><span class="sr-only">Actions</span></th></tr></thead>
		<tbody>
			{#each data.keys as k (k.id)}
				<tr>
					<td class="td">{k.name}{#if k.permission === 'submit'}<span class="ml-2"><StatusPill tone="warn" title="This key may push URLs and sitemaps to search engines.">can submit</StatusPill></span>{:else if k.permission === 'delete'}<span class="ml-2"><StatusPill tone="bad" title="This key may also remove a sitemap from Search Console and discard queued submissions (each after a confirming second call).">can submit + delete</StatusPill></span>{/if}{#if k.signInApp}<span class="chip ml-2" title="Created when {k.signInApp} was approved with Sign in. Its token is renewed automatically; revoke it here to cut the app off.">sign-in</span>{/if}</td><td class="td max-sm:hidden"><code>{k.prefix}…</code></td>
					<td class="td text-xs"><span class="pii">{k.scope ? k.scope.map(nameOf).join(', ') : 'all sites'}</span></td>
					<td class="td text-xs"><form method="POST" action="?/permission" use:enhance={() => async ({ update }) => update({ reset: false })} class="flex items-center gap-2"><input type="hidden" name="id" value={k.id} /><label class="sr-only" for="lvl-{k.id}">Permission for {k.name}</label><select id="lvl-{k.id}" name="level" aria-label="Permission for {k.name}" class="input text-xs" disabled={data.readOnly}><option value="read" selected={k.permission === 'read'}>Read only</option><option value="submit" selected={k.permission === 'submit'}>Submit</option><option value="delete" selected={k.permission === 'delete'}>Submit and delete</option></select><button class="btn text-xs">Save</button></form></td>
					<td class="td text-xs text-muted-foreground max-sm:hidden">{k.lastUsedAt ? ago(k.lastUsedAt) : 'never'}</td>
					<td class="td text-right"><form method="POST" action="?/remove" use:enhance><input type="hidden" name="id" value={k.id} /><ConfirmButton title="Revoke this API key?" description="Anything using this key (an agent, a script) loses access immediately." confirmLabel="Revoke key">Revoke</ConfirmButton></form></td>
				</tr>
			{:else}<tr><td class="td" colspan="6"><div class="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 py-2 text-sm"><Key class="size-4 text-muted-foreground" aria-hidden="true" /><span><b class="font-medium">No keys yet.</b> <span class="text-muted-foreground">Create one above, then add it to your AI app.</span></span><a class="btn btn-primary btn-sm" href="#create-key"><Plus class="size-3.5" />Create a key</a></div></td></tr>{/each}
		</tbody>
	</table>
</div>

<h2 class="mt-6 mb-1 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-gray" aria-hidden="true"><History class="size-3.5" /></span>Agent activity</h2>
<p class="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground">Changes made by agents, and permission changes · newest first <InfoTip label="What is logged" text="Every change an agent made through the MCP, and every time a key or sign-in was given or taken away the right to make changes." /></p>
<div class="card overflow-x-auto">
	<table class="w-full">
		<thead><tr><th class="th">When</th><th class="th">What</th><th class="th">Site</th><th class="th">Details</th></tr></thead>
		<tbody>
			{#each data.activity as a}
				<tr>
					<td class="td whitespace-nowrap text-xs text-muted-foreground">{ago(a.at)}</td>
					<td class="td text-xs"><code>{a.action.replace(/^mcp\./, '')}</code></td>
					<td class="td text-xs"><span class="pii">{a.siteId ? nameOf(a.siteId) : ''}</span></td>
					<td class="td max-w-[40rem] truncate text-xs text-muted-foreground"><span class="pii" title={a.detail ?? ''}>{a.detail ?? ''}</span></td>
				</tr>
			{:else}<tr><td class="td" colspan="4"><div class="flex flex-wrap items-center justify-center gap-x-2 py-2 text-sm"><History class="size-4 text-muted-foreground" aria-hidden="true" /><b class="font-medium">Nothing yet.</b><span class="text-muted-foreground">Changes an app makes through a key with the submit permission show up here.</span></div></td></tr>{/each}
		</tbody>
	</table>
</div>
