<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import TabList from '#lib/components/TabList.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{data.name} · tabster</title>
</svelte:head>

<div class="artist">
	<p class="muted kind"><a href={resolve('/artists')}>Artists</a></p>
	<h1>{data.name}</h1>
	<p class="muted">{data.items.length === 1 ? '1 tab' : `${data.items.length} tabs`}</p>
	<TabList
		items={data.items}
		label="Tabs by {data.name}"
		artistLinks={false}
		onmarked={() => invalidate('app:artist')}
	/>
</div>

<style>
	.artist {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
		max-width: 56rem;
		margin: 0 auto;
		padding: 1rem;
	}

	h1 {
		overflow-wrap: anywhere;
	}

	p {
		margin: 0;
	}

	.kind {
		font-size: 0.85rem;
	}
</style>
