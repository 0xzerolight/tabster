<script lang="ts">
	import { resolve } from '$app/paths';
	import { defaultDirection, searchString, type ListQuery } from '#lib/query.js';
	import type { LibraryItem, LibrarySort } from '#lib/types.js';

	interface Props {
		items: LibraryItem[];
		query: ListQuery;
		onedit: (item: LibraryItem) => void;
		ondelete: (item: LibraryItem) => void;
	}

	let { items, query, onedit, ondelete }: Props = $props();

	const columns: { sort: LibrarySort; label: string; wide: boolean }[] = [
		{ sort: 'title', label: 'Title', wide: false },
		{ sort: 'artist', label: 'Artist', wide: true }
	];

	// Formatted in UTC so the server's and the browser's rendering agree.
	const dateFormat = new Intl.DateTimeFormat('en-GB', {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		timeZone: 'UTC'
	});

	/** The link a column header points at: its default direction, or the other one if active. */
	function sortHref(sort: LibrarySort) {
		const dir =
			query.sort === sort ? (query.dir === 'asc' ? 'desc' : 'asc') : defaultDirection(sort);
		return resolve(`/${searchString({ q: query.q, sort, dir, page: 1 })}`);
	}

	function ariaSort(sort: LibrarySort) {
		if (query.sort !== sort) return 'none';
		return query.dir === 'asc' ? 'ascending' : 'descending';
	}

	const arrow = (sort: LibrarySort) =>
		query.sort === sort ? (query.dir === 'asc' ? '↑' : '↓') : '';
</script>

{#snippet header(sort: LibrarySort, label: string, wide: boolean)}
	<th class:wide aria-sort={ariaSort(sort)}>
		<a href={sortHref(sort)} data-sveltekit-reset="false">
			{label}<span class="arrow" aria-hidden="true">{arrow(sort)}</span>
		</a>
	</th>
{/snippet}

<div class="scroller">
	<table>
		<thead>
			<tr>
				{#each columns as column (column.sort)}
					{@render header(column.sort, column.label, column.wide)}
				{/each}
				<th class="wide">Tracks</th>
				<th class="wide">Tuning</th>
				{@render header('added', 'Added', true)}
				<th><span class="visually-hidden">Actions</span></th>
			</tr>
		</thead>
		<tbody>
			{#each items as item (item.id)}
				<tr>
					<td class="title">
						<a href={resolve('/tab/[id]', { id: String(item.id) })}>{item.title}</a>
						{#if item.artist}<span class="inline-artist muted">{item.artist}</span>{/if}
					</td>
					<td class="wide">{item.artist}</td>
					<td class="wide tracks">
						<span class="count" title="{item.trackCount} tracks">{item.trackCount}</span>
						{item.instruments.join(', ')}
					</td>
					<td class="wide">{item.tuning ?? '–'}</td>
					<td class="wide added">
						<time datetime={item.createdAt}>{dateFormat.format(new Date(item.createdAt))}</time>
					</td>
					<td class="actions">
						<button type="button" onclick={() => onedit(item)} aria-label="Edit {item.title}">
							Edit
						</button>
						<button
							type="button"
							class="danger"
							onclick={() => ondelete(item)}
							aria-label="Delete {item.title}"
						>
							Delete
						</button>
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>

<style>
	.scroller {
		overflow-x: auto;
	}

	th a {
		color: inherit;
		display: inline-flex;
		gap: 0.25rem;
	}

	.arrow {
		color: var(--accent);
	}

	td {
		vertical-align: top;
	}

	.title a {
		font-weight: 600;
		color: var(--text);
	}

	.title a:hover {
		color: var(--accent);
	}

	.inline-artist {
		display: none;
	}

	.count {
		display: inline-block;
		min-width: 1.5rem;
		padding: 0 0.35rem;
		margin-right: 0.25rem;
		border-radius: var(--radius);
		background: var(--surface-2);
		text-align: center;
		font-size: 0.85rem;
	}

	.added {
		white-space: nowrap;
		color: var(--muted);
	}

	.actions {
		text-align: right;
		white-space: nowrap;
	}

	.actions button {
		padding: 0.2rem 0.55rem;
		font-size: 0.85rem;
	}

	@media (max-width: 700px) {
		.wide {
			display: none;
		}

		.inline-artist {
			display: block;
			font-size: 0.9rem;
		}
	}
</style>
