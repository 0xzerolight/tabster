<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
	import TabList from '#lib/components/TabList.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{data.name} · tabster</title>
</svelte:head>

<div class="page">
	<div class="narrow">
		<a class="button ghost back" href={resolve('/artists')}>
			<Icon name="arrow-left" />
			Artists
		</a>
		<header class="page-head">
			<h1>{data.name}</h1>
			<span class="muted">{data.items.length === 1 ? '1 tab' : `${data.items.length} tabs`}</span>
		</header>
		<section class="card">
			<TabList
				items={data.items}
				label="Tabs by {data.name}"
				artistLinks={false}
				onmarked={() => invalidate('app:artist')}
			/>
		</section>
	</div>
</div>

<style>
	/* The first row of the list needs no line over it. */
	.card :global(li:first-child) {
		border-top: 0;
	}
</style>
