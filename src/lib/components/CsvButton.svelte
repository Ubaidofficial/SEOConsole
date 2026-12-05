<script lang="ts">
	import { Download } from '@lucide/svelte';
	import { downloadCsv } from '$lib/csv';
	/** A "Download CSV" button for a list that is not a DataTable; `rows` is read when pressed, so it always saves what is listed now. */
	let { name, header, rows, label = 'CSV', title = 'Download this list as CSV' }: { name: string; header: string[]; rows: () => unknown[][]; label?: string; title?: string } = $props();
</script>

<button type="button" class="btn btn-sm" {title} onclick={() => downloadCsv(name, header, rows())}><Download class="size-3.5" aria-hidden="true" />{label}</button>
