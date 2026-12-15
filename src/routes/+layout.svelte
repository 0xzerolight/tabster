<script lang="ts">
	import '../app.css';
	import { resolve } from '$app/paths';
	import favicon from '#lib/assets/favicon.svg';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<div class="app">
	<header>
		<a class="brand" href={resolve('/')}>tabster</a>
	</header>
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
		align-items: center;
		gap: var(--gap);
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

	main {
		flex: 1;
		min-height: 0;
	}
</style>
