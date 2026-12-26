<script lang="ts">
	import { onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { navigating } from '$app/state';
	import Icon from '#lib/components/Icon.svelte';
	import { searchString, type ListQuery } from '#lib/query.js';

	interface Props {
		query: ListQuery;
	}

	let { query }: Props = $props();

	// What the user is typing, until the URL has caught up with it; otherwise the
	// box shows the URL's search (so back and forward update it too).
	let typed = $state<string | null>(null);
	let text = $derived(typed ?? query.q);
	let timer: ReturnType<typeof setTimeout> | undefined;

	/** Every other parameter of the current view, for the form's plain submission. */
	let kept = $derived([
		...new URLSearchParams(searchString({ ...query, q: '', page: 1 })).entries()
	]);

	function search(value: string) {
		clearTimeout(timer);
		const href = resolve(`/${searchString({ ...query, q: value, page: 1 })}`);
		// Replace the history entry and keep focus and scroll: typing is one search.
		void goto(href, { replace: true, reset: false }).finally(() => {
			if (typed === value) typed = null;
		});
	}

	function oninput(event: Event) {
		const value = (event.currentTarget as HTMLInputElement).value;
		typed = value;
		clearTimeout(timer);
		timer = setTimeout(() => {
			// A tab or another page opened meanwhile: the search is over.
			if (navigating.to && navigating.to.route.id !== '/') return;
			search(value);
		}, 250);
	}

	onDestroy(() => clearTimeout(timer));

	function onsubmit(event: SubmitEvent) {
		event.preventDefault();
		search(text);
	}
</script>

<form method="get" role="search" {onsubmit}>
	<label class="visually-hidden" for="library-search">Search the library</label>
	<Icon name="search" />
	<input
		id="library-search"
		type="search"
		name="q"
		placeholder="Search title, artist or album"
		autocomplete="off"
		spellcheck="false"
		value={text}
		{oninput}
	/>
	<!-- Without JavaScript the form submits these too: the sort and filters stay. -->
	{#each kept as [name, value] (name)}
		<input type="hidden" {name} {value} />
	{/each}
</form>

<style>
	form {
		position: relative;
		display: flex;
		align-items: center;
		color: var(--text-3);
	}

	form :global(.icon) {
		position: absolute;
		left: 0.625rem;
		pointer-events: none;
	}

	input[type='search'] {
		width: 100%;
		padding-left: 2rem;
		background: var(--bg);
	}
</style>
