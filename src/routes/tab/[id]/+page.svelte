<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import DifficultySelect from '#lib/components/DifficultySelect.svelte';
	import MarkToggle from '#lib/components/MarkToggle.svelte';
	import PlaylistDialog from '#lib/components/PlaylistDialog.svelte';
	import ShareDialog from '#lib/components/ShareDialog.svelte';
	import TabPlayerView from '#lib/components/TabPlayerView.svelte';
	import { artistHref } from '#lib/links.js';
	import type { AudioSource } from '#lib/types.js';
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

	let collecting = $state(false);
	let sharing = $state(false);

	/** Another tab of the playlist this one was opened from. */
	const inPlaylist = (id: number, playlistId: number) =>
		resolve(`/tab/[id]?playlist=${playlistId}`, { id: String(id) });
</script>

<!-- One player per tab: a link from one tab to another mounts a new one. -->
{#key data.tab.id}
	<TabPlayerView
		tab={data.tab}
		fileHref={resolve('/api/tabs/[id]/file', { id: String(data.tab.id) })}
		extension={data.extension}
		state={data.state}
		preferences={data.preferences}
		audio={data.audio}
		audioHref={(audio: AudioSource) =>
			resolve('/api/tabs/[id]/audio/[audioId]/file', {
				id: String(audio.tabId),
				audioId: String(audio.id)
			})}
		owner={{
			draft: data.draft,
			artistHref: data.tab.artist ? artistHref(data.tab.artist) : null
		}}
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
				<button type="button" title="Add to playlist" onclick={() => (collecting = true)}>
					Playlists
				</button>
				<button
					type="button"
					title={data.share ? 'Shared: see or revoke the link' : 'Share a read-only link'}
					onclick={() => (sharing = true)}
				>
					{data.share ? 'Shared' : 'Share'}
				</button>
			</div>
		{/snippet}
		{#snippet notice()}
			{#if data.playlist}
				{@const { playlist, position, count, previous, next } = data.playlist}
				<nav class="playlist" aria-label="Playlist">
					<a class="name" href={resolve('/playlists/[id]', { id: String(playlist.id) })}>
						{playlist.name}
					</a>
					<span class="muted" data-position="{position}/{count}">{position} of {count}</span>
					<span class="steps">
						{#if previous}
							<a
								rel="prev"
								href={inPlaylist(previous.id, playlist.id)}
								aria-label="Previous: {previous.title}"
							>
								← {previous.title}
							</a>
						{/if}
						{#if next}
							<a rel="next" href={inPlaylist(next.id, playlist.id)} aria-label="Next: {next.title}">
								{next.title} →
							</a>
						{/if}
					</span>
				</nav>
			{/if}
		{/snippet}
	</TabPlayerView>
{/key}

{#if sharing}
	<ShareDialog
		tabId={data.tab.id}
		share={data.share}
		onclose={() => (sharing = false)}
		onchange={() => invalidate('app:share')}
	/>
{/if}

{#if collecting}
	<PlaylistDialog tabId={data.tab.id} title={data.tab.title} onclose={() => (collecting = false)} />
{/if}

<style>
	.marks {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}

	.playlist {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.3rem var(--gap);
		padding: 0.35rem 1rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface-2);
		font-size: 0.9rem;
	}

	.name {
		font-weight: 600;
	}

	.steps {
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem var(--gap);
		margin-left: auto;
	}

	.steps a {
		max-width: 20rem;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
