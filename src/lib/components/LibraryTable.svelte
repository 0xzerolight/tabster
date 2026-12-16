<script lang="ts">
	import { resolve } from '$app/paths';
	import { artistHref } from '#lib/links.js';
	import { DIFFICULTY_LABELS } from '#lib/marks.js';
	import { defaultDirection, searchString, type ListQuery } from '#lib/query.js';
	import type { LibraryItem, LibrarySort } from '#lib/types.js';
	import MarkToggle from './MarkToggle.svelte';

	interface Props {
		items: LibraryItem[];
		query: ListQuery;
		onedit: (item: LibraryItem) => void;
		ondelete: (item: LibraryItem) => void;
		/** "Add to playlist" on a row. */
		onplaylist: (item: LibraryItem) => void;
		/** After a favourite or learned mark was saved. */
		onmarked: () => unknown;
	}

	let { items, query, onedit, ondelete, onplaylist, onmarked }: Props = $props();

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
		return resolve(`/${searchString({ ...query, sort, dir, page: 1 })}`);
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
				<th class="wide">Difficulty</th>
				{@render header('added', 'Added', true)}
				<th><span class="visually-hidden">Actions</span></th>
			</tr>
		</thead>
		<tbody>
			{#each items as item (item.id)}
				<tr>
					<td class="title">
						<div class="named">
							<MarkToggle
								tabId={item.id}
								mark="favourite"
								on={item.favourite}
								title={item.title}
								onchange={onmarked}
							/>
							<div>
								<a href={resolve('/tab/[id]', { id: String(item.id) })}>{item.title}</a>
								{#if item.artist}
									<a class="inline-artist muted" href={artistHref(item.artist)}>{item.artist}</a>
								{/if}
							</div>
						</div>
					</td>
					<td class="wide">
						{#if item.artist}
							<a class="artist" href={artistHref(item.artist)}>{item.artist}</a>
						{/if}
					</td>
					<td class="wide tracks">
						<span class="count" title="{item.trackCount} tracks">{item.trackCount}</span>
						{item.instruments.join(', ')}
					</td>
					<td class="wide">{item.tuning ?? '–'}</td>
					<td class="wide">{item.difficulty ? DIFFICULTY_LABELS[item.difficulty] : '–'}</td>
					<td class="wide added">
						<time datetime={item.createdAt}>{dateFormat.format(new Date(item.createdAt))}</time>
					</td>
					<td class="actions">
						<MarkToggle
							tabId={item.id}
							mark="learned"
							on={item.learned}
							title={item.title}
							onchange={onmarked}
						/>
						<button
							type="button"
							onclick={() => onplaylist(item)}
							aria-label="Add {item.title} to a playlist"
							title="Add to playlist"
						>
							+
						</button>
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

	.named {
		display: flex;
		align-items: flex-start;
		gap: 0.25rem;
		margin-left: -0.45rem;
	}

	.title a {
		font-weight: 600;
		color: var(--text);
	}

	.title a:hover {
		color: var(--accent);
	}

	.title a.inline-artist {
		display: none;
		font-weight: normal;
		color: var(--muted);
	}

	.artist {
		color: var(--text);
	}

	.artist:hover,
	.title a.inline-artist:hover {
		color: var(--accent);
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

		.title a.inline-artist {
			display: block;
			font-size: 0.9rem;
		}
	}
</style>
