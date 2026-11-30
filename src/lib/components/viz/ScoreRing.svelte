<script lang="ts">
	import { Tween } from 'svelte/motion';
	import { cubicOut } from 'svelte/easing';
	import { isHydrated, ms } from '$lib/motion';
	/**
	 * One value on a ring: a score out of 100, or a share (done of all, matched of all). The arc length is the value; the number in the
	 * middle says it too, so nothing depends on the colour. The colour follows the grade unless one is given. The arc draws round when
	 * the ring appears and moves when the value changes; the number in the middle counts with it. A fixed `label` (such as "11/13")
	 * is printed as is, unless `count` gives a number to count to instead.
	 */
	let { value, max = 100, size = 72, label = '', count = null, sub = '', color = null, stroke = 4.5, title = '' }: { value: number | null; max?: number; size?: number; label?: string; count?: number | null; sub?: string; color?: string | null; stroke?: number; title?: string } = $props();
	const R = 15.915; // circumference 100, so dash lengths are percentages
	const pct = $derived(value == null || max <= 0 ? 0 : Math.max(0, Math.min(100, (value / max) * 100)));
	const tone = $derived(color ?? (value == null ? 'var(--muted-foreground)' : pct >= 85 ? 'var(--good)' : pct >= 60 ? 'var(--warn)' : 'var(--bad)'));
	/** the number in the middle: `count` when given, else the value itself (when there is no fixed label) */
	const target = $derived(count ?? (label ? null : value));
	// read once on purpose: later changes animate from wherever the number is
	// svelte-ignore state_referenced_locally
	const shown = new Tween(isHydrated() ? 0 : (target ?? 0), { duration: () => ms(700), easing: cubicOut });
	$effect(() => {
		if (target != null) shown.target = target;
	});
	const text = $derived(target != null ? String(Math.round(shown.current)) : label || (value == null ? '–' : String(Math.round(value))));
	const final = $derived(target != null ? String(Math.round(target)) : text);
	const big = $derived(size >= 56);
</script>

<svg width={size} height={size} viewBox="0 0 42 42" role="img" aria-label={title || `${final}${sub ? ' ' + sub : ''}`} class="shrink-0">
	<circle cx="21" cy="21" r={R} fill="none" stroke="var(--muted)" stroke-width={stroke} />
	{#if pct > 0}<circle cx="21" cy="21" r={R} fill="none" stroke={tone} stroke-width={stroke} stroke-linecap="round" stroke-dasharray="{pct} {100 - pct}" stroke-dashoffset="25" class="ring-arc draw-arc" />{/if}
	<text x="21" y={big && sub ? 22 : 24.5} text-anchor="middle" font-size={big ? (final.length > 3 ? 8.5 : 10.5) : final.length > 2 ? 11 : 13} font-weight="600" fill="var(--foreground)" class="tnum">{text}</text>
	{#if big && sub}<text x="21" y="28.5" text-anchor="middle" font-size="4.6" fill="var(--muted-foreground)">{sub}</text>{/if}
</svg>

<style>
	.ring-arc { transition: stroke-dasharray 0.6s ease; }
	@media (prefers-reduced-motion: reduce) { .ring-arc { transition: none; } }
</style>
