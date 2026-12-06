<script lang="ts">
	import { fmtWhen } from '$lib/format';
	/**
	 * A time, labelled with its zone. The server renders it in UTC (saying so); once the page runs in the browser it switches to the
	 * viewer's own time zone.
	 */
	let { ms, what = 'datetime' }: { ms: number; what?: 'time' | 'datetime' } = $props();
	let local = $state(false);
	$effect(() => void (local = true));
	const text = $derived(fmtWhen(ms, what, local ? undefined : 'UTC'));
</script>

<time datetime={new Date(ms).toISOString()}>{text}</time>
