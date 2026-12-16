<script lang="ts">
	import '../app.css';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import favicon from '#lib/assets/favicon.svg';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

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

<div class="app">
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
		</header>
	{/if}
	<main>
		{@render children()}
	</main>
</div>

<style>
	/* Exactly the window's height: a page can fill it (the player) or overflow it (the library). */
	.app {
		display: flex;
		flex-direction: column;
		height: 100%;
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

	main {
		flex: 1;
		min-height: 0;
	}
</style>
