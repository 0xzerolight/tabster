<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Icon from '#lib/components/Icon.svelte';

	// Shown in place of a page that does not exist or could not be loaded. The
	// root layout may have left its header out (the player's pages), so the way
	// back is here; a share link's visitor gets none into the library.

	let shared = $derived(page.route.id?.startsWith('/s/') ?? false);
	let heading = $derived(page.status === 404 ? 'Not found' : 'Something went wrong');
	let message = $derived.by(() => {
		if (!page.route.id) return 'There is no page at this address.';
		// SvelteKit hides what an unexpected error says.
		if (page.status >= 500) return 'Tabster could not show this page. Reload it to try again.';
		return page.error?.message;
	});
</script>

<svelte:head>
	<title>{heading} · Tabster</title>
</svelte:head>

<div class="page">
	<section class="card narrow">
		<h1>{heading}</h1>
		<p class="muted">{message}</p>
		{#if !shared}
			<a class="button" href={resolve('/')}>
				<Icon name="arrow-left" />
				Library
			</a>
		{/if}
	</section>
</div>

<style>
	.card {
		display: grid;
		justify-items: center;
		gap: var(--gap);
		padding: 3rem 1rem;
		text-align: center;
	}
</style>
