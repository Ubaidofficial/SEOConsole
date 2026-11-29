<script lang="ts">
	/**
	 * One value on a ring: a score out of 100, or a share (done of all, matched of all). The arc length is the value; the number in the
	 * middle says it too, so nothing depends on the colour. The colour follows the grade unless one is given.
	 */
	let { value, max = 100, size = 72, label = '', sub = '', color = null, stroke = 4.5, title = '' }: { value: number | null; max?: number; size?: number; label?: string; sub?: string; color?: string | null; stroke?: number; title?: string } = $props();
	const R = 15.915; // circumference 100, so dash lengths are percentages
	const pct = $derived(value == null || max <= 0 ? 0 : Math.max(0, Math.min(100, (value / max) * 100)));
	const tone = $derived(color ?? (value == null ? 'var(--muted-foreground)' : pct >= 85 ? 'var(--good)' : pct >= 60 ? 'var(--warn)' : 'var(--bad)'));
	const text = $derived(label || (value == null ? '–' : String(Math.round(value))));
	const big = $derived(size >= 56);
</script>

<svg width={size} height={size} viewBox="0 0 42 42" role="img" aria-label={title || `${text}${sub ? ' ' + sub : ''}`} class="shrink-0">
	<circle cx="21" cy="21" r={R} fill="none" stroke="var(--muted)" stroke-width={stroke} />
	{#if pct > 0}<circle cx="21" cy="21" r={R} fill="none" stroke={tone} stroke-width={stroke} stroke-linecap="round" stroke-dasharray="{pct} {100 - pct}" stroke-dashoffset="25" class="ring-arc" />{/if}
	<text x="21" y={big && sub ? 22 : 24.5} text-anchor="middle" font-size={big ? (text.length > 3 ? 8.5 : 10.5) : text.length > 2 ? 11 : 13} font-weight="600" fill="var(--foreground)" class="tnum">{text}</text>
	{#if big && sub}<text x="21" y="28.5" text-anchor="middle" font-size="4.6" fill="var(--muted-foreground)">{sub}</text>{/if}
</svg>

<style>
	.ring-arc { transition: stroke-dasharray 0.6s ease; }
	@media (prefers-reduced-motion: reduce) { .ring-arc { transition: none; } }
</style>
