<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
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
		timer = setTimeout(() => search(value), 250);
	}

	function onsubmit(event: SubmitEvent) {
		event.preventDefault();
		search(text);
	}
</script>

<form method="get" role="search" {onsubmit}>
	<label class="visually-hidden" for="library-search">Search the library</label>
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
	{#if query.sort !== 'added' || query.dir !== 'desc'}
		<input type="hidden" name="sort" value={query.sort} />
		<input type="hidden" name="dir" value={query.dir} />
	{/if}
</form>

<style>
	input[type='search'] {
		width: 100%;
	}
</style>
