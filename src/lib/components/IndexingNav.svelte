<script lang="ts">
	import { page } from '$app/state';
	import { INDEXING_HUB } from '$lib/explain';
	import { TAB_ICON } from '$lib/icons';
	import type { HubStatus } from '$lib/server/indexhub';

	/**
	 * The Indexing hub's sub-navigation: the six indexing pages as one place, each with what it has waiting (pages not indexed, the
	 * Request list, sitemap errors, IndexNow set up or not), so you can see where to go without opening each. Plain links: every
	 * page keeps its own address, and the buttons elsewhere that post to them keep working.
	 */
	let { base, days, hub = null }: { base: string; days: number; hub?: HubStatus | null } = $props();
	const TONE = { good: 'text-good', warn: 'text-warn', bad: 'text-bad', muted: 'text-muted-foreground' } as const;
	const DOT = { good: 'var(--good)', warn: 'var(--warn)', bad: 'var(--bad)', muted: 'var(--muted-foreground)' } as const;
	const on = (t: string) => page.url.pathname.startsWith(base + t);
	// On a phone the strip scrolls: keep the open page's tab in view, and fade an edge while more tabs sit past it.
	let strip = $state<HTMLElement>();
	let fadeL = $state(false);
	let fadeR = $state(false);
	function edges() {
		if (!strip) return;
		fadeL = strip.scrollLeft > 2;
		fadeR = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2;
	}
	$effect(() => {
		void page.url.pathname;
		if (!strip) return;
		const cur = strip.querySelector<HTMLElement>('[aria-current="page"]');
		if (cur) strip.scrollLeft = Math.max(0, cur.offsetLeft - (strip.clientWidth - cur.offsetWidth) / 2);
		edges();
	});
</script>

<svelte:window onresize={edges} />
<nav bind:this={strip} onscroll={edges} class="fade-edges relative -mt-1 mb-4 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" style="--fade-l:{fadeL ? 28 : 0}px; --fade-r:{fadeR ? 28 : 0}px" aria-label="Indexing">
	<div class="seg !flex-nowrap">
		{#each INDEXING_HUB as [t, label, about] (t)}
			{@const b = hub?.[t as keyof HubStatus]}
			{@const I = TAB_ICON[t]}
			<a href="{base}{t}?days={days}" aria-current={on(t) ? 'page' : undefined} title={b ? `${about}. ${b.title}` : about} class="seg-item inline-flex items-center gap-1.5 whitespace-nowrap {on(t) ? 'seg-on' : ''}">
				{#if I}<I class="size-3.5 opacity-70" aria-hidden="true" />{/if}{label}
				{#if b}<span class="inline-flex items-center gap-1 text-[11px] font-normal {TONE[b.tone]}"><span class="size-1.5 rounded-full" style="background:{DOT[b.tone]}" aria-hidden="true"></span>{b.text}</span>{/if}
			</a>
		{/each}
	</div>
</nav>
