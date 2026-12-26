<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { afterNavigate, beforeNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { setAppearance } from '#lib/appearance.svelte.js';
	import favicon from '#lib/assets/favicon.svg';
	import AboutDialog from '#lib/components/AboutDialog.svelte';
	import AppearanceControls from '#lib/components/AppearanceControls.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import OfflineCopies from '#lib/components/OfflineCopies.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import { connection, keep } from '#lib/offline/connection.svelte.js';
	import { onlySearched } from '#lib/offline/strategy.js';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	onMount(() => connection.start());

	// The theme and the highlight colour, on <html> where the tokens of
	// src/app.css read them, and the browser's bar in the header's colour.
	// A shared tab's page changes nothing on the server.
	const appearance = setAppearance(
		() => data.appearance,
		() => !page.route.id?.startsWith('/s/')
	);
	$effect(() => {
		const root = document.documentElement;
		root.dataset.theme = appearance.shade;
		root.dataset.accent = appearance.accent;
		document
			.querySelector('meta[name="theme-color"]')
			?.setAttribute('content', getComputedStyle(root).getPropertyValue('--surface').trim());
	});
	let appearanceOpen = $state(false);
	let aboutOpen = $state(false);

	// A page reached within the app fetched only its data: the service worker
	// stores the page itself too, so it opens offline after a reload.
	afterNavigate(({ type, from }) => {
		connection.renew();
		if (type !== 'enter' && !onlySearched(from?.url, page.url)) keep([location.href]);
	});

	// Offline, a link loads the whole page, which the service worker answers
	// with its stored copy (or says the page needs the server), instead of
	// SvelteKit fetching the page's data and showing an error without it.
	beforeNavigate((navigation) => {
		const to = navigation.to?.url;
		if (connection.online || navigation.type !== 'link' || to?.origin !== location.origin) return;
		navigation.cancel();
		location.assign(to.href);
	});

	/**
	 * The players have the window to themselves: the owner's has its own bar
	 * with a way back, a shared tab's (/s/<token>) shows no way into the library.
	 */
	let bare = $derived(page.route.id === '/tab/[id]' || (page.route.id?.startsWith('/s/') ?? false));

	/** Which header link is the current section: the library includes the players. */
	let section = $derived.by(() => {
		const route = page.route.id ?? '';
		if (route.startsWith('/my') || route.startsWith('/playlists')) return 'my';
		if (route.startsWith('/tuner')) return 'tuner';
		return 'library';
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<div class="app">
	{#if !bare}
		<header>
			<a class="brand" href={resolve('/')}>Tabster</a>
			<nav aria-label="Main">
				<a href={resolve('/')} aria-current={section === 'library' ? 'page' : undefined}>
					Library
				</a>
				<a href={resolve('/my')} aria-current={section === 'my' ? 'page' : undefined}>My tabs</a>
				<a href={resolve('/tuner')} aria-current={section === 'tuner' ? 'page' : undefined}>
					Tuner
				</a>
			</nav>
			<div class="end">
				{#if connection.insecureNote}
					<p class="insecure">
						Offline use and installing need HTTPS or localhost.
						<button
							type="button"
							class="ghost icon"
							aria-label="Dismiss the note on offline use"
							title="Dismiss"
							onclick={() => connection.dismissInsecureNote()}
						>
							<Icon name="x" size={14} />
						</button>
					</p>
				{/if}
				{#if connection.install}
					<button
						type="button"
						title="Install Tabster as an app on this device"
						onclick={() => connection.promptInstall()}
					>
						<Icon name="download" />
						Install app
					</button>
				{/if}
				<Popover
					title="Appearance"
					label="Appearance"
					hint="Theme and highlight colour"
					kind="ghost"
					icon
					align="end"
					open={appearanceOpen}
					ontoggle={() => (appearanceOpen = !appearanceOpen)}
					onclose={() => (appearanceOpen = false)}
				>
					{#snippet button()}
						<Icon name={appearance.shade === 'dark' ? 'moon' : 'sun'} />
					{/snippet}
					<AppearanceControls />
					{#if connection.offline}
						<OfflineCopies />
					{/if}
					<hr class="menu-rule" />
					<ul class="menu">
						<li>
							<a
								class="button"
								href={resolve('/api/backup')}
								download
								aria-describedby="backup-hint"
							>
								<Icon name="download" />
								Download backup
							</a>
							<p class="hint" id="backup-hint">
								The whole library in one .tar file, without the archive folder and the import
								folder.
							</p>
						</li>
						<li>
							<button
								type="button"
								onclick={() => {
									appearanceOpen = false;
									aboutOpen = true;
								}}
							>
								<Icon name="info" />
								About Tabster…
							</button>
						</li>
					</ul>
				</Popover>
			</div>
		</header>
	{/if}
	{#if !connection.online}
		<p class="offline" role="status">
			<strong>Offline.</strong>
			{connection.offline ? 'Tabs opened on this device still open and play; changes' : 'Changes'}
			cannot be saved until Tabster can be reached again.
		</p>
	{/if}
	<main>
		{@render children()}
	</main>
</div>

{#if aboutOpen}
	<AboutDialog onclose={() => (aboutOpen = false)} />
{/if}

<style>
	/* Exactly the window's height: a page can fill it (the player) or scroll inside it (`.page`).
	   On a phone it keeps clear of the notch and the home indicator (viewport-fit=cover). */
	.app {
		display: flex;
		flex-direction: column;
		height: 100%;
		padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom)
			env(safe-area-inset-left);
	}

	header {
		display: flex;
		align-items: center;
		gap: 1.5rem;
		min-height: 3.25rem;
		padding: 0 1.5rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
	}

	.brand {
		color: var(--text);
		font-size: var(--size-l);
		font-weight: 700;
		letter-spacing: -0.02em;
	}

	.brand:hover {
		text-decoration: none;
	}

	nav {
		display: flex;
		align-self: stretch;
		gap: 1.125rem;
		min-width: 0;
		overflow-x: auto;
		scrollbar-width: none;
	}

	nav a {
		display: flex;
		align-items: center;
		border-block: 2px solid transparent;
		color: var(--text-2);
		font-weight: 500;
		white-space: nowrap;
	}

	nav a:hover {
		color: var(--text);
		text-decoration: none;
	}

	nav a[aria-current='page'] {
		border-bottom-color: var(--accent);
		color: var(--text);
	}

	.end {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin-left: auto;
	}

	.insecure {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		color: var(--text-3);
		font-size: var(--size-s);
	}

	/* Under its row's text, as wide as the panel's other content makes it. */
	.menu .hint {
		contain: inline-size;
		padding: 0 0.5rem 0.25rem 2.125rem;
	}

	.offline {
		padding: 0.5rem 1.5rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface-2);
	}

	main {
		flex: 1;
		min-height: 0;
	}

	@media (max-width: 40em) {
		header {
			gap: 1rem;
			padding: 0 0.75rem;
		}

		.offline {
			padding-inline: 0.75rem;
		}

		/* The note takes a line of its own under the links; what stands beside it in
		   .end stays on the first line, at the right. */
		header:has(.insecure) {
			flex-wrap: wrap;
		}

		header:has(.insecure) .end {
			display: contents;
		}

		.end:has(.insecure) > :global(.popover) {
			margin-left: auto;
		}

		.insecure {
			order: 1;
			flex-basis: 100%;
		}
	}

	/* Large text on a phone: the links do not fit beside the name, and take a line of their own. */
	@media (max-width: 19.5em) {
		header {
			flex-wrap: wrap;
			gap: 0 1rem;
		}

		nav {
			order: 1;
			flex-basis: 100%;
			min-height: 2.5rem;
		}
	}
</style>
