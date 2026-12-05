<script lang="ts">
	import { periodQuery } from '$lib/periodlink';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import Verdict from '$lib/components/Verdict.svelte';
	import Delta from '$lib/components/Delta.svelte';
	import { ChartNoAxesGantt, CalendarRange } from '@lucide/svelte';
	import DataTable from '$lib/components/DataTable.svelte';
	import Dumbbell from '$lib/components/viz/Dumbbell.svelte';
	import DecayMap from '$lib/components/viz/DecayMap.svelte';
	import FindingButtons from '$lib/components/FindingButtons.svelte';
	import { page } from '$app/state';
	import { textFilter } from '$lib/textfilter';
	let { data } = $props();
	const yoy = $derived(data.mode === 'yoy');
	const link = (m: string) => { const u = new URL(page.url); u.searchParams.set('mode', m); return u.pathname + u.search; };
	/** rows not yet marked Done or Snoozed: the headline counts only these */
	const openRows = $derived(data.rows.filter((r) => !r.state));
	const handled = $derived(data.rows.length - openRows.length);
	const specific = $derived(openRows.filter((r) => r.scope === 'page-specific').length);
	/** decaying pages that robots.txt now blocks: the fix is the rule, not the content */
	const robots = $derived(openRows.filter((r) => r.robots));
	const pathOf = (u: string) => { try { return new URL(u).pathname; } catch { return u; } };
	/** the biggest losses first, as before -> now dots on one scale */
	const bells = $derived([...data.rows].sort((a, b) => b.lostClicks - a.lostClicks).map((r) => ({ label: pathOf(r.page), before: r.prevClicks, after: r.clicks, href: r.page, pii: true })));
	/** the page that lost the most clicks, named in the opening sentence */
	const worst = $derived(openRows.length ? openRows.reduce((a, r) => (r.lostClicks > a.lostClicks ? r : a)) : null);
	/** the row whose lost searches are shown below the table */
	let lostFor = $state<string | null>(null);
	let lost = $state<{ query: string; clicks: number; before: number; position: number | null; positionBefore: number | null }[] | null>(null);
	async function showLost(r: { page: string }) {
		if (lostFor === r.page) return void (lostFor = null);
		lostFor = r.page;
		lost = null;
		const w = data.window;
		const q = new URLSearchParams({ kind: 'lost', value: r.page, start: w.start, end: w.end, bstart: w.bStart, bend: w.bEnd });
		const res = await fetch(`/sites/${page.params.id}/history?${q}`).catch(() => null);
		if (lostFor === r.page) lost = res?.ok ? await res.json() : [];
	}
	const cols = $derived([
		{ key: 'page', label: 'Page', type: 'link' as const },
		{ key: 'lostClicks', label: 'Lost clicks', type: 'int' as const },
		{ key: 'deltaPct', label: 'Δ clicks', type: 'delta' as const },
		{ key: 'relativeDeltaPct', label: 'vs site', type: 'delta' as const, phone: false, title: 'Page change minus whole-site change' },
		...(yoy ? [] : [{ key: 'yoyDeltaPct', label: 'vs last year', type: 'delta' as const, phone: false }]),
		{ key: 'prevClicks', label: yoy ? 'Last year' : 'Before', type: 'int' as const, phone: false },
		{ key: 'clicks', label: 'Now', type: 'int' as const, phone: false },
		{ key: 'positionPrev', label: 'Pos before', type: 'pos' as const, phone: false },
		{ key: 'positionNow', label: 'Pos now', type: 'pos' as const },
		{ key: 'scope', label: 'Scope', type: 'text' as const, phone: false }
	]);
</script>

<PageHeader tab="/decay" title="Decay" lead="Pages that lost clicks, and passed a significance test.">
	<p>Pages that lost 25%+ of clicks versus the {yoy ? 'same period a year earlier' : 'previous period'} <i>and</i> pass a significance test (a ±2σ Poisson check), so ordinary noise on low-traffic pages is ignored.
	Whole-site change over the period: <Delta value={data.siteDelta} />.
	“site-wide” means the page fell with the whole site (look at seasonality or a site-level issue); “page-specific” means it fell more than the site did.
	{#if !data.hasYear}{yoy ? 'The year view' : 'Year-over-year'} needs 12+ months of stored history; it will appear once the backfill reaches that far.{/if}</p>
	{#snippet actions()}
		<div class="seg">
			<a class="seg-item {yoy ? '' : 'seg-on'}" aria-current={yoy ? undefined : 'page'} href={link('period')}>vs the previous period</a>
			<a class="seg-item {yoy ? 'seg-on' : ''}" aria-current={yoy ? 'page' : undefined} href={link('yoy')} title="The same weekdays one year earlier: catches the slow slide a month-on-month view misses">vs the same time last year</a>
		</div>
	{/snippet}
</PageHeader>
{#if worst}
	<Verdict tone={specific ? 'bad' : 'warn'} detail="{openRows.length} decaying page{openRows.length === 1 ? '' : 's'} to look at · {specific} page-specific{specific ? '' : ': they fell with the whole site'}{handled ? ` · ${handled} already done or snoozed` : ''}">{openRows.length} page{openRows.length === 1 ? '' : 's'} lost {(openRows.reduce((a, r) => a + r.lostClicks, 0)).toLocaleString('en-US')} clicks; start with <span class="pii">{pathOf(worst.page)}</span>.</Verdict>
{:else if !data.comparable && data.reason}
	<Verdict tone="warn" text="Decay can't be measured yet." detail={data.reason} />
{:else if handled}
	<Verdict tone="good" text="Every decaying page here is marked done or snoozed." detail="{handled} page{handled === 1 ? '' : 's'}; they come back on the Actions list if still detected later." />
{:else if data.map.rows.length}
	<Verdict tone="good" text="No page lost more than 25% of its clicks beyond noise: nothing to do here." />
{/if}
{#if robots.length}<p class="mb-4 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm">robots.txt blocks {robots.length === 1 ? 'one of these pages' : `${robots.length} of these pages`} from Googlebot (<span class="pii">{robots.slice(0, 3).map((r) => `${pathOf(r.page)} · ${r.robots}`).join('; ')}</span>{robots.length > 3 ? '; …' : ''}). Fix the rule on the <a class="underline" href="/sites/{page.params.id}/sitemaps#robots">Sitemaps tab</a> before refreshing content.</p>{/if}
{#if bells.length}<section class="card mb-4 p-4"><h3 class="mb-3 flex items-center gap-2 text-sm font-medium"><span class="ibadge ibadge-sm tone-amber" aria-hidden="true"><ChartNoAxesGantt class="size-3.5" /></span>Clicks {yoy ? 'a year ago' : 'before'} and now, biggest losses first</h3><Dumbbell rows={bells} better="up" beforeLabel={yoy ? 'a year ago' : 'before'} afterLabel="now" /></section>{/if}
{#if data.map.rows.length}
<details class="card mb-4 p-4" open={!data.rows.length}>
	<summary class="cursor-pointer text-sm font-medium select-none"><span class="ibadge ibadge-sm tone-amber mr-1.5 align-middle" aria-hidden="true"><CalendarRange class="size-3.5" /></span>Decay map: your biggest pages, week by week <span class="font-normal text-muted-foreground">· last {data.map.weeks.length} weeks</span></summary>
	<p class="mt-1 mb-3 text-xs text-muted-foreground">Each row is shaded against that page's own best week, so a slow slide shows as a row fading to the right, even on pages too small to pass the significance test above.</p>
	<DecayMap weeks={data.map.weeks} rows={data.map.rows} />
</details>
{/if}
<DataTable rows={data.rows} {cols} sortKey="lostClicks" name="decay" onRowClick={showLost} empty={data.comparable ? "No significant decay. Nothing lost more than 25% with statistical confidence." : "Nothing to compare with yet."}>
	{#snippet rowActions(r)}<FindingButtons siteId={Number(page.params.id)} key={r.key} status={r.state} page={r.page} title="{pathOf(r.page)} lost {r.lostClicks} clicks" />{/snippet}
</DataTable>
{#if data.rows.length && !lostFor}<p class="mt-2 text-xs text-muted-foreground">Select a row to see the searches that page lost.</p>{/if}
{#if lostFor}
	<section class="card mt-4 p-4" aria-live="polite">
		<h3 class="mb-2 flex items-center gap-2 text-sm font-medium"><span class="min-w-0 truncate">Searches <span class="pii">{pathOf(lostFor)}</span> lost</span><button type="button" class="btn btn-ghost btn-xs ml-auto" onclick={() => (lostFor = null)}>Close</button></h3>
		{#if lost === null}<p class="text-sm text-muted-foreground">Loading…</p>
		{:else if !lost.length}<p class="text-sm text-muted-foreground">No single search lost clicks: the loss is spread over searches too small for Search Console to list one by one.</p>
		{:else}
			<table class="w-full text-sm">
				<thead><tr class="text-left text-xs text-muted-foreground"><th class="py-1 font-medium">Search</th><th class="py-1 text-right font-medium">{yoy ? 'Last year' : 'Before'}</th><th class="py-1 text-right font-medium">Now</th><th class="py-1 text-right font-medium">Position</th></tr></thead>
				<tbody>
					{#each lost as q (q.query)}
						<tr class="border-t border-border/60"><td class="pii py-1"><a class="hover:underline" href="/sites/{page.params.id}/queries?re={encodeURIComponent(textFilter('exact', q.query)!.pattern)}&{periodQuery(page.url, data.days)}">{q.query}</a></td><td class="py-1 text-right tabular-nums">{q.before.toLocaleString('en-US')}</td><td class="py-1 text-right tabular-nums">{q.clicks.toLocaleString('en-US')}</td><td class="py-1 text-right tabular-nums text-muted-foreground">{q.positionBefore?.toFixed(1) ?? '–'} → {q.position?.toFixed(1) ?? 'not shown'}</td></tr>
					{/each}
				</tbody>
			</table>
		{/if}
	</section>
{/if}
