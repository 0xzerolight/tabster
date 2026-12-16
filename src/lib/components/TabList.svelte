<script lang="ts" generics="T extends LibraryItem">
	import type { Snippet } from 'svelte';
	import { resolve } from '$app/paths';
	import type { ResolvedPathname } from '$app/types';
	import { artistHref } from '#lib/links.js';
	import { DIFFICULTY_LABELS } from '#lib/marks.js';
	import type { LibraryItem } from '#lib/types.js';
	import MarkToggle from './MarkToggle.svelte';

	// A compact list of tabs (My tabs, playlists, artist pages): the favourite
	// star, the title linking to the player, what the tab is, the learned tick,
	// and whatever the page adds at the end of each row.

	interface Props {
		items: T[];
		/** The list's accessible name. */
		label: string;
		/** Where a title links; the tab's player by default. */
		href?: (item: T) => ResolvedPathname;
		/** Link each artist to their page (not on that page itself). */
		artistLinks?: boolean;
		/** After a favourite or learned mark was saved. */
		onmarked?: () => unknown;
		/** The end of each row: when it was opened, reorder buttons... */
		actions?: Snippet<[T, number]>;
	}

	let { items, label, href, artistLinks = true, onmarked, actions }: Props = $props();

	const playerHref = (item: T) => resolve('/tab/[id]', { id: String(item.id) });

	function details(item: T): string {
		return [
			item.instruments.join(', '),
			item.tuning,
			item.difficulty ? DIFFICULTY_LABELS[item.difficulty] : null
		]
			.filter(Boolean)
			.join(' · ');
	}
</script>

<ul class="tab-list" aria-label={label}>
	{#each items as item, index (item.id)}
		<li>
			<MarkToggle
				tabId={item.id}
				mark="favourite"
				on={item.favourite}
				title={item.title}
				onchange={onmarked}
			/>
			<div class="text">
				<a class="title" href={(href ?? playerHref)(item)}>{item.title}</a>
				<span class="muted details">
					{#if item.artist && artistLinks}
						<a class="artist" href={artistHref(item.artist)}>{item.artist}</a> ·
					{:else if item.artist}
						{item.artist} ·
					{/if}
					{details(item)}
				</span>
			</div>
			<div class="end">
				<MarkToggle
					tabId={item.id}
					mark="learned"
					on={item.learned}
					title={item.title}
					onchange={onmarked}
				/>
				{@render actions?.(item, index)}
			</div>
		</li>
	{/each}
</ul>

<style>
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.5rem;
		min-height: 3rem;
		padding: 0.25rem 0.5rem;
		border-top: 1px solid var(--border);
	}

	/* Room for a title before the actions move to a line of their own. */
	.text {
		display: flex;
		flex: 1 1 8rem;
		flex-direction: column;
		min-width: 0;
	}

	.title {
		overflow: hidden;
		color: var(--text);
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.details {
		overflow: hidden;
		font-size: var(--size-s);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.artist {
		color: inherit;
	}

	.title:hover,
	.artist:hover {
		color: var(--accent);
		text-decoration: none;
	}

	.end {
		display: flex;
		margin-left: auto;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: 0.125rem;
	}
</style>
