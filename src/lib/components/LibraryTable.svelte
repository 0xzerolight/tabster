<script lang="ts">
	import { tick as rendered } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { tick } from '#lib/bulk.js';
	import BulkBar from '#lib/components/BulkBar.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import { DIFFICULTY_LABELS } from '#lib/marks.js';
	import { defaultDirection, NO_FILTERS, searchString, type ListQuery } from '#lib/query.js';
	import type { LibraryItem, LibrarySort } from '#lib/types.js';
	import LocalTime from './LocalTime.svelte';
	import MarkToggle from './MarkToggle.svelte';

	interface Props {
		items: LibraryItem[];
		/** The listing shown. */
		query: ListQuery;
		/** The listing asked for last, which another order is added to. */
		wanted: ListQuery;
		onedit: (item: LibraryItem) => void;
		ondelete: (item: LibraryItem) => void;
		/** "Add to playlist" on a row. */
		onplaylist: (item: LibraryItem) => void;
		/** After a favourite or learned mark was saved, or the selected tabs were changed. */
		onmarked: () => unknown;
	}

	let { items, query, wanted, onedit, ondelete, onplaylist, onmarked }: Props = $props();

	/** The listing shown: another search, filter, order or page starts with nothing selected. */
	let address = $derived(searchString(query));
	/** The selected rows, and the row ticked last, where a range (Shift+click) starts. */
	let selection = $derived.by<{ ids: number[]; last: number | null }>(() => {
		void address;
		return { ids: [], last: null };
	});
	let selected = $derived(selection.ids);
	/** The selected tabs, in the table's order; one that left the listing is no longer one of them. */
	let chosen = $derived(items.filter((item) => selected.includes(item.id)));

	function select(event: MouseEvent & { currentTarget: HTMLInputElement }, id: number) {
		const shown = items.map((item) => item.id);
		const from = event.shiftKey ? selection.last : null;
		const ids = tick(selected, shown, id, event.currentTarget.checked, from);
		selection = { ids, last: id };
	}

	function selectAll(on: boolean) {
		selection = { ids: on ? items.map((item) => item.id) : [], last: null };
	}

	/**
	 * Puts the focus on "Select all shown", when the bar's button that had it is
	 * gone. Of the two boxes (the table's head, the sort row) one shows, and only
	 * that one takes the focus.
	 */
	function focusAll() {
		for (const box of document.querySelectorAll<HTMLElement>('.select-all')) {
			box.focus({ preventScroll: true });
		}
	}

	async function onchanged() {
		await onmarked();
		await rendered();
		if (document.activeElement === document.body) focusAll();
	}

	const columns: { sort: LibrarySort; label: string; wide: boolean }[] = [
		{ sort: 'title', label: 'Title', wide: false },
		{ sort: 'artist', label: 'Artist', wide: true }
	];

	/** The link a column header points at: its default direction, or the other one if active. */
	function sortHref(sort: LibrarySort) {
		const dir =
			wanted.sort === sort ? (wanted.dir === 'asc' ? 'desc' : 'asc') : defaultDirection(sort);
		return resolve(`/${searchString({ ...wanted, sort, dir, page: 1 })}`);
	}

	/** An artist's tabs: the library narrowed to that name, in the order it is in now. */
	const artistHref = (artist: string) =>
		resolve(`/${searchString({ ...wanted, ...NO_FILTERS, q: '', artist, page: 1 })}`);

	function ariaSort(sort: LibrarySort) {
		if (query.sort !== sort) return 'none';
		return query.dir === 'asc' ? 'ascending' : 'descending';
	}

	/** Where the columns do not fit, one sort menu stands in for their headers. */
	const SORTS: { value: `${LibrarySort}:${'asc' | 'desc'}`; label: string }[] = [
		{ value: 'title:asc', label: 'Title A–Z' },
		{ value: 'title:desc', label: 'Title Z–A' },
		{ value: 'artist:asc', label: 'Artist A–Z' },
		{ value: 'artist:desc', label: 'Artist Z–A' },
		{ value: 'added:desc', label: 'Newest first' },
		{ value: 'added:asc', label: 'Oldest first' },
		{ value: 'opened:desc', label: 'Last opened first' },
		{ value: 'opened:asc', label: 'Last opened last' },
		{ value: 'difficulty:asc', label: 'Easiest first' },
		{ value: 'difficulty:desc', label: 'Hardest first' }
	];

	function sortBy(value: string) {
		const [sort, dir] = value.split(':') as [LibrarySort, 'asc' | 'desc'];
		void goto(resolve(`/${searchString({ ...wanted, sort, dir, page: 1 })}`), { reset: false });
	}
</script>

{#snippet header(sort: LibrarySort, label: string, wide: boolean)}
	<th class:wide aria-sort={ariaSort(sort)}>
		<a href={sortHref(sort)} data-sveltekit-reset="false">
			{label}
			{#if query.sort === sort}
				<Icon name={query.dir === 'asc' ? 'arrow-up' : 'arrow-down'} size={12} />
			{/if}
		</a>
	</th>
{/snippet}

{#snippet artistLink(artist: string, kind: 'artist' | 'inline-artist')}
	<a
		class={kind}
		href={artistHref(artist)}
		title="Every tab by {artist}"
		data-sveltekit-reset="false"
	>
		{artist}
	</a>
{/snippet}

{#snippet all()}
	<label class="pick">
		<input
			type="checkbox"
			class="select-all"
			aria-label="Select all shown"
			title="Select all shown"
			autocomplete="off"
			checked={chosen.length === items.length}
			indeterminate={chosen.length > 0 && chosen.length < items.length}
			onchange={(event) => selectAll(event.currentTarget.checked)}
		/>
	</label>
{/snippet}

<div class="sort">
	{@render all()}
	<label>
		Sort
		<select
			value={`${wanted.sort}:${wanted.dir}`}
			onchange={(event) => sortBy(event.currentTarget.value)}
		>
			{#each SORTS as option (option.value)}
				<option value={option.value}>{option.label}</option>
			{/each}
		</select>
	</label>
</div>

<div class="scroller">
	<table class="rows">
		<thead>
			<tr>
				<th class="select">{@render all()}</th>
				<th class="star"><span class="visually-hidden">Favourite</span></th>
				{#each columns as column (column.sort)}
					{@render header(column.sort, column.label, column.wide)}
				{/each}
				<th class="wide">Tuning</th>
				{@render header('difficulty', 'Difficulty', true)}
				{@render header('added', 'Added', true)}
				{@render header('opened', 'Opened', true)}
				<th><span class="visually-hidden">Actions</span></th>
			</tr>
		</thead>
		<tbody>
			{#each items as item (item.id)}
				<tr class:selected={selected.includes(item.id)}>
					<td class="select">
						<label class="pick">
							<!-- Shift+click takes a range of rows, not the text between them. -->
							<input
								type="checkbox"
								aria-label="Select {item.title}"
								autocomplete="off"
								checked={selected.includes(item.id)}
								onmousedown={(event) => {
									if (event.shiftKey) event.preventDefault();
								}}
								onclick={(event) => select(event, item.id)}
							/>
						</label>
					</td>
					<td class="star">
						<MarkToggle
							tabId={item.id}
							mark="favourite"
							on={item.favourite}
							title={item.title}
							onchange={onmarked}
						/>
					</td>
					<td class="title">
						<a href={resolve('/tab/[id]', { id: String(item.id) })}>{item.title}</a>
						{#if item.artist}
							{@render artistLink(item.artist, 'inline-artist')}
						{/if}
					</td>
					<td class="wide">
						{#if item.artist}{@render artistLink(item.artist, 'artist')}{/if}
					</td>
					<td class="wide tuning">{item.tuning ?? '–'}</td>
					<td class="wide">{item.difficulty ? DIFFICULTY_LABELS[item.difficulty] : '–'}</td>
					<td class="wide added">
						<LocalTime value={item.createdAt} />
					</td>
					<td class="wide added">
						{#if item.openedAt}
							<LocalTime value={item.openedAt} />
						{:else}
							–
						{/if}
					</td>
					<td class="actions">
						<div>
							<MarkToggle
								tabId={item.id}
								mark="learned"
								on={item.learned}
								title={item.title}
								onchange={onmarked}
							/>
							<button
								type="button"
								class="ghost icon"
								onclick={() => onplaylist(item)}
								aria-label="Add {item.title} to a playlist"
								title="Add to a playlist"
							>
								<Icon name="playlist" />
							</button>
							<button
								type="button"
								class="ghost icon"
								onclick={() => onedit(item)}
								aria-label="Edit {item.title}"
								title="Edit the title and artist"
							>
								<Icon name="edit" />
							</button>
							<button
								type="button"
								class="ghost icon delete"
								onclick={() => ondelete(item)}
								aria-label="Delete {item.title}"
								title="Delete"
							>
								<Icon name="trash" />
							</button>
						</div>
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

<BulkBar
	items={chosen}
	{address}
	onclear={() => {
		selectAll(false);
		focusAll();
	}}
	{onchanged}
/>

<style>
	.scroller {
		overflow-x: auto;
		border-top: 1px solid var(--border);
	}

	th a {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		color: inherit;
	}

	th a:hover,
	th[aria-sort]:not([aria-sort='none']) a {
		color: var(--text);
		text-decoration: none;
	}

	.select {
		width: 2.375rem;
		padding: 0 0 0 0.625rem;
	}

	/* The checkbox and the room around it: 0.375rem at its left, which every row
	   takes off its padding, so that the box is in line with the filters. */
	.pick {
		position: relative;
		display: grid;
		place-items: center;
		width: 1.75rem;
		height: var(--control);
		cursor: pointer;
	}

	.pick input {
		position: relative;
		z-index: 1;
		margin: 0;
		cursor: inherit;
	}

	:is(.selected, .selected:hover) {
		background: var(--accent-soft);
	}

	/* A row reached with Tab stays clear of the selection bar at the window's edge. */
	tbody :is(a, input),
	tbody :global(button) {
		scroll-margin-bottom: 4rem;
	}

	.star {
		width: 2.5rem;
		padding: 0 0 0 0.5rem;
	}

	.title,
	.star + th {
		padding-left: 0.25rem;
	}

	.title a:not(.inline-artist) {
		color: var(--text);
		font-weight: 600;
	}

	.artist {
		color: inherit;
	}

	.inline-artist {
		display: none;
		color: var(--text-2);
		font-size: var(--size-s);
	}

	.title a:hover,
	.artist:hover {
		color: var(--accent);
		text-decoration: none;
	}

	.tuning,
	.added {
		white-space: nowrap;
	}

	.added {
		font-variant-numeric: tabular-nums;
	}

	.actions {
		width: 1%;
		padding-right: 0.5rem;
	}

	.actions div {
		display: flex;
		justify-content: flex-end;
		gap: 0.125rem;
	}

	.actions button:not([aria-pressed='true']) {
		color: var(--text-3);
	}

	.actions button:hover:not(:disabled) {
		color: var(--text);
	}

	.actions .delete:hover:not(:disabled) {
		color: var(--danger);
	}

	.sort {
		display: none;
		align-items: center;
		gap: 0.5rem;
		padding: 0.5rem 1rem;
		border-top: 1px solid var(--border);
		color: var(--text-2);
		font-size: var(--size-s);
	}

	.sort > .pick {
		display: none;
	}

	.sort label:not(.pick) {
		display: flex;
		flex: 1;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
	}

	/* A finger's room over and under the row's buttons, which look no larger. */
	@media (pointer: coarse) {
		.pick::after,
		.star :global(button::after),
		.actions :global(button::after) {
			content: '';
			position: absolute;
			/* From inside the button's border, across half the gap to the next one. */
			inset: calc(-0.25rem - 1px) -2px;
		}

		.star :global(button),
		.actions :global(button) {
			position: relative;
		}
	}

	@media (max-width: 56.25em) {
		.sort {
			display: flex;
		}

		.wide {
			display: none;
		}

		.inline-artist {
			display: block;
			width: fit-content;
		}
	}

	/* A phone: a list, each tab's title and artist between its star and its buttons. */
	@media (max-width: 40em) {
		.scroller {
			container-type: inline-size;
		}

		.sort {
			padding-inline: 0.375rem 0.75rem;
		}

		.sort > .pick {
			display: grid;
		}

		.sort select {
			flex: 1;
			min-width: 0;
		}

		thead {
			display: none;
		}

		tr {
			display: flex;
			align-items: center;
			padding: 0.375rem 0.25rem 0.375rem 0.375rem;
			border-bottom: 1px solid var(--border);
		}

		tbody tr:last-child {
			border-bottom: 0;
		}

		td {
			height: auto;
			padding: 0;
			border: 0;
		}

		.select {
			width: auto;
			padding: 0;
		}

		.star {
			width: auto;
			padding: 0;
		}

		.title {
			flex: 1;
			min-width: 0;
			padding-left: 0.25rem;
			overflow-wrap: anywhere;
		}

		.actions {
			width: auto;
			padding: 0;
		}
	}

	/* Less than about 8rem beside the buttons for the title (large text, a very
	   narrow phone): the buttons go under it. */
	@container (max-width: 22rem) {
		tr {
			flex-wrap: wrap;
			row-gap: 0.25rem;
		}

		.actions {
			flex-basis: 100%;
		}
	}
</style>
