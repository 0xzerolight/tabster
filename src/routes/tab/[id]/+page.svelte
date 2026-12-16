<script lang="ts">
	import { resolve } from '$app/paths';
	import TabPlayerView from '#lib/components/TabPlayerView.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<!-- One player per tab: a link from one tab to another mounts a new one. -->
{#key data.tab.id}
	<TabPlayerView
		tab={data.tab}
		fileHref={resolve('/api/tabs/[id]/file', { id: String(data.tab.id) })}
		extension={data.extension}
		state={data.state}
		preferences={data.preferences}
		owner={{ draft: data.draft, artistHref: null }}
	/>
{/key}
