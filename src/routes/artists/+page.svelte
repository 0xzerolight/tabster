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

<div class="page">
	<section class="card narrow">
		<div class="card-head">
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
			<p class="card-row muted">
				No tab has an artist yet. Set one with the edit button of a row in the library.
			</p>
		{:else if !shown.length}
			<p class="card-row muted">No artist matches “{filter}”.</p>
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
	</section>
</div>

<style>
	input {
		flex: 1;
		min-width: 12rem;
		max-width: 20rem;
		margin-left: auto;
		background: var(--bg);
	}

	ul {
		margin: 0;
		padding: 0.5rem 1rem 0.75rem;
		border-top: 1px solid var(--border);
		columns: 3 16rem;
		column-gap: 2rem;
		list-style: none;
	}

	li {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--gap);
		padding: 0.4375rem 0;
		border-bottom: 1px solid var(--border);
		break-inside: avoid;
	}

	a {
		overflow-wrap: anywhere;
		color: var(--text);
		font-weight: 600;
	}

	a:hover {
		color: var(--accent);
		text-decoration: none;
	}

	li span {
		font-size: var(--size-s);
		white-space: nowrap;
	}

	@media (max-width: 640px) {
		ul {
			padding-inline: 0.75rem;
		}
	}
</style>
