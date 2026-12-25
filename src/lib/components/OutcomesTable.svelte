<script lang="ts">
	/**
	 * "Did it work?": each finding marked done, measured on its page or search over the 28 days after, against the rest of its site
	 * over the same days. `site` adds a site column for lists that mix sites.
	 */
	type Row = { key: string; doneOn: string; title: string; scope: string; stillDetected: boolean | null; clicksBefore: number; clicksAfter: number | null; expectedAfter: number | null; verdict: string; measuredThrough: string; site?: string; resolvedBy?: 'person' | 'auto' };
	let { outcomes, site = false }: { outcomes: Row[]; site?: boolean } = $props();
</script>

<details class="mt-6">
	<summary class="cursor-pointer text-sm font-medium">Did it work? ({outcomes.filter((o) => o.verdict !== 'pending').length} measured, {outcomes.filter((o) => o.verdict === 'pending').length} waiting)</summary>
	<p class="mt-2 text-xs text-muted-foreground">Each item marked done is measured on its page or search over the 28 days after, against the rest of the site over the same days. Items about the whole site have no control.</p>
	<div class="mt-2 overflow-x-auto"><table class="w-full text-sm">
		<thead><tr><th class="th">Finding</th>{#if site}<th class="th">Site</th>{/if}<th class="th">Done</th><th class="th text-right">Clicks before</th><th class="th text-right">After</th><th class="th text-right" title="What it would have had moving like the rest of the site">Expected</th><th class="th">Verdict</th></tr></thead>
		<tbody>{#each outcomes as o (o.key + o.doneOn + (o.site ?? ''))}
			<tr><td class="td"><span class={o.scope === 'site' ? '' : 'pii'}>{o.title}</span>{#if o.stillDetected}<div class="text-[11px] text-warn">still detected</div>{/if}{#if o.resolvedBy === 'auto'}<div class="text-[11px] text-muted-foreground" title="Left the list without anyone pressing Done; measured from the last day it was seen">fixed without Done</div>{/if}</td>{#if site}<td class="td pii text-xs whitespace-nowrap">{o.site}</td>{/if}<td class="td whitespace-nowrap text-xs">{o.doneOn}</td>
				<td class="td text-right tabular-nums">{o.clicksBefore}</td><td class="td text-right tabular-nums">{o.clicksAfter ?? '–'}</td><td class="td text-right tabular-nums">{o.expectedAfter ?? '–'}</td>
				<td class="td whitespace-nowrap text-xs">{#if o.verdict === 'pending'}<span class="text-muted-foreground">waiting until {o.measuredThrough}</span>{:else if o.verdict === 'improved'}<span class="text-good">▲ improved</span>{:else if o.verdict === 'worse'}<span class="text-bad">▼ worse</span>{:else if o.verdict === 'too-little-data'}<span class="text-muted-foreground">too few clicks to tell</span>{:else}no clear change{/if}</td></tr>
		{/each}</tbody>
	</table></div>
</details>
