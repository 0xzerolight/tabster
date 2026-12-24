<script lang="ts">
	import { afterNavigate, invalidateAll, preloadData } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Dialog from '#lib/components/Dialog.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import TabList from '#lib/components/TabList.svelte';
	import { DEFAULT_QUERY, searchString } from '#lib/query.js';
	import type { LibraryPage } from '#lib/types.js';

	// The library's search over the tab being played. The library page finds the
	// tabs: this asks for its data, as moving to that page would.

	interface Props {
		onclose: () => void;
	}

	let { onclose }: Props = $props();

	/** How many of the tabs found are listed here; the library page has the rest. */
	const SHOWN = 10;

	let text = $state('');
	/** What was found for the text last answered; null before any search. */
	let found = $state.raw<LibraryPage | null>(null);
	let failed = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;

	let libraryHref = $derived(resolve(`/${searchString({ ...DEFAULT_QUERY, q: text })}`));

	// A tab was chosen, be it the one already open.
	afterNavigate(() => onclose());

	async function search() {
		const asked = text;
		if (!asked.trim()) {
			found = null;
			failed = false;
			return;
		}
		const answer = await preloadData(libraryHref);
		// Typed on since: that search answers.
		if (asked !== text) return;
		failed = answer.type !== 'loaded' || answer.status !== 200;
		found = answer.type === 'loaded' && !failed ? (answer.data.page as LibraryPage) : null;
	}

	function oninput() {
		clearTimeout(timer);
		timer = setTimeout(() => void search(), 250);
	}
</script>

<Dialog title="Search the library" {onclose}>
	<form
		role="search"
		onsubmit={(event) => {
			event.preventDefault();
			clearTimeout(timer);
			void search();
		}}
	>
		<Icon name="search" />
		<!-- Not type="search", whose first Escape only empties it: here Escape closes. -->
		<input
			type="text"
			role="searchbox"
			enterkeyhint="search"
			aria-label="Title, artist or album"
			placeholder="Search title, artist or album"
			autocomplete="off"
			spellcheck="false"
			bind:value={text}
			{oninput}
		/>
	</form>
	{#if failed}
		<p class="problem" role="alert">The library could not be searched; try again.</p>
	{:else if found?.items.length}
		<div class="results">
			<!-- A mark may be the open tab's own, which its page shows too. -->
			<TabList
				items={found.items.slice(0, SHOWN)}
				label="Search results"
				onmarked={() => invalidateAll()}
			/>
		</div>
		{#if found.total > SHOWN}
			<a href={libraryHref}>All {found.total} in the library</a>
		{/if}
	{:else if found}
		<p class="hint" role="status">No tabs match.</p>
	{/if}
	<div class="buttons">
		<button type="button" onclick={onclose}>Close</button>
	</div>
</Dialog>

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

	input {
		width: 100%;
		padding-left: 2rem;
		background: var(--bg);
		color: var(--text);
	}

	.results {
		max-height: 50dvh;
		overflow: auto;
	}
</style>
