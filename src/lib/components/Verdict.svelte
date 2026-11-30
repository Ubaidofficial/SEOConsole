<script lang="ts">
	import type { Snippet } from 'svelte';
	import { CircleAlert, CircleCheck, Info, TriangleAlert } from '@lucide/svelte';
	/**
	 * The one sentence a page opens with: what the numbers below add up to, so nobody has to read every card to know whether to act
	 * ("Clicks are −1%, within noise: change nothing"). The tone sets the icon and a faint tint: good (nothing to do), warn (worth a
	 * look), bad (act), info (neutral). The sentence comes from the page's own data, as a `text` string or as children (for a link or
	 * a bold number inside it); `detail` is an optional short second line.
	 */
	let { tone = 'info', text = '', detail = '', children, class: cls = '' }: { tone?: 'good' | 'warn' | 'bad' | 'info'; text?: string; detail?: string; children?: Snippet; class?: string } = $props();
	const ICON = { good: CircleCheck, warn: TriangleAlert, bad: CircleAlert, info: Info } as const;
	const TONE = { good: 'green', warn: 'amber', bad: 'red', info: 'blue' } as const;
	const Glyph = $derived(ICON[tone]);
</script>

<div class="tone-{TONE[tone]} mb-4 flex items-start gap-3 rounded-xl border px-4 py-3 {cls}" style="background: color-mix(in oklab, var(--tone) 6%, var(--card)); border-color: color-mix(in oklab, var(--tone) 22%, var(--border))" role="status">
	<span class="ibadge ibadge-sm tone-{TONE[tone]} mt-0.5 shrink-0" aria-hidden="true"><Glyph class="size-3.5" /></span>
	<div class="min-w-0">
		<p class="text-[15px] leading-snug font-medium">{#if children}{@render children()}{:else}{text}{/if}</p>
		{#if detail}<p class="mt-0.5 text-xs text-muted-foreground">{detail}</p>{/if}
	</div>
</div>
