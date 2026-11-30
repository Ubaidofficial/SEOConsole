<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Inbox } from '@lucide/svelte';
	import type { Icon } from '$lib/icons';
	/**
	 * A page whose source is not connected yet: instead of a bare empty card, a faded sketch of what the page will show (a chart, bars,
	 * gauges or a table, drawn from fixed shapes, never real data) behind the card that says what to connect and has the button. It
	 * makes the reason to connect visible. The sketch is decoration only (aria-hidden), so screen readers read just the card.
	 */
	let { icon = Inbox, title, text = '', tone = 'violet', kind = 'lines', children }: { icon?: Icon; title: string; text?: string; tone?: string; kind?: 'lines' | 'bars' | 'gauges' | 'table'; children?: Snippet } = $props();
	const Glyph = $derived(icon);
	// fixed, made-up shapes: the same every time, and obviously a sketch
	const LINE = [42, 48, 45, 55, 52, 60, 58, 66, 61, 70, 68, 75, 72, 80];
	const LINE2 = [30, 32, 35, 33, 38, 41, 39, 44, 47, 45, 50, 52, 55, 54];
	const BARS = [82, 64, 55, 47, 38, 30, 22];
	const pts = (v: number[]) => v.map((y, i) => `${(i / (v.length - 1)) * 400},${120 - y}`).join(' ');
</script>

<div class="card relative overflow-hidden">
	<div class="pointer-events-none absolute inset-0 p-6 opacity-[0.28] blur-[1.5px] select-none" aria-hidden="true">
		{#if kind === 'lines'}
			<div class="mb-4 grid grid-cols-3 gap-3">{#each [0, 1, 2] as i}<div class="h-14 rounded-lg bg-muted"><div class="m-3 h-3 w-16 rounded bg-[color:var(--muted-foreground)] opacity-40"></div><div class="mx-3 h-4 w-24 rounded bg-[color:var(--foreground)] opacity-30"></div></div>{/each}</div>
			<svg viewBox="0 0 400 120" class="h-40 w-full" preserveAspectRatio="none"><polyline points={pts(LINE)} fill="none" stroke="var(--chart-1)" stroke-width="3" /><polyline points={pts(LINE2)} fill="none" stroke="var(--chart-2)" stroke-width="3" /></svg>
		{:else if kind === 'bars'}
			<div class="space-y-3 pt-2">{#each BARS as w}<div><div class="mb-1 h-3 rounded bg-muted" style="width:{30 + w / 3}%"></div><div class="h-2.5 rounded-full" style="width:{w}%; background:var(--chart-1)"></div></div>{/each}</div>
		{:else if kind === 'gauges'}
			<div class="grid grid-cols-3 gap-6 pt-6">{#each [78, 62, 91] as v}<svg viewBox="0 0 42 42" class="mx-auto size-28"><circle cx="21" cy="21" r="15.9" fill="none" stroke="var(--muted)" stroke-width="5" /><circle cx="21" cy="21" r="15.9" fill="none" stroke="var(--good)" stroke-width="5" stroke-dasharray="{v} {100 - v}" stroke-dashoffset="25" /></svg>{/each}</div>
		{:else}
			<div class="space-y-2 pt-2">{#each BARS as w, i}<div class="flex items-center gap-4"><div class="h-3 flex-1 rounded bg-muted" style="max-width:{40 + w / 2}%"></div><div class="h-3 w-12 rounded bg-muted"></div><div class="h-3 w-16 rounded" style="background:color-mix(in oklab, var(--chart-1) {60 - i * 6}%, transparent)"></div></div>{/each}</div>
		{/if}
	</div>
	<div class="relative flex min-h-72 items-center justify-center px-4 py-10">
		<div class="flex max-w-md flex-col items-center gap-2 rounded-2xl border bg-card/90 px-6 py-6 text-center shadow-sm backdrop-blur-sm">
			<span class="ibadge ibadge-lg tone-{tone}" aria-hidden="true"><Glyph class="size-5" /></span>
			<div class="text-sm font-medium">{title}</div>
			{#if text}<div class="text-xs text-muted-foreground">{text}</div>{/if}
			{#if children}<div class="mt-1 flex flex-wrap items-center justify-center gap-2">{@render children()}</div>{/if}
		</div>
	</div>
</div>
