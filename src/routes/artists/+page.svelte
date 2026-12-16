<script lang="ts">
	import { artistHref } from '#lib/links.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let filter = $state('');
	let shown = $derived.by(() => {
		const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
		return words.length
			? data.artists.filter((artist) =>
					words.every((word) => artist.name.toLowerCase().includes(word))
				)
			: data.artists;
	});

	const count = (n: number) => (n === 1 ? '1 tab' : `${n} tabs`);
</script>

<svelte:head>
	<title>Artists · tabster</title>
</svelte:head>

<div class="artists">
	<div class="toolbar">
		<h1>Artists</h1>
		<span class="muted">
			{data.artists.length === 1 ? '1 artist' : `${data.artists.length} artists`}
		</span>
		{#if data.artists.length}
			<label class="visually-hidden" for="artist-filter">Find an artist</label>
			<input
				id="artist-filter"
				type="search"
				placeholder="Find an artist"
				autocomplete="off"
				bind:value={filter}
			/>
		{/if}
	</div>

	{#if !data.artists.length}
		<p class="muted">No tab has an artist yet. Set one with Edit in the library.</p>
	{:else if !shown.length}
		<p class="muted">No artist matches “{filter}”.</p>
	{:else}
		<ul aria-label="Artists">
			{#each shown as artist (artist.name)}
				<li>
					<a href={artistHref(artist.name)}>{artist.name}</a>
					<span class="muted">{count(artist.tabCount)}</span>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<style>
	.artists {
		display: flex;
		flex-direction: column;
		gap: var(--gap);
		max-width: 56rem;
		margin: 0 auto;
		padding: 1rem;
	}

	.toolbar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--gap);
	}

	.toolbar input {
		flex: 1;
		min-width: 12rem;
		max-width: 24rem;
		margin-left: auto;
	}

	ul {
		margin: 0;
		padding: 0;
		columns: 3 16rem;
		column-gap: 2rem;
		list-style: none;
	}

	li {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--gap);
		padding: 0.3rem 0;
		border-bottom: 1px solid var(--border);
		break-inside: avoid;
	}

	a {
		overflow-wrap: anywhere;
		font-weight: 600;
		color: var(--text);
	}

	a:hover {
		color: var(--accent);
	}

	span {
		font-size: 0.85rem;
		white-space: nowrap;
	}

	p {
		margin: 0;
	}
</style>
