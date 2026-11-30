<script lang="ts">
	/**
	 * The small filled trend under a headline number (the KPI tiles on the dashboard and a site's Overview), so the shape of the
	 * period reads at a glance before any chart below. Decoration for a number that is already printed, so it has no hover: the
	 * charts further down carry the day-by-day readout. `invert` flips the scale for a metric where lower is better (average
	 * position), so up always means better. Zeros in a position series are days without impressions and are skipped.
	 */
	let { values, color = 'var(--chart-1)', invert = false, height = 30, label = '' }: { values: number[]; color?: string; invert?: boolean; height?: number; label?: string } = $props();
	const uid = $props.id();
	const W = 200;
	const geom = $derived.by(() => {
		const pts = values.map((v, i) => [i, v] as const).filter(([, v]) => Number.isFinite(v) && (!invert || v > 0));
		if (pts.length < 2) return null;
		const ys = pts.map(([, v]) => v);
		const lo = Math.min(...ys);
		const hi = Math.max(...ys);
		const span = hi - lo || 1;
		const n = values.length - 1 || 1;
		const xy = pts.map(([i, v]) => {
			const t = (v - lo) / span; // 0 at the lowest value, 1 at the highest
			return [(i / n) * W, 2 + (invert ? t : 1 - t) * (height - 4)] as const;
		});
		const line = xy.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join('');
		return { line, area: `${line}L${xy[xy.length - 1][0].toFixed(1)},${height}L${xy[0][0].toFixed(1)},${height}Z` };
	});
</script>

{#if geom}
	<svg viewBox="0 0 {W} {height}" preserveAspectRatio="none" class="reveal-x block w-full overflow-visible" style="height:{height}px;color:{color}" role="img" aria-label={label || 'Trend over the period'}>
		<defs>
			<linearGradient id="kpi-{uid}" x1="0" y1="0" x2="0" y2="1">
				<stop offset="0%" stop-color="currentColor" stop-opacity="0.22" />
				<stop offset="100%" stop-color="currentColor" stop-opacity="0" />
			</linearGradient>
		</defs>
		<path d={geom.area} fill="url(#kpi-{uid})" />
		<path d={geom.line} fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
	</svg>
{/if}
