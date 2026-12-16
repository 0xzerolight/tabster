<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { afterNavigate, beforeNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import favicon from '#lib/assets/favicon.svg';
	import { connection, keep } from '#lib/offline/connection.svelte.js';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	onMount(() => connection.start());

	// A page reached within the app fetched only its data: the service worker
	// stores the page itself too, so it opens offline after a reload.
	afterNavigate(({ type }) => {
		if (type !== 'enter') keep([location.href]);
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

	/** A shared tab's read-only player (/s/<token>) shows no way into the library. */
	let shared = $derived(page.route.id?.startsWith('/s/') ?? false);

	/** Which header link is the current section: the library includes the players. */
	let section = $derived.by(() => {
		const route = page.route.id ?? '';
		if (route.startsWith('/my') || route.startsWith('/playlists')) return 'my';
		if (route.startsWith('/artists')) return 'artists';
		if (route.startsWith('/tuner')) return 'tuner';
		return 'library';
	});
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<div class={['app', page.route.id === '/tab/[id]' && 'player-page']}>
	{#if !shared}
		<header>
			<a class="brand" href={resolve('/')}>tabster</a>
			<nav aria-label="Main">
				<a href={resolve('/')} aria-current={section === 'library' ? 'page' : undefined}>
					Library
				</a>
				<a href={resolve('/my')} aria-current={section === 'my' ? 'page' : undefined}>My tabs</a>
				<a href={resolve('/artists')} aria-current={section === 'artists' ? 'page' : undefined}>
					Artists
				</a>
				<a href={resolve('/tuner')} aria-current={section === 'tuner' ? 'page' : undefined}>
					Tuner
				</a>
			</nav>
			{#if connection.insecureNote}
				<p class="insecure">
					Offline use and installing need HTTPS or localhost.
					<button
						type="button"
						aria-label="Dismiss the note on offline use"
						title="Dismiss"
						onclick={() => connection.dismissInsecureNote()}
					>
						×
					</button>
				</p>
			{/if}
			{#if connection.install}
				<button
					type="button"
					class="install"
					title="Install tabster as an app on this device"
					onclick={() => connection.promptInstall()}
				>
					Install app
				</button>
			{/if}
		</header>
	{/if}
	{#if !connection.online}
		<p class="offline" role="status">
			<strong>Offline.</strong>
			{connection.offline ? 'Tabs opened on this device still open and play; changes' : 'Changes'}
			cannot be saved until tabster can be reached again.
		</p>
	{/if}
	<main>
		{@render children()}
	</main>
</div>

<style>
	/* Exactly the window's height: a page can fill it (the player) or overflow it (the library).
	   On a phone it keeps clear of the notch and the home indicator (viewport-fit=cover). */
	.app {
		display: flex;
		flex-direction: column;
		height: 100%;
		padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom)
			env(safe-area-inset-left);
	}

	/* On a phone the player has the screen: its back link leads to the library. */
	@media (max-width: 640px), (max-height: 500px) {
		.player-page > header {
			display: none;
		}
	}

	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 1.25rem;
		padding: 0.6rem 1rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
	}

	.brand {
		color: var(--text);
		font-weight: 700;
		font-size: 1.1rem;
		letter-spacing: 0.01em;
	}

	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem 1rem;
	}

	nav a {
		color: var(--muted);
		font-weight: 550;
	}

	nav a:hover {
		color: var(--text);
		text-decoration: none;
	}

	nav a[aria-current='page'] {
		color: var(--text);
		text-decoration: underline;
		text-decoration-color: var(--accent);
		text-decoration-thickness: 2px;
		text-underline-offset: 0.35em;
	}

	.insecure {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		margin: 0 0 0 auto;
		color: var(--muted);
		font-size: 0.8rem;
	}

	.insecure button {
		padding: 0 0.4rem;
		line-height: 1.3;
	}

	.install {
		margin-left: auto;
		padding: 0.25rem 0.7rem;
		font-size: 0.9rem;
	}

	.offline {
		margin: 0;
		padding: 0.4rem 1rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface-2);
		font-size: 0.9rem;
	}

	main {
		flex: 1;
		min-height: 0;
	}
</style>
