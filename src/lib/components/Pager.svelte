<script lang="ts">
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
	import { searchString, type ListQuery } from '#lib/query.js';
	import type { LibraryPage } from '#lib/types.js';

	interface Props {
		/** The listing shown. */
		query: ListQuery;
		/** The listing asked for last, whose pages the links go to. */
		wanted: ListQuery;
		page: LibraryPage;
	}

	let { query, wanted, page }: Props = $props();

	/** The page asked for last: an address can ask for one past the last, which shows the last. */
	let at = $derived(wanted.page === query.page ? page.page : wanted.page);
	const href = (number: number) => resolve(`/${searchString({ ...wanted, page: number })}`);
	let first = $derived((page.page - 1) * page.pageSize + 1);
	let last = $derived(Math.min(page.page * page.pageSize, page.total));
</script>

{#if page.pageCount > 1}
	<nav aria-label="Pages">
		<span>{first}–{last} of {page.total}</span>
		<span class="steps">
			{#if page.page > 1}
				<a class="button ghost" href={href(at - 1)} rel="prev">
					<Icon name="chevron-left" />
					Previous
				</a>
			{/if}
			<span>Page {page.page} of {page.pageCount}</span>
			{#if page.page < page.pageCount}
				<a class="button ghost" href={href(at + 1)} rel="next">
					Next
					<Icon name="chevron-right" />
				</a>
			{/if}
		</span>
	</nav>
{/if}

<style>
	nav {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem var(--gap);
		padding: 0.375rem 0.5rem 0.375rem 1rem;
		border-top: 1px solid var(--border);
		color: var(--text-3);
		font-size: var(--size-s);
	}

	.steps {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
</style>
