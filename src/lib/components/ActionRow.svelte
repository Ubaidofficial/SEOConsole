<script lang="ts">
	import { enhance } from '$app/forms';
	import { slide } from 'svelte/transition';
	import { NAMES_TARGETS, type ActionItem } from '$lib/actions';
	import { Tip } from '$lib/components/ui/tooltip';
	import { AlarmClock, ArrowUpRight, Check, ChevronDown, RotateCcw } from '@lucide/svelte';
	import { familyOf } from '$lib/actionfamily';
	import { QUICK_FIX } from '$lib/actionfix';
	import { Wand } from '@lucide/svelte';
	import { BLOCKING_EXPLAIN, BUTTON_EXPLAIN, CONFIDENCE_EXPLAIN, EFFORT_EXPLAIN, IMPACT_EXPLAIN, TYPE_EXPLAIN, TYPE_LABEL } from '$lib/explain';
	import { fmtCompact } from '$lib/format';
	/**
	 * One finding as a single row of a list: rank, kind, title, the estimate as a bar on the list's shared scale, and the controls. What
	 * to do and why open under it on click, so a long list scans in one screen. `sameAs` points to an earlier row with the same steps.
	 * `site` (with `siteHref`) names the site the finding belongs to, for lists that mix sites: a chip from md up, plain text on a phone.
	 */
	let { a, rank, max = null, restore = false, sameAs = null, note = '', site = null, siteHref = null, picked = null, onpick }: { a: ActionItem; rank: number; max?: number | null; restore?: boolean; sameAs?: number | null; note?: string; site?: string | null; siteHref?: string | null; /** ticked for the bulk bar; null shows no tick box */ picked?: boolean | null; onpick?: (on: boolean) => void } = $props();
	let open = $state(false);
	/**
	 * Set the moment Done, Snooze or Restore is pressed: the row turns green (Done) while the list refreshes, and then folds away
	 * (the page wraps each row in an <li> with an out transition). Cleared if the request fails, so the row is not left green.
	 */
	let leaving = $state<string | null>(null);
	const markLeaving: import('@sveltejs/kit').SubmitFunction = ({ submitter }) => {
		leaving = (submitter as HTMLButtonElement | null)?.value ?? 'done';
		return async ({ result, update }) => {
			if (result.type !== 'success' && result.type !== 'redirect') leaving = null;
			await update();
		};
	};
	const names = $derived(NAMES_TARGETS.has(a.type));
	const conf = { high: 'text-good', medium: 'text-muted-foreground', low: 'text-warn' } as const;
	const fam = $derived(familyOf(a.type));
	const FamIcon = $derived(fam[1]);
	const id = $derived(`act-${a.key.replace(/[^a-z0-9]/gi, '').slice(-24)}-${rank}`);
	const fix = $derived(restore ? null : (QUICK_FIX[a.type] ?? null));
	let fixing = $state(false);
</script>

<div data-row tabindex="-1" class="relative transition-colors duration-200 {leaving ? 'bg-good/10' : a.blocking ? 'bg-bad/[0.04]' : ''}">
	{#if leaving}<span class="absolute inset-y-0 left-0 w-[3px] bg-[color:var(--good)]" aria-hidden="true"></span>{/if}
	{#if a.blocking}<span class="absolute inset-y-0 left-0 w-[3px] bg-[color:var(--bad)]" aria-hidden="true"></span>{/if}
	<div class="flex items-center gap-3 px-3 py-2.5 sm:px-4">
		{#if picked != null}<input type="checkbox" data-key="x" class="size-4 shrink-0 cursor-pointer" checked={picked} onchange={(e) => onpick?.(e.currentTarget.checked)} aria-label="Select “{a.title}”" />{/if}
		{#if rank}<span class="tnum hidden w-5 shrink-0 text-right text-xs text-muted-foreground sm:block">{rank}</span>{/if}
		<Tip text={TYPE_EXPLAIN[a.type]}><span class="ibadge ibadge-sm tone-{fam[0]} shrink-0" aria-hidden="true"><FamIcon class="size-3.5" /></span></Tip>
		<button type="button" data-key="Enter" class="min-w-0 flex-1 cursor-pointer text-left" aria-expanded={open} aria-controls={id} onclick={() => (open = !open)}>
			<span class="line-clamp-2 text-sm font-medium sm:block sm:truncate" class:pii={names} title={a.title}>{a.title}</span>
			<span class="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
				{#if a.blocking}<Tip text={BLOCKING_EXPLAIN}><span class="font-medium text-bad">Blocking</span></Tip><span aria-hidden="true">·</span>{/if}
				<span>{TYPE_LABEL[a.type]}</span>
				{#if site}<span class="inline-flex min-w-0 items-center gap-x-1.5 md:hidden"><span aria-hidden="true">·</span><span class="pii max-w-40 truncate">{site}</span></span>{/if}
				<span class="hidden items-center gap-x-1.5 sm:inline-flex"><span aria-hidden="true">·</span><Tip text={CONFIDENCE_EXPLAIN[a.confidence]}><span class={conf[a.confidence]}>{a.confidence} confidence</span></Tip><span aria-hidden="true">·</span><Tip text={EFFORT_EXPLAIN[a.effort]}><span>{a.effort} effort</span></Tip></span>
				{#if a.impact != null}<span class="tnum sm:hidden">· ≈ {fmtCompact(Math.round(a.impact))} clicks</span>{/if}
				{#if note}<span aria-hidden="true">·</span><span>{note}</span>{/if}
			</span>
		</button>
		{#if site}<a class="chip pii hidden max-w-44 shrink-0 truncate md:inline-block" href={siteHref ?? '#'} title={site}>{site}</a>{/if}
		<Tip text={IMPACT_EXPLAIN}>
			<span class="hidden w-28 shrink-0 text-right sm:block">
				{#if a.impact != null}
					<span class="tnum block text-sm font-semibold">≈ {fmtCompact(Math.round(a.impact))}<span class="ml-1 text-[11px] font-normal text-muted-foreground">/ 28d</span></span>
					{#if max}<span class="mt-1 ml-auto block h-1.5 w-full rounded-full bg-muted" aria-hidden="true"><span class="block h-full rounded-full" style="width:{Math.max(4, Math.min(100, (a.impact / max) * 100))}%; background:var(--chart-1)"></span></span>{/if}
				{:else}<span class="text-xs text-muted-foreground">no estimate</span>{/if}
			</span>
		</Tip>
		<div class="flex shrink-0 items-center gap-1">
			{#if fix}<form method="POST" action="/sites/{a.siteId}/{fix.path}?/{fix.action}" use:enhance={() => { fixing = true; return async ({ update }) => { await update(); fixing = false; }; }}><input type="hidden" name="key" value={a.key} /><button class="btn btn-xs !px-2" disabled={fixing} title={fix.title}><Wand class="size-3" /><span class="hidden lg:inline">{fixing ? 'Working…' : fix.label}</span></button></form>{/if}
			<Tip interactive text={BUTTON_EXPLAIN.open}><a class="btn btn-xs !px-2 {a.blocking ? 'btn-primary' : ''}" href={a.href} data-key="o" aria-label="Open “{a.title}”"><span class="hidden md:inline">Open</span><ArrowUpRight class="size-3" /></a></Tip>
			<form method="POST" action="/sites/{a.siteId}/actions?/state" use:enhance={markLeaving} class="flex gap-1">
				<input type="hidden" name="key" value={a.key} />
				{#if restore}<Tip interactive text={BUTTON_EXPLAIN.restore}><button class="btn btn-xs !px-2" name="state" value="open" aria-label="Restore “{a.title}”"><RotateCcw class="size-3" /><span class="hidden md:inline">Restore</span></button></Tip>
				{:else}
					<Tip interactive text={BUTTON_EXPLAIN.done}><button class="btn btn-xs !px-2 {leaving === 'done' ? 'border-[color:var(--good)] text-good' : ''}" name="state" value="done" data-key="d" aria-label="Mark “{a.title}” done"><Check class="size-3" /><span class="hidden md:inline">{leaving === 'done' ? 'Done ✓' : 'Done'}</span></button></Tip>
					<Tip interactive text={BUTTON_EXPLAIN.snooze}><button class="btn btn-ghost btn-xs !px-1.5 text-muted-foreground" name="state" value="snoozed" data-key="s" aria-label="Snooze “{a.title}”"><AlarmClock class="size-3" /></button></Tip>
				{/if}
			</form>
			<button type="button" class="btn btn-ghost btn-xs hidden !px-1.5 text-muted-foreground sm:inline-flex" aria-expanded={open} aria-controls={id} aria-label={open ? 'Hide what to do' : 'Show what to do'} onclick={() => (open = !open)}><ChevronDown class="size-3.5 transition-transform {open ? 'rotate-180' : ''}" /></button>
		</div>
	</div>
	{#if open}
		<div {id} class="px-3 pb-3 text-sm sm:pr-4 sm:pl-[4.25rem]" transition:slide={{ duration: 160 }}>
			{#if sameAs}<p class="text-muted-foreground">What to do: the same as #{sameAs}.</p>{:else}<p class:pii={names}><b>What to do:</b> {a.how}</p>{/if}
			<p class="mt-1.5 text-xs leading-relaxed text-muted-foreground" class:pii={names}>{a.why}</p>
			{#if a.evidence.length}<ul class="pii mt-1 space-y-0.5 text-xs text-muted-foreground">{#each a.evidence as e}<li>· {e}</li>{/each}</ul>{/if}
		</div>
	{/if}
</div>
