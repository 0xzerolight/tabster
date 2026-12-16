<script lang="ts">
	import { resolve } from '$app/paths';
	import DifficultySelect from '#lib/components/DifficultySelect.svelte';
	import MarkToggle from '#lib/components/MarkToggle.svelte';
	import TabPlayerView from '#lib/components/TabPlayerView.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// Opening a tab puts it at the top of the history (here, not in `load`, which
	// also runs when a link is merely hovered).
	let tabId = $derived(data.tab.id);
	$effect(() => {
		void fetch(resolve('/api/history'), {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ tabId })
		}).catch(() => {});
	});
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
	>
		{#snippet extras()}
			<div class="marks">
				<MarkToggle
					tabId={data.tab.id}
					mark="favourite"
					on={data.tab.favourite}
					title={data.tab.title}
					labelled
				/>
				<MarkToggle
					tabId={data.tab.id}
					mark="learned"
					on={data.tab.learned}
					title={data.tab.title}
					labelled
				/>
				<DifficultySelect tabId={data.tab.id} value={data.tab.difficulty} />
			</div>
		{/snippet}
	</TabPlayerView>
{/key}

<style>
	.marks {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}
</style>
