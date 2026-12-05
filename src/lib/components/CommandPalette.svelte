<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { CornerDownLeft, Globe, LayoutGrid, Moon, EyeOff, Search, Sparkles } from '@lucide/svelte';
	import SiteAvatar from '$lib/components/SiteAvatar.svelte';
	import { SITE_TABS } from '$lib/explain';
	import { rankItems, type PaletteItem } from '$lib/palette';
	import { theme } from '$lib/theme.svelte';
	import { privacy } from '$lib/privacy.svelte';

	/**
	 * ⌘K (Ctrl+K elsewhere): jump to any page, any site or any section of the site you are on, or ask a question, by typing a few
	 * letters. Arrows move, Enter opens, Esc closes. `pages` are the header's links and the Workspace menu, already filtered for the
	 * person's role and sites; the sites are fetched the first time it opens.
	 */
	let { open = $bindable(false), pages }: { open?: boolean; pages: { href: string; label: string; hint?: string }[] } = $props();
	let q = $state('');
	let at = $state(0);
	let input = $state<HTMLInputElement>();
	let list = $state<HTMLUListElement>();
	let sites = $state<{ id: number; name: string }[] | null>(null);
	let back: HTMLElement | null = null;

	$effect(() => {
		if (!open) return;
		back = document.activeElement as HTMLElement | null;
		q = '';
		at = 0;
		queueMicrotask(() => input?.focus());
		if (!sites)
			fetch('/palette')
				.then((r) => (r.ok ? r.json() : { sites: [] }))
				.then((d) => (sites = d.sites ?? []))
				.catch(() => (sites = []));
		return () => back?.focus?.();
	});

	const site = $derived((page.data as { site?: { id: number; name?: string } }).site ?? null);
	const items = $derived.by((): PaletteItem[] => {
		const out: PaletteItem[] = [];
		for (const p of pages) out.push({ group: 'Go to', label: p.label, hint: p.hint, href: p.href, icon: 'page' });
		if (site) for (const [path, label] of SITE_TABS) out.push({ group: site.name ? `On ${site.name}` : 'This site', label, href: `/sites/${site.id}${path}`, icon: 'tab' });
		for (const s of sites ?? []) out.push({ group: 'Sites', label: s.name, href: `/sites/${s.id}`, icon: 'site', siteId: s.id, pii: true });
		out.push({ group: 'Settings', label: theme.dim ? 'Light theme' : 'Dim theme', run: () => theme.toggle(), icon: 'theme' });
		out.push({ group: 'Settings', label: privacy.on ? 'Show names and numbers' : 'Blur names and numbers (for screenshots)', run: () => privacy.toggle(), icon: 'privacy' });
		return out;
	});
	const shown = $derived.by(() => {
		const hits = rankItems(items, q).slice(0, 60);
		if (q.trim()) hits.push({ group: 'Ask', label: `Ask: ${q.trim()}`, href: `/chat?draft=${encodeURIComponent(q.trim())}`, icon: 'ask' });
		return hits;
	});
	$effect(() => {
		void q;
		at = 0;
	});
	$effect(() => {
		list?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' });
	});

	function choose(i: PaletteItem | undefined) {
		if (!i) return;
		open = false;
		if (i.run) i.run();
		else if (i.href) goto(i.href);
	}
	function key(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') at = Math.min(shown.length - 1, at + 1);
		else if (e.key === 'ArrowUp') at = Math.max(0, at - 1);
		else if (e.key === 'Enter') choose(shown[at]);
		else if (e.key === 'Escape') open = false;
		else return;
		e.preventDefault();
	}
	const ICONS = { page: LayoutGrid, tab: LayoutGrid, site: Globe, ask: Sparkles, theme: Moon, privacy: EyeOff } as const;
</script>

{#if open}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="fixed inset-0 z-[60] flex items-start justify-center bg-black/30 px-4 pt-[12vh]" onclick={(e) => e.target === e.currentTarget && (open = false)}>
		<div class="w-full max-w-xl overflow-hidden rounded-xl border bg-card shadow-2xl" role="dialog" aria-modal="true" aria-label="Go to">
			<label class="relative block border-b">
				<Search class="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
				<input bind:this={input} bind:value={q} onkeydown={key} class="h-12 w-full bg-transparent pr-3 pl-10 text-sm outline-none" placeholder="Go to a page or site, or ask a question…" aria-label="Go to a page or site, or ask a question" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={shown.length ? `palette-${at}` : undefined} autocomplete="off" spellcheck="false" />
			</label>
			<ul bind:this={list} id="palette-list" class="max-h-[min(26rem,60vh)] overflow-y-auto p-1.5" role="listbox" aria-label="Results">
				{#each shown as it, i (it.group + it.label + (it.href ?? ''))}
					{@const Icon = ICONS[it.icon]}
					{#if i === 0 || shown[i - 1].group !== it.group}<li class="px-2 pt-2 pb-1 text-[11px] font-medium text-muted-foreground {it.group.startsWith('On ') ? 'pii' : ''}" role="presentation">{it.group}</li>{/if}
					<li id="palette-{i}" data-i={i} role="option" aria-selected={i === at}>
						<button type="button" tabindex="-1" class="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm {i === at ? 'bg-accent' : ''}" onmousemove={() => (at = i)} onclick={() => choose(it)}>
							{#if it.siteId}<SiteAvatar name={it.label} siteId={it.siteId} class="pii !size-5 !rounded !text-[9px]" />{:else}<Icon class="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />{/if}
							<span class="min-w-0 flex-1 truncate" class:pii={it.pii}>{it.label}</span>
							{#if it.hint}<span class="hidden max-w-[45%] truncate text-xs text-muted-foreground sm:block">{it.hint}</span>{/if}
							{#if i === at}<CornerDownLeft class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />{/if}
						</button>
					</li>
				{:else}
					<li class="px-2 py-6 text-center text-sm text-muted-foreground">Type to search pages and sites.</li>
				{/each}
				{#if sites === null}<li class="px-2 py-1.5 text-xs text-muted-foreground" role="presentation">Loading sites…</li>{/if}
			</ul>
			<div class="flex flex-wrap gap-x-3 border-t px-3 py-2 text-[11px] text-muted-foreground"><span><kbd class="kbd">↑</kbd> <kbd class="kbd">↓</kbd> move</span><span><kbd class="kbd">Enter</kbd> open</span><span><kbd class="kbd">Esc</kbd> close</span><span class="ml-auto">On Actions and Alerts: <kbd class="kbd">j</kbd> <kbd class="kbd">k</kbd> move between rows</span></div>
		</div>
	</div>
{/if}
