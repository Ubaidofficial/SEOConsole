<script lang="ts">
	import { menuKeys } from '$lib/menukeys';
	import '../app.css';
	import { page, navigating } from '$app/state';
	import { Toaster, toast } from 'svelte-sonner';
	import { Bell, Bot, ChartLine, Compass, ChevronDown, LayoutDashboard, LayoutGrid, Sparkles, Layers, ListChecks, Map as MapIcon, Plug, RefreshCw, UserCog, Users, ClipboardList, Search, Newspaper } from '@lucide/svelte';
	import CommandPalette from '$lib/components/CommandPalette.svelte';
	import { lockedText, postAllowed } from '$lib/rolegate';
	import PrivacyToggle from '$lib/components/privacy-toggle.svelte';
	import ThemeToggle from '$lib/components/theme-toggle.svelte';
	import { pageTitle } from '$lib/titles';
	import { privacy } from '$lib/privacy.svelte';
	import { theme } from '$lib/theme.svelte';
	import { onMount } from 'svelte';
	import { goto, onNavigate } from '$app/navigation';
	import { markHydrated, reduced } from '$lib/motion';

	let mac = $state(true);
	onMount(() => {
		privacy.init();
		theme.init();
		mac = /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);
		markHydrated();
	});

	/**
	 * While a page loads: a thin bar at the top after 150 ms (a fast load shows nothing), and after 450 ms the old page dims, so
	 * a slow load is never mistaken for a dead click.
	 */
	let loading = $state(false);
	let slow = $state(false);
	$effect(() => {
		if (!navigating.to) {
			loading = slow = false;
			return;
		}
		const a = setTimeout(() => (loading = true), 150);
		const b = setTimeout(() => (slow = true), 450);
		return () => {
			clearTimeout(a);
			clearTimeout(b);
		};
	});
	/**
	 * From one page to another the content cross-fades while the header stays put (the browser's view transitions, where it has
	 * them). Changing only the query (a period, a filter) does not cross-fade: that is the same page with new numbers.
	 */
	onNavigate((nav) => {
		if (!document.startViewTransition || reduced() || !nav.to || nav.from?.url.pathname === nav.to.url.pathname) return;
		return new Promise((resolve) => {
			document.startViewTransition(async () => {
				resolve();
				await nav.complete;
			});
		});
	});
	let paletteOpen = $state(false);
	/**
	 * ⌘K (Ctrl+K elsewhere) opens the command palette. ⌘J (Ctrl+J) opens Ask from any page; on a site's pages the question starts
	 * with that site's name.
	 */
	function shortcut(e: KeyboardEvent) {
		if (!data.authed || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
		if (e.key.toLowerCase() === 'k') {
			e.preventDefault();
			paletteOpen = !paletteOpen;
			return;
		}
		if (e.key.toLowerCase() !== 'j') return;
		e.preventDefault();
		if (page.url.pathname.startsWith('/chat')) return void document.querySelector<HTMLTextAreaElement>('textarea')?.focus();
		const site = (page.data as { site?: { name?: string } }).site?.name;
		goto(site ? `/chat?draft=${encodeURIComponent(`About ${site}: `)}` : '/chat');
	}

	let { data, children } = $props();
	/**
	 * The bar keeps the four places people go every day: their sites, the to-do list, alerts and Ask. Everything set up once and
	 * visited now and then (portfolio, sitemaps, connections, agents, accounts, team) sits in the Workspace menu, each with a line on
	 * what it is for, as onsite.so and Plausible do.
	 */
	const links = [
		['/', 'Dashboard', LayoutDashboard],
		['/actions', 'Actions', ListChecks],
		['/alerts', 'Alerts', Bell],
		['/chat', 'Ask', Sparkles]
	] as const;
	const workspace = [
		['/portfolio', 'Portfolio', Layers, 'Every site side by side, groups and cross-site findings'],
		['/sitemaps', 'Sitemaps', MapIcon, 'All sitemaps across your sites, with their health'],
		['/updates', 'Google updates', ChartLine, 'Ranking updates, marked on every chart'],
		['/digest', 'Weekly digest', Newspaper, 'What changed this week, and the monthly report'],
		['/connect', 'Connect', Plug, 'Link GA4, Bing, Tag Manager, Clarity and more'],
		['/agent', 'Daily agent', Compass, 'A daily brief per site, and changes it proposes for you to approve'],
		['/agents', 'AI connectors (MCP)', Bot, 'Let Claude, ChatGPT or Cursor read your data'],
		['/accounts', 'Accounts', Users, 'The Google accounts that sync your sites'],
		['/team', 'Team', UserCog, 'Who can see and change what'],
		['/waitlist', 'Waitlist', ClipboardList, 'People waiting for the hosted plan, from seoconsole.app']
	] as const;
	// The waitlist holds outside people's email addresses: only the owner and admins may open it (the server refuses everyone else).
	const ADMIN_ONLY = new Set(['/waitlist']);
	// Someone limited to some sites gets only the pages that show nothing from other sites (the server refuses the rest).
	const SCOPED_LINKS = new Set(['/', '/chat', '/alerts', '/team']);
	const shown = $derived(data.user?.scoped ? links.filter(([href]) => SCOPED_LINKS.has(href)) : links);
	const menu = $derived((data.user?.scoped ? workspace.filter(([href]) => SCOPED_LINKS.has(href)) : workspace).filter(([href]) => !ADMIN_ONLY.has(href) || !data.user || data.user.role === 'owner' || data.user.role === 'admin'));
	const palettePages = $derived([...shown.map(([href, label]) => ({ href, label })), ...menu.map(([href, label, , about]) => ({ href, label, hint: about }))]);
	/** The path is this page or below it: "/agents" is not under "/agent". */
	const under = (p: string, href: string) => p === href || p.startsWith(href + '/');
	const inMenu = $derived(menu.find(([href]) => under(page.url.pathname, href)) ?? null);
	let wsOpen = $state(false);
	let wsBox = $state<HTMLDetailsElement>();
	$effect(() => {
		void page.url.pathname;
		wsOpen = false;
	});
	const active = (href: string) => (href === '/' ? page.url.pathname === '/' || page.url.pathname.startsWith('/sites') : under(page.url.pathname, href));

	/**
	 * Forms the signed-in role may not post are greyed out, with the reason on hover, instead of failing when pressed. The server
	 * refuses them anyway (src/lib/server/roles.ts); this only spares the click. Rechecked whenever the page changes what it shows.
	 */
	$effect(() => {
		const posts = data.posts;
		const role = data.user?.role ?? 'viewer';
		if (!posts) return;
		const allowed = new Set(posts);
		const why = lockedText(role);
		let queued = 0;
		const lock = () => {
			queued = 0;
			for (const f of document.querySelectorAll<HTMLFormElement>('form')) {
				if (f.method !== 'post') continue;
				let url: URL;
				try {
					url = new URL(f.getAttribute('action') ?? '', location.href);
				} catch {
					continue;
				}
				if (url.origin !== location.origin || postAllowed(allowed, url)) continue;
				if (!f.dataset.locked) {
					f.dataset.locked = '1';
					f.title = why;
				}
				for (const el of f.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('button, input:not([type="hidden"]), select, textarea')) if (!el.disabled) el.disabled = true;
			}
		};
		lock();
		const obs = new MutationObserver(() => {
			if (!queued) queued = requestAnimationFrame(lock);
		});
		obs.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled', 'action'] });
		return () => {
			obs.disconnect();
			if (queued) cancelAnimationFrame(queued);
		};
	});

	// One place turns every form-action result into a toast, so no action finishes silently.
	let seen: unknown = null;
	$effect(() => {
		const f = page.form as Record<string, unknown> | null;
		if (!f || f === seen) return;
		seen = f;
		if (typeof f.error === 'string') toast.error(f.error);
		else if (typeof f.ok === 'string') toast.success(f.ok);
		else if (typeof f.summary === 'string') toast.success(f.summary);
		else if (typeof f.queued === 'number') {
			const q = f as { queued: number; removed?: number; listError?: string | null };
			if (q.listError) toast.error('Could not refresh the property list from Google', { description: q.listError });
			if (q.removed) toast.success(`${q.removed} propert${q.removed === 1 ? 'y' : 'ies'} removed in Search Console no longer show here`);
			if (q.queued === 0) toast('Nothing to queue: every site is already syncing or has no access');
			else toast.success(`Queued ${q.queued} site${q.queued === 1 ? '' : 's'} for sync`);
		}
		else if (typeof f.hidden === 'number') toast.success(`Hid ${f.hidden} duplicate propert${f.hidden === 1 ? 'y' : 'ies'}`);
		else if (typeof f.newKey === 'string') toast.success('API key created. Copy it now; it is shown once.');
	});
</script>

<svelte:head><title>{pageTitle(page.url.pathname)}</title></svelte:head>
<svelte:window onkeydown={(e) => { shortcut(e); if (e.key === 'Escape') wsOpen = false; }} onclick={(e) => wsOpen && wsBox && !wsBox.contains(e.target as Node) && (wsOpen = false)} />

{#if data.authed}<CommandPalette bind:open={paletteOpen} pages={palettePages} />{/if}
<Toaster theme={theme.dim ? 'dark' : 'light'} richColors closeButton position="bottom-right" />

{#if loading}<div class="nav-progress" role="progressbar" aria-label="Loading the page"><span></span></div>{/if}

<header class="sticky top-0 z-40 border-b bg-background/85 backdrop-blur" style="view-transition-name: app-header">
	<div class="mx-auto flex max-w-[1400px] flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
		<a href="/" class="flex items-center gap-2 font-semibold tracking-tight whitespace-nowrap">
			<img src="/brand/mark-glyph.svg" alt="" width="24" height="24" class="size-6 dark:hidden" />
			<img src="/brand/mark-dark.svg" alt="" width="24" height="24" class="hidden size-6 dark:block" />
			SEOConsole
		</a>
		{#if data.authed}<nav class="order-last flex w-full gap-0.5 overflow-x-auto sm:order-none sm:w-auto sm:overflow-visible" aria-label="Main">
			{#each shown as [href, label, Icon]}
				<a
					{href}
					aria-current={active(href) ? 'page' : undefined}
					class="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors {active(href) ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'}"
				>
					<Icon class="size-3.5" />{label}{#if href === '/chat'}<kbd class="ml-0.5 hidden rounded border px-1 font-sans text-[10px] text-muted-foreground lg:inline" title="Open Ask from any page">{mac ? '⌘J' : 'Ctrl J'}</kbd>{/if}{#if href === '/alerts' && data.alerts.open}<span class="ml-0.5 inline-grid min-w-4 place-items-center rounded-full px-1 text-[10px] font-semibold {data.alerts.problems ? 'bg-[color:var(--bad)] text-white' : 'bg-muted text-muted-foreground'}" title="{data.alerts.open} open alert{data.alerts.open === 1 ? '' : 's'}">{data.alerts.open}</span>{/if}
				</a>
			{/each}
			{#if menu.length}
				<details use:menuKeys class="relative" bind:open={wsOpen} bind:this={wsBox}>
					<summary class="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] font-medium whitespace-nowrap select-none [&::-webkit-details-marker]:hidden {inMenu ? 'bg-accent text-accent-foreground' : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'}"><LayoutGrid class="size-3.5" />{inMenu ? inMenu[1] : 'Workspace'}<ChevronDown class="size-3 opacity-60" /></summary>
					<div class="fixed inset-x-3 top-full z-50 mt-1 grid gap-0.5 rounded-xl border bg-card p-1.5 shadow-lg sm:absolute sm:inset-x-auto sm:top-full sm:left-0 sm:mt-1.5 sm:w-80">
						{#each menu as [href, label, Icon, about]}
							<a {href} aria-current={under(page.url.pathname, href) ? 'page' : undefined} class="flex items-start gap-2.5 rounded-lg px-2 py-1.5 hover:bg-accent {under(page.url.pathname, href) ? 'bg-accent' : ''}">
								<span class="ibadge ibadge-sm tone-gray mt-0.5" aria-hidden="true"><Icon class="size-3.5" /></span>
								<span class="min-w-0"><span class="block text-[13px] font-medium">{label}</span><span class="block text-xs leading-snug text-muted-foreground">{about}</span></span>
							</a>
						{/each}
					</div>
				</details>
			{/if}
		</nav>{/if}
		<div class="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
			{#if data.authed}<button type="button" class="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 hover:bg-accent hover:text-accent-foreground" onclick={() => (paletteOpen = true)} aria-label="Go to a page or site ({mac ? '⌘K' : 'Ctrl K'})" title="Go to a page or site"><Search class="size-3.5" /><span class="hidden md:inline">Go to</span><kbd class="kbd hidden lg:inline-block">{mac ? '⌘K' : 'Ctrl K'}</kbd></button>{/if}
			{#if data.queue.active + data.queue.waiting > 0}
				<span class="inline-flex items-center gap-1.5 rounded-md border px-2 py-1" title="Background syncs running"><RefreshCw class="size-3 animate-spin" />{data.queue.active + data.queue.waiting} syncing</span>
			{/if}
			{#if data.demo}<span class="chip">demo data</span>{/if}
			{#if data.readOnly}<span class="chip">read-only</span>{/if}
			{#if data.hasPassword && data.user}
				<a href="/profile" class="inline-flex max-w-48 items-center gap-1.5 truncate rounded-md px-2 py-1 hover:bg-accent hover:text-accent-foreground" title={data.user.email ? `Signed in as ${data.user.name} (${data.user.email}), ${data.user.roleLabel}. Open your account.` : `Signed in as the owner. Open your account.`}>
					<span class="truncate"><span class="pii">{data.user.name}</span></span><span class="chip">{data.user.roleLabel}</span>
				</a>
				<form method="POST" action="/logout"><button class="rounded-md px-2 py-1 hover:bg-accent hover:text-accent-foreground">Sign out</button></form>
			{/if}
			<ThemeToggle />
			<PrivacyToggle />
		</div>
	</div>
</header>
{#if data.user?.role === 'viewer'}
	<div class="border-b bg-accent/40 px-4 py-1.5 text-center text-xs text-muted-foreground">You have view-only access: buttons that change something are greyed out.</div>
{/if}
{#if data.revoked}
	<div class="border-b bg-destructive/10 px-4 py-2 text-sm text-destructive">
		{#if data.user && !['owner', 'admin'].includes(data.user.role)}{data.revoked} Google account(s) lost access, so syncing has stopped. Ask an admin of this workspace to reconnect it.{:else}{data.revoked} Google account(s) lost access. <a class="font-medium underline" href="/accounts">Reconnect</a> to resume syncing.{/if}
	</div>
{/if}
<main class="mx-auto max-w-[1400px] px-4 py-6 transition-opacity duration-200 {slow ? 'opacity-60' : ''}" aria-busy={loading || undefined}>{#key page.url.pathname.split('/').slice(1, 3).join('/')}<div class="page-in">{@render children()}</div>{/key}</main>
<footer class="mx-auto max-w-[1400px] px-4 pb-8 text-xs text-muted-foreground"><a class="hover:underline" href="/compare">Compare</a> · <a class="hover:underline" href="/privacy">Privacy policy</a> · <a class="hover:underline" href="/terms">Terms of service</a></footer>
