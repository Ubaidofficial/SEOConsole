<script lang="ts">
	import { periodQuery } from '$lib/periodlink';
	import { page } from '$app/state';
	import DataTable from '$lib/components/DataTable.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import Delta from '$lib/components/Delta.svelte';
	import { Smartphone, Globe } from '@lucide/svelte';
	import SegBar from '$lib/components/viz/SegBar.svelte';
	import BarList from '$lib/components/viz/BarList.svelte';
	import AnonNote from '$lib/components/AnonNote.svelte';
	const DEVICE_NAME: Record<string, string> = { MOBILE: 'Phone', DESKTOP: 'Desktop', TABLET: 'Tablet' };
	// devices keep a fixed colour each (identity, not rank), so the bar reads the same on every site
	const DEVICE_COLOR: Record<string, string> = { MOBILE: 'var(--chart-1)', DESKTOP: 'var(--chart-2)', TABLET: 'var(--chart-3)' };
	let { data } = $props();
	/** The opening sentence: the biggest device and country, each with its share of clicks and its change against the period before. */
	const top = (rows: typeof data.devices) => {
		const total = rows.reduce((a, r) => a + Number(r.clicks), 0);
		const r = rows.reduce<(typeof rows)[number] | null>((b, x) => (!b || Number(x.clicks) > Number(b.clicks) ? x : b), null);
		return r && total ? { key: String(r.key), share: Math.round((Number(r.clicks) / total) * 100), delta: (r.clicksDelta as number | null) ?? null } : null;
	};
	const topDevice = $derived(top(data.devices));
	const topCountry = $derived(top(data.countries));
	/** Each row opens the Queries tab filtered to that device or country, for the same period. */
	const mk = (label: string, param: 'device' | 'country') => [
		{ key: 'name', label, type: 'text' as const, title: `Open the searches from this ${param}`, href: (r: Record<string, any>) => `/sites/${page.params.id}/queries?${param}=${encodeURIComponent(param === 'country' ? String(r.key).toLowerCase() : String(r.key))}&${periodQuery(page.url, data.days)}` },
		{ key: 'clicks', label: 'Clicks', type: 'int' as const },
		{ key: 'clicksDelta', label: 'Δ %', title: 'Change in clicks compared with the previous period of the same length (for example +9.5% = 9.5% more clicks than before). A dash means fewer than 10 clicks before, or that the period before is not stored.', type: 'delta' as const },
		{ key: 'impressions', label: 'Impressions', type: 'int' as const },
		{ key: 'ctr', label: 'CTR', type: 'pct' as const },
		{ key: 'position', label: 'Position', type: 'pos' as const }
	];
</script>

<PageHeader tab="/segments" title="Segments" lead="Clicks and impressions split by device and by country." />
<AnonNote share={data.anonShare} />

{#if topDevice}
	<Verdict tone="info">{DEVICE_NAME[topDevice.key] ?? topDevice.key} brings {topDevice.share}% of clicks{#if topDevice.delta != null}{' '}<Delta value={topDevice.delta} />{/if}{#if topCountry}; the biggest country, {topCountry.key.toUpperCase()}, {topCountry.share}%{#if topCountry.delta != null}{' '}<Delta value={topCountry.delta} />{/if}{/if}.</Verdict>
{/if}
<div class="snap-row mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
	<section class="card p-4"><h3 class="mb-3 flex items-center gap-2 text-sm font-medium"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><Smartphone class="size-3.5" /></span>Clicks by device</h3>
		<SegBar title="Clicks by device" format={(v) => `${v.toLocaleString('en-US')} clicks`} parts={[...data.devices].sort((a, b) => ['MOBILE', 'DESKTOP', 'TABLET'].indexOf(String(a.key)) - ['MOBILE', 'DESKTOP', 'TABLET'].indexOf(String(b.key))).map((d) => ({ label: DEVICE_NAME[String(d.key)] ?? String(d.key), value: Number(d.clicks), color: DEVICE_COLOR[String(d.key)] ?? 'var(--muted-foreground)' }))} /></section>
	<section class="card p-4"><h3 class="mb-3 flex items-center gap-2 text-sm font-medium"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><Globe class="size-3.5" /></span>Clicks by country, top 6</h3>
		<BarList limit={6} items={data.countries.map((c) => ({ label: String(c.key).toUpperCase(), value: Number(c.clicks) }))} /></section>
</div>
<div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
	<section><h3 class="mb-2 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><Smartphone class="size-3.5" /></span>Devices</h3><DataTable rows={data.devices} cols={mk('Device', 'device')} sortKey="clicks" filterable={false} /></section>
	<section><h3 class="mb-2 flex items-center gap-2 font-medium"><span class="ibadge ibadge-sm tone-blue" aria-hidden="true"><Globe class="size-3.5" /></span>Countries</h3><DataTable rows={data.countries} cols={mk('Country', 'country')} sortKey="clicks" pageSize={25} /></section>
</div>
