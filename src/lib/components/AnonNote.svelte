<script lang="ts">
	import { fmtPct } from '$lib/format';
	/**
	 * Why a table built from searches adds up to less than the Overview: Search Console keeps some searches private (anonymised),
	 * and their clicks count in the site's totals but in no search or page row. Shown on every tab that reads the search rows.
	 */
	let { share }: { share: number | null } = $props();
</script>

{#if share != null && share >= 0.005}
	<p class="mb-2 text-xs text-muted-foreground"><span class="tnum">{fmtPct(share, 0)}</span> of clicks come from searches Google keeps private, so the figures here add up to less than the Overview's.</p>
{/if}
