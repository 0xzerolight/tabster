<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
	import { DIFFICULTIES, DIFFICULTY_LABELS } from '#lib/marks.js';
	import {
		DEFAULT_SAVED_FILTERS,
		filterString,
		hasFilters,
		NO_FILTERS,
		searchString,
		type DifficultyFilter,
		type LearnedFilter,
		type ListQuery,
		type SavedFilters
	} from '#lib/query.js';
	import type { FilterOptions } from '#lib/types.js';

	// The library's filters. Each change goes into the URL (page 1, the search
	// and sort kept), so the filtered view can be bookmarked and shared,
	// and is saved, so the library opens with it.

	interface Props {
		query: ListQuery;
		options: FilterOptions;
		/** Saves the filters just chosen. */
		onsave: (change: Partial<SavedFilters>) => void;
	}

	let { query, options, onsave }: Props = $props();

	function apply(change: Partial<SavedFilters>) {
		onsave(change);
		void goto(resolve(`/${filterString({ ...query, ...change, page: 1 })}`), { reset: false });
	}

	const value = (event: Event) => (event.currentTarget as HTMLSelectElement).value;

	let clearHref = $derived(resolve(`/${filterString({ ...query, ...NO_FILTERS, page: 1 })}`));

	// On a phone the filters fold away behind a button that counts those on.
	const id = $props.id();
	let unfolded = $state(false);
	let count = $derived(
		[query.instrument, query.tuning, query.difficulty, query.learned, query.artist].filter(Boolean)
			.length + (query.favourites ? 1 : 0)
	);
	/** Without the artist a link in the table narrowed the library to. */
	let allArtistsHref = $derived(resolve(`/${searchString({ ...query, artist: '', page: 1 })}`));
</script>

<button
	type="button"
	class="fold"
	aria-expanded={unfolded}
	aria-controls={`${id}-filters`}
	onclick={() => (unfolded = !unfolded)}
>
	<Icon name="sliders" />
	Filters{count ? ` (${count} on)` : ''}
	<Icon name={unfolded ? 'chevron-up' : 'chevron-down'} size={14} />
</button>
<div class="filters" class:unfolded id={`${id}-filters`} role="group" aria-label="Filters">
	{#if query.artist}
		<a
			class="button artist"
			href={allArtistsHref}
			title="Show every artist again"
			data-sveltekit-reset="false"
		>
			Artist: {query.artist}
			<Icon name="x" size={14} />
		</a>
	{/if}
	<select
		aria-label="Instrument"
		value={query.instrument}
		onchange={(event) => apply({ instrument: value(event) })}
	>
		<option value="">Any instrument</option>
		{#each options.instruments as family (family.slug)}
			<option value={family.slug}>{family.name}</option>
		{/each}
	</select>
	<select
		aria-label="Tuning"
		value={query.tuning}
		onchange={(event) => apply({ tuning: value(event) })}
	>
		<option value="">Any tuning</option>
		{#each options.tunings as tuning (tuning)}
			<option value={tuning}>{tuning}</option>
		{/each}
		{#if query.tuning && !options.tunings.includes(query.tuning)}
			<option value={query.tuning}>{query.tuning}</option>
		{/if}
	</select>
	<select
		aria-label="Difficulty"
		value={query.difficulty}
		onchange={(event) => apply({ difficulty: value(event) as DifficultyFilter | '' })}
	>
		<option value="">Any difficulty</option>
		{#each DIFFICULTIES as level (level)}
			<option value={level}>{DIFFICULTY_LABELS[level]}</option>
		{/each}
		<option value="unrated">Not rated</option>
	</select>
	<select
		aria-label="Learned"
		value={query.learned}
		onchange={(event) => apply({ learned: value(event) as LearnedFilter | '' })}
	>
		<option value="">Learned or not</option>
		<option value="yes">Learned</option>
		<option value="no">Not learned</option>
	</select>
	<label class="check" class:on={query.favourites}>
		<input
			type="checkbox"
			checked={query.favourites}
			onchange={(event) => apply({ favourites: event.currentTarget.checked })}
		/>
		Favourites only
	</label>
	{#if hasFilters(query)}
		<a
			class="button ghost"
			href={clearHref}
			data-sveltekit-reset="false"
			onclick={() => onsave(DEFAULT_SAVED_FILTERS)}
		>
			<Icon name="x" size={14} />
			Clear filters
		</a>
	{/if}
</div>

<style>
	.filters {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	select {
		max-width: 12rem;
		background-color: var(--bg);
	}

	/* A filter that is on stands out from those that are not. */
	select:has(option:checked:not([value=''])) {
		border-color: var(--accent);
		background-color: var(--accent-soft);
	}

	.check {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		min-height: var(--control);
		padding: 0 0.625rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--bg);
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
	}

	.check.on,
	.artist {
		border-color: var(--accent);
		background: var(--accent-soft);
	}

	.artist {
		max-width: 100%;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.fold {
		display: none;
	}

	/* A phone, upright or on its side. */
	@media (max-width: 40em), (max-height: 31.25em) {
		.fold {
			display: inline-flex;
		}

		.fold[aria-expanded='true'] {
			margin-bottom: 0.5rem;
		}

		.filters:not(.unfolded) {
			display: none;
		}
	}

	@media (max-width: 40em) {
		select {
			flex: 1 1 10rem;
			max-width: none;
		}
	}
</style>
