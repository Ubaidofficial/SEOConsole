<script lang="ts" generics="Row extends Record<string, any>">
	import { ArrowDown, ArrowUp, Check, ChevronLeft, ChevronRight, ChevronsUpDown, Copy, Download, Inbox, Maximize2, Minimize2, Search } from '@lucide/svelte';
	import { fmtDur, fmtInt, fmtMoney, fmtPct, fmtPos, fmtSigned } from '$lib/format';
	import { privacy } from '$lib/privacy.svelte';
	import { Tip } from '$lib/components/ui/tooltip';
	import { COLUMN_HINT } from '$lib/explain';
	import Sparkline from '$lib/components/Sparkline.svelte';
	import SiteAvatar from '$lib/components/SiteAvatar.svelte';

	interface Col {
		key: string;
		label: string;
		/** 'spark': the value is an array of daily numbers, drawn as a small line (sorted by its total) */
		type?: 'text' | 'int' | 'pct' | 'pos' | 'delta' | 'link' | 'dur' | 'money' | 'spark';
		/** ISO 4217 code for a money column, e.g. USD. */
		currency?: string | null;
		/** A link column's address; on any other column, an in-app link the cell opens (same tab). */
		href?: (row: Row) => string;
		title?: string;
		width?: string;
		/** Blur this cell in privacy mode. Defaults to true for link columns (page URLs) and the "site" column. */
		pii?: boolean | ((row: Row) => boolean);
		/** Draw a faint in-cell bar proportional to the column maximum (for volume columns like clicks). */
		bar?: boolean;
		/** Columns with the same group name share a labelled header band and a faint tint (for example one band per data source). */
		group?: string;
		/** A CSS colour for the group's tint, such as "var(--c-google)". */
		groupColor?: string;
		/** Row key holding this metric's change as a fraction: shown as a small coloured arrow and percent next to the value. */
		deltaKey?: string;
		/** A site column: the site's id for this row, to show its logo (or letter) before the name. */
		siteId?: (row: Row) => number | null | undefined;
		/** Text to show for a link column instead of the address (the link still goes to the address). */
		display?: (row: Row) => string;
		/** false: left out on a phone-width screen, so the columns that matter fit without scrolling sideways (still in the CSV). */
		phone?: boolean;
	}

	let {
		rows,
		cols,
		sortKey = $bindable(cols[1]?.key ?? cols[0].key),
		sortDir = $bindable<'asc' | 'desc'>('desc'),
		pageSize = 50,
		onRowClick,
		empty = 'Nothing to show for this period.',
		filterable = true,
		tools = true,
		name = 'table',
		rowActions,
		initialFilter = ''
	}: {
		rows: Row[];
		cols: Col[];
		sortKey?: string;
		sortDir?: 'asc' | 'desc';
		pageSize?: number;
		onRowClick?: (row: Row) => void;
		empty?: string;
		filterable?: boolean;
		/** The copy, download and full-screen buttons above the table. */
		tools?: boolean;
		/** The file name of a download, without .csv. */
		name?: string;
		/** Buttons at the end of each row (Done, Snooze, Brief…): an extra column that is never sorted or exported. */
		rowActions?: import('svelte').Snippet<[Row]>;
		/** Text the filter box starts with (a link that opens the table on one row, such as ?q= on the Pages tab). */
		initialFilter?: string;
	} = $props();

	/**
	 * Full screen: the same table over the page, with more rows per page and "/" to jump to the filter (as Plausible's details view).
	 * Copy puts the rows as they are sorted and filtered on the clipboard, tab-separated so they paste into a spreadsheet as columns;
	 * Download saves the same rows as CSV. Both use the raw numbers, not the formatted text.
	 */
	let big = $state(false);
	let copied = $state(false);
	let filterBox = $state<HTMLInputElement>();
	const flat = (c: Col, v: unknown) => (c.type === 'spark' ? (Array.isArray(v) ? v.reduce((a: number, x) => a + (Number(x) || 0), 0) : '') : v ?? '');
	function lines(sep: string) {
		const esc = (v: unknown) => {
			const t = String(v ?? '');
			return sep === ',' && /[",\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t.replace(/[\t\n]/g, ' ');
		};
		return [cols.map((c) => esc(c.label)).join(sep), ...sorted.map((r) => cols.map((c) => esc(flat(c, r[c.key]))).join(sep))].join('\n');
	}
	async function copy() {
		try {
			await navigator.clipboard.writeText(lines('\t'));
			copied = true;
			setTimeout(() => (copied = false), 1500);
		} catch {
			/* the browser refused the clipboard (not a secure page, or no permission): nothing to undo */
		}
	}
	function download() {
		const url = URL.createObjectURL(new Blob([lines(',')], { type: 'text/csv;charset=utf-8' }));
		const a = Object.assign(document.createElement('a'), { href: url, download: `${name.replace(/[^\w.-]+/g, '-')}.csv` });
		a.click();
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
	function keys(e: KeyboardEvent) {
		if (!big) return;
		if (e.key === 'Escape') big = false;
		else if (e.key === '/' && document.activeElement !== filterBox && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
			e.preventDefault();
			filterBox?.focus();
		}
	}
	const size = $derived(big ? Math.max(pageSize, 200) : pageSize);

	let page = $state(0);
	// svelte-ignore state_referenced_locally
	let filter = $state(initialFilter);

	const numeric = (c: Col) => !!c.type && c.type !== 'text' && c.type !== 'link' && c.type !== 'spark';
	const total = (v: unknown) => (Array.isArray(v) ? v.reduce((a: number, x) => a + (Number(x) || 0), 0) : v);
	const isPii = (c: Col, row: Row) => (c.pii === undefined ? c.key === 'site' || c.type === 'link' : typeof c.pii === 'function' ? c.pii(row) : c.pii);

	const textKeys = $derived(cols.filter((c) => c.type === 'text' || c.type === 'link' || !c.type).map((c) => c.key));
	const filtered = $derived(filter ? rows.filter((r) => textKeys.some((k) => String(r[k] ?? '').toLowerCase().includes(filter.toLowerCase()))) : rows);
	const sorted = $derived(
		[...filtered].sort((a, b) => {
			const av = total(a[sortKey]);
			const bv = total(b[sortKey]);
			const r = typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av ?? '').localeCompare(String(bv ?? ''));
			return sortDir === 'asc' ? r : -r;
		})
	);
	const pages = $derived(Math.max(1, Math.ceil(sorted.length / size)));
	const view = $derived(sorted.slice(page * size, page * size + size));
	const maxOf = $derived(Object.fromEntries(cols.filter((c) => c.bar).map((c) => [c.key, Math.max(1, ...rows.map((r) => Number(r[c.key]) || 0))])));

	$effect(() => {
		filter;
		sortKey;
		big;
		page = 0;
	});

	function cell(c: Col, v: unknown): string {
		switch (c.type) {
			case 'int': return fmtInt(v as number);
			case 'pct': return fmtPct(v as number);
			case 'pos': return fmtPos(v as number);
			case 'delta': return fmtSigned(v as number | null);
			case 'dur': return fmtDur(v as number | null);
			case 'money': return fmtMoney(v as number | null, c.currency);
			default: return String(v ?? '');
		}
	}
	function sortBy(k: string) {
		if (sortKey === k) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
		else (sortKey = k, (sortDir = 'desc'));
	}
	/** Native tooltips would reveal blurred text on hover, so they are dropped in privacy mode. */
	const tip = (c: Col, row: Row, text: string) => (privacy.on && isPii(c, row) ? undefined : text);
	/** Header bands: consecutive columns with the same group name, in order. */
	const bands = $derived.by(() => {
		const out: { label: string; span: number; color?: string }[] = [];
		for (const c of cols) {
			const last = out[out.length - 1];
			if (last && last.label === (c.group ?? '')) last.span++;
			else out.push({ label: c.group ?? '', span: 1, color: c.groupColor });
		}
		return out;
	});
	const grouped = $derived(cols.some((c) => c.group));
	const startsGroup = (i: number) => grouped && i > 0 && (cols[i].group ?? '') !== (cols[i - 1].group ?? '');
	const tint = (c: Col) => (c.groupColor ? `background-color:color-mix(in oklab, ${c.groupColor} 7%, transparent);` : '');
	const edge = (i: number) => (startsGroup(i) ? 'border-left:1px solid var(--border);' : '');
	/** "▲ 7%" for a rise, "▼ 4%" for a fall; nothing for no change or no baseline. */
	const deltaText = (v: unknown) => {
		if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) < 0.005) return '';
		const n = Math.abs(v) * 100;
		return `${v > 0 ? '▲' : '▼'} ${n > 999 ? '>999' : n < 10 ? n.toFixed(1).replace(/\.0$/, '') : Math.round(n)}%`;
	};
	const barStyle = (c: Col, row: Row) => {
		const pct = Math.min(100, ((Number(row[c.key]) || 0) / maxOf[c.key]) * 100);
		return `background-image:linear-gradient(to left, color-mix(in oklab, var(--chart-1) 16%, transparent) ${pct}%, transparent ${pct}%)`;
	};
</script>

<svelte:window onkeydown={keys} />
{#if big}<div class="fixed inset-0 z-40 bg-background/70 backdrop-blur-sm" aria-hidden="true" onclick={() => (big = false)}></div>{/if}
<div class={big ? 'fixed inset-3 z-50 flex flex-col overflow-hidden rounded-2xl border bg-background p-4 shadow-2xl sm:inset-8' : ''} role={big ? 'dialog' : undefined} aria-modal={big ? 'true' : undefined} aria-label={big ? 'Full table' : undefined}>
{#if (filterable && (rows.length > 15 || big)) || (tools && rows.length)}
	<div class="mb-3 flex flex-wrap items-center gap-3">
		{#if filterable && (rows.length > 15 || big)}
			<div class="relative">
				<Search class="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
				<input class="input w-72 max-w-full pl-8" placeholder={big ? 'Filter… (press / )' : 'Filter…'} bind:value={filter} bind:this={filterBox} aria-label="Filter rows" />
			</div>
		{/if}
		{#if filter}<span class="text-xs text-muted-foreground tnum">{fmtInt(sorted.length)} of {fmtInt(rows.length)}</span>{/if}
		{#if tools && rows.length}
			<div class="ml-auto flex items-center gap-1">
				<button type="button" class="btn btn-ghost btn-xs" onclick={copy} title="Copy these rows, to paste into a spreadsheet" aria-label="Copy rows">{#if copied}<Check class="size-3.5 text-good" />{:else}<Copy class="size-3.5" />{/if}</button>
				<button type="button" class="btn btn-ghost btn-xs" onclick={download} title="Download these rows as CSV" aria-label="Download CSV"><Download class="size-3.5" /></button>
				<button type="button" class="btn btn-ghost btn-xs" onclick={() => (big = !big)} title={big ? 'Close (Esc)' : 'Open full screen'} aria-label={big ? 'Close full screen' : 'Open full screen'}>{#if big}<Minimize2 class="size-3.5" />{:else}<Maximize2 class="size-3.5" />{/if}</button>
			</div>
		{/if}
	</div>
{/if}
<div class="overflow-x-auto rounded-xl border bg-card shadow-xs {big ? 'min-h-0 flex-1 overflow-y-auto' : ''}">
	<table class="w-full border-collapse">
		<thead class="bg-muted/40">
			{#if grouped}
				<tr>
					{#each bands as b}
						<th colspan={b.span} class="relative px-3 pt-2.5 pb-1 text-left text-xs font-semibold tracking-wide" style="{b.color ? `background-color:color-mix(in oklab, ${b.color} 12%, transparent);color:color-mix(in oklab, ${b.color} 70%, var(--foreground));` : ''}{b.label ? 'border-left:1px solid var(--border);' : ''}">{#if b.label}{b.label}{:else}<span class="sr-only">Group</span>{/if}</th>
					{/each}
				</tr>
			{/if}
			<tr>
				{#each cols as c, ci}
					<th class="th {c.phone === false ? 'max-sm:hidden' : ''}" class:text-right={numeric(c)} style="{tint(c)}{edge(ci)}" aria-sort={sortKey === c.key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}>
						<Tip interactive text={c.title ?? COLUMN_HINT[c.label] ?? ''}><button class="tap inline-flex items-center gap-1 rounded-sm font-medium transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 {sortKey === c.key ? 'text-foreground' : ''}" onclick={() => sortBy(c.key)}>
							{c.label}
							{#if sortKey === c.key}
								{#if sortDir === 'asc'}<ArrowUp class="size-3" />{:else}<ArrowDown class="size-3" />{/if}
							{:else}
								<ChevronsUpDown class="size-3 opacity-40" />
							{/if}
						</button></Tip>
					</th>
				{/each}
				{#if rowActions}<th class="th relative"><span class="sr-only">Actions</span></th>{/if}
			</tr>
		</thead>
		<tbody>
			{#each view as row, ri}
				<!-- a clickable row is reached with Tab and opened with Enter or Space, like the click; links and buttons inside keep their own keys -->
				<tr
					class="fade-in transition-colors hover:bg-muted/50 {onRowClick ? 'outline-none focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset' : ''}"
					style="--i:{Math.min(ri, 12)}"
					class:cursor-pointer={!!onRowClick}
					tabindex={onRowClick ? 0 : undefined}
					onclick={() => onRowClick?.(row)}
					onkeydown={(e) => {
						if (!onRowClick || e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
						e.preventDefault();
						onRowClick(row);
					}}
				>
					{#each cols as c, ci}
						<td class="td {c.phone === false ? 'max-sm:hidden' : ''}" class:pii={isPii(c, row)} class:text-right={numeric(c)} class:tnum={numeric(c)} style="{tint(c)}{edge(ci)}{c.bar ? barStyle(c, row) : ''}{c.width ? `;max-width:${c.width}` : ''}">
							{#if c.type === 'spark'}
								{#if Array.isArray(row[c.key]) && row[c.key].length > 1}<Sparkline values={row[c.key]} width={84} height={22} />{:else}<span class="text-muted-foreground">–</span>{/if}
							{:else if c.type === 'link' && (row[c.key] == null || row[c.key] === '')}
								<span class="text-muted-foreground">–</span>
							{:else if c.type === 'link'}
								<a class="block max-w-[34rem] max-sm:max-w-[12rem] truncate text-link hover:underline" href={c.href ? c.href(row) : String(row[c.key])} target="_blank" rel="noreferrer noopener" title={tip(c, row, String(row[c.key]))}>{c.display ? c.display(row) : String(row[c.key]).replace(/^https?:\/\/(www\.)?/, '')}</a>
							{:else if c.type === 'delta'}
								<span class:text-good={(row[c.key] ?? 0) > 0.005} class:text-bad={(row[c.key] ?? 0) < -0.005}>{cell(c, row[c.key])}</span>
							{:else if c.deltaKey}
								<span class="inline-flex items-baseline justify-end gap-1.5 whitespace-nowrap">
									<span>{cell(c, row[c.key])}</span>
									<span class="w-12 text-left text-[11px]" class:text-good={(row[c.deltaKey] ?? 0) > 0.005} class:text-bad={(row[c.deltaKey] ?? 0) < -0.005} class:text-muted-foreground={Math.abs(row[c.deltaKey] ?? 0) <= 0.005}>{deltaText(row[c.deltaKey])}</span>
								</span>
							{:else if c.siteId}
								<span class="flex max-w-[34rem] max-sm:max-w-[12rem] items-center gap-2"><SiteAvatar name={String(row[c.key] ?? '')} siteId={c.siteId(row) ?? null} class="!size-5 !rounded-md !text-[10px]" /><span class="truncate" title={tip(c, row, String(row[c.key] ?? ''))}>{cell(c, row[c.key])}</span></span>
							{:else if c.href}
								<a class="block max-w-[34rem] max-sm:max-w-[12rem] truncate text-link hover:underline" href={c.href(row)} title={tip(c, row, String(row[c.key] ?? ''))}>{cell(c, row[c.key])}</a>
							{:else}
								<span class="block max-w-[34rem] max-sm:max-w-[12rem] truncate" title={tip(c, row, String(row[c.key] ?? ''))}>{cell(c, row[c.key])}</span>
							{/if}
						</td>
					{/each}
					{#if rowActions}<td class="td w-px whitespace-nowrap" onclick={(e) => e.stopPropagation()}>{@render rowActions(row)}</td>{/if}
				</tr>
			{:else}
				<tr>
					<td class="td py-10 text-center text-muted-foreground" colspan={cols.length + (rowActions ? 1 : 0)}>
						<Inbox class="mx-auto mb-2 size-6 opacity-50" />{empty}
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>
{#if pages > 1}
	<div class="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
		<button class="btn btn-sm !px-2" disabled={page === 0} onclick={() => page--} aria-label="Previous page"><ChevronLeft class="size-4" /></button>
		<span class="tnum">Page {page + 1} of {pages} · {fmtInt(sorted.length)} rows</span>
		<button class="btn btn-sm !px-2" disabled={page >= pages - 1} onclick={() => page++} aria-label="Next page"><ChevronRight class="size-4" /></button>
	</div>
{/if}
</div>
