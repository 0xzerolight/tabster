<script lang="ts">
	import { resolve } from '$app/paths';
	import { searchString, type ListQuery } from '#lib/query.js';
	import type { LibraryPage } from '#lib/types.js';

	interface Props {
		query: ListQuery;
		page: LibraryPage;
	}

	let { query, page }: Props = $props();

	const href = (number: number) => resolve(`/${searchString({ ...query, page: number })}`);
	let first = $derived((page.page - 1) * page.pageSize + 1);
	let last = $derived(Math.min(page.page * page.pageSize, page.total));
</script>

{#if page.pageCount > 1}
	<nav aria-label="Pages">
		{#if page.page > 1}
			<a class="button" href={href(page.page - 1)} rel="prev">Previous</a>
		{/if}
		<span class="muted">
			{first}–{last} of {page.total} · page {page.page} of {page.pageCount}
		</span>
		{#if page.page < page.pageCount}
			<a class="button" href={href(page.page + 1)} rel="next">Next</a>
		{/if}
	</nav>
{/if}

<style>
	nav {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: center;
		gap: var(--gap);
		padding: 1rem 0;
	}

	.button {
		color: var(--text);
	}
</style>
