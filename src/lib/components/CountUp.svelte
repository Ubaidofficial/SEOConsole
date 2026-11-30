<script lang="ts">
	import { Tween } from 'svelte/motion';
	import { cubicOut } from 'svelte/easing';
	import { isHydrated, ms } from '$lib/motion';
	/**
	 * A number that counts to its value: from `from` (0 by default) when the page is reached inside the app, and from the old
	 * value whenever it changes (a new period, a sync). On the first page load it simply shows the value (see motion.ts). Screen
	 * readers get the final value only, never the numbers in between. Pass `from={value}` for figures where counting up from 0
	 * means nothing (an average position): they then animate only when they change.
	 */
	let { value, format = (n: number) => Math.round(n).toLocaleString('en-US'), from = 0, duration = 700 }: { value: number; format?: (n: number) => string; from?: number; duration?: number } = $props();
	// the starting point is read once, on purpose: later changes animate from wherever the number is
	// svelte-ignore state_referenced_locally
	const t = new Tween(isHydrated() ? from : value, { duration: () => ms(duration), easing: cubicOut });
	$effect(() => {
		t.target = value;
	});
</script>

<!-- relative: the sr-only copy is absolutely positioned, and must not escape a sideways-scrolling row and widen the page -->
<span class="relative"><span aria-hidden="true">{format(t.current)}</span><span class="sr-only">{format(value)}</span></span>
