<script lang="ts">
	import { goto, invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import DifficultySelect from '#lib/components/DifficultySelect.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import MarkToggle from '#lib/components/MarkToggle.svelte';
	import PlaylistDialog from '#lib/components/PlaylistDialog.svelte';
	import ShareDialog from '#lib/components/ShareDialog.svelte';
	import TabPlayerView from '#lib/components/TabPlayerView.svelte';
	import type { EditorSession } from '#lib/editor/session.svelte.js';
	import { keepChanged } from '#lib/offline/connection.svelte.js';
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
	/** The share dialog is open, with the tab's editor (null until the player is made). */
	let sharing = $state.raw<{ editor: EditorSession | null } | null>(null);

	/** Another tab of the playlist this one was opened from. */
	const inPlaylist = (id: number, playlistId: number) =>
		resolve(`/tab/[id]?playlist=${playlistId}`, { id: String(id) });

	// A playlist plays through: when a song ends, the next one opens and starts.
	let continuing = false;
	function playNext() {
		const list = data.playlist;
		if (!list?.next) return;
		continuing = true;
		void goto(inPlaylist(list.next.id, list.playlist.id));
	}
	function takeContinuing() {
		const on = continuing;
		continuing = false;
		return on;
	}

	/** Around the player: over the whole screen, it stays there from one song of a playlist to the next. */
	let screen = $state.raw<HTMLDivElement>();

	/** A mark or the difficulty changed: the page's stored copy shows it offline too. */
	const marked = () => keepChanged(location.href);

	/** `?bar=12` opens the tab at bar 12. */
	function barParam(): number | undefined {
		const bar = Number(page.url.searchParams.get('bar'));
		return Number.isSafeInteger(bar) && bar >= 1 ? bar : undefined;
	}
</script>

<!-- One player per tab: a link from one tab to another mounts a new one. -->
<div class="screen" bind:this={screen}>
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
			owner={{ draft: data.draft }}
			startBar={barParam()}
			autoplay={takeContinuing}
			onended={playNext}
			{screen}
		>
			{#snippet star()}
				<MarkToggle
					tabId={data.tab.id}
					mark="favourite"
					on={data.tab.favourite}
					title={data.tab.title}
					onchange={marked}
				/>
			{/snippet}
			{#snippet extras(close: () => void, editor: EditorSession | null)}
				<ul class="menu">
					<li>
						<MarkToggle
							tabId={data.tab.id}
							mark="learned"
							on={data.tab.learned}
							title={data.tab.title}
							labelled
							onchange={marked}
						/>
					</li>
					<li>
						<button
							type="button"
							onclick={() => {
								close();
								collecting = true;
							}}
						>
							<Icon name="playlist" />
							Add to playlist…
						</button>
					</li>
					<li>
						<button
							type="button"
							title={data.share ? 'Shared: see or revoke the link' : 'Share a read-only link'}
							onclick={() => {
								close();
								sharing = { editor };
							}}
						>
							<Icon name="share" />
							{data.share ? 'Shared' : 'Share'}
						</button>
					</li>
				</ul>
				<label class="difficulty">
					<span><Icon name="gauge" /> Difficulty</span>
					<DifficultySelect tabId={data.tab.id} value={data.tab.difficulty} onchange={marked} />
				</label>
			{/snippet}
			{#snippet notice()}
				{#if data.playlist}
					{@const { playlist, position, count, previous, next } = data.playlist}
					<nav class="playlist" aria-label="Playlist">
						<Icon name="playlist" />
						<a class="name" href={resolve('/playlists/[id]', { id: String(playlist.id) })}>
							{playlist.name}
						</a>
						<span class="count" data-position="{position}/{count}">{position} of {count}</span>
						<span class="steps">
							{#if previous}
								<a
									class="button ghost"
									rel="prev"
									href={inPlaylist(previous.id, playlist.id)}
									aria-label="Previous: {previous.title}"
								>
									<Icon name="chevron-left" />
									<span>{previous.title}</span>
								</a>
							{/if}
							{#if next}
								<a
									class="button ghost"
									rel="next"
									href={inPlaylist(next.id, playlist.id)}
									aria-label="Next: {next.title}"
								>
									<span>{next.title}</span>
									<Icon name="chevron-right" />
								</a>
							{/if}
						</span>
					</nav>
				{/if}
			{/snippet}
		</TabPlayerView>
	{/key}
</div>

{#if sharing}
	<ShareDialog
		tabId={data.tab.id}
		share={data.share}
		editor={sharing.editor}
		onclose={() => (sharing = null)}
		onchange={() => invalidate('app:share')}
	/>
{/if}

{#if collecting}
	<PlaylistDialog tabId={data.tab.id} title={data.tab.title} onclose={() => (collecting = false)} />
{/if}

<style>
	.screen {
		height: 100%;
	}

	/* Over the whole screen there is no page behind it. */
	.screen:fullscreen {
		background: var(--bg);
	}

	.difficulty {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1.5rem;
		padding: 0.125rem 0 0 0.5rem;
	}

	.difficulty span {
		display: inline-flex;
		align-items: center;
		gap: 0.625rem;
		color: var(--text);
	}

	.difficulty span :global(.icon) {
		color: var(--text-2);
	}

	.playlist {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 2.25rem;
		padding: 0 0.5rem 0 1rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface-2);
		color: var(--text-2);
	}

	.name {
		min-width: 0;
		overflow: hidden;
		color: var(--text);
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.count {
		flex: none;
		color: var(--text-3);
		font-size: var(--size-s);
	}

	.steps {
		display: flex;
		min-width: 0;
		margin-left: auto;
	}

	.steps a {
		min-width: 0;
	}

	.steps a span {
		max-width: 16rem;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* On a phone the arrows alone: the links are named for a screen reader. */
	@media (max-width: 40em) {
		.steps {
			flex: none;
		}

		.steps a span {
			display: none;
		}
	}
</style>
