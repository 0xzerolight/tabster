<script lang="ts">
	import { tick } from 'svelte';
	import { afterNavigate, invalidate, snapshot } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import Icon from '#lib/components/Icon.svelte';
	import PlaylistEntry from '#lib/components/PlaylistEntry.svelte';
	import TabList from '#lib/components/TabList.svelte';
	import type { ApiError, Playlist } from '#lib/types.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const refresh = () => invalidate('app:my');

	const count = (n: number) => (n === 1 ? '1 tab' : `${n} tabs`);

	/** The ids of the playlists that are open. */
	let open = $state.raw<number[]>([]);
	/** Null once another page was opened. */
	let view: HTMLElement | null = null;

	const show = (id: number) => (open = [...open.filter((other) => other !== id), id]);

	// The way back from a tab leads to the page as it was left: `.page` scrolls,
	// not the window, and is only as long as before once its playlists are open.
	snapshot({
		id: 'my-tabs',
		capture: () => ({ open, top: view?.scrollTop ?? 0 }),
		restore: (left) => {
			open = left.open;
			void tick().then(() => view?.scrollTo({ top: left.top, behavior: 'instant' }));
		}
	});

	// The player's link to its playlist: /my#playlist-<id>.
	afterNavigate(({ type }) => {
		const id = /^#playlist-(\d+)$/.exec(page.url.hash)?.[1];
		if (id && type !== 'popstate') show(Number(id));
	});

	/** Gives the focus to a playlist's name, or to the new playlist's when there is none. */
	async function focusPlaylist(id: number | undefined) {
		await tick();
		view
			?.querySelector<HTMLElement>(id === undefined ? '#new-playlist' : `#playlist-${id} .toggle`)
			?.focus();
	}

	/** After a playlist was deleted: the focus goes to the one now in its place, or the last. */
	async function deleted(index: number) {
		await refresh();
		await focusPlaylist(data.playlists[Math.min(index, data.playlists.length - 1)]?.id);
	}

	let playlistName = $state('');
	let creating = $state(false);
	let playlistProblem = $state('');

	async function createPlaylist(event: SubmitEvent) {
		event.preventDefault();
		creating = true;
		playlistProblem = '';
		try {
			const response = await fetch(resolve('/api/playlists'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ name: playlistName })
			});
			if (!response.ok) {
				const body = (await response.json().catch(() => null)) as ApiError | null;
				playlistProblem = body?.message ?? `The server answered ${response.status}.`;
				return;
			}
			const { id } = (await response.json()) as Playlist;
			playlistName = '';
			await refresh();
			show(id);
			await focusPlaylist(id);
		} catch {
			playlistProblem = 'The server could not be reached.';
		} finally {
			creating = false;
		}
	}
</script>

<svelte:head>
	<title>My tabs · Tabster</title>
</svelte:head>

<div class="page" bind:this={view}>
	<div class="narrow">
		<header class="page-head">
			<h1>My tabs</h1>
			<nav aria-label="Sections">
				<a class="button ghost" href="#favourites">Favourites</a>
				<a class="button ghost" href="#playlists">Playlists</a>
				<a class="button ghost" href="#learned">Learned</a>
				<a class="button ghost" href="#edited">Created or edited</a>
			</nav>
		</header>

		<section class="card" id="favourites" aria-labelledby="favourites-heading">
			<header class="card-head">
				<Icon name="star" />
				<h2 id="favourites-heading">Favourites</h2>
				<span class="muted">{count(data.favourites.length)}</span>
			</header>
			{#if data.favourites.length}
				<TabList items={data.favourites} label="Favourites" onmarked={refresh} />
			{:else}
				<p class="card-row muted">Star a tab in the library or the player to keep it here.</p>
			{/if}
		</section>

		<section class="card" id="playlists" aria-labelledby="playlists-heading">
			<header class="card-head">
				<Icon name="playlist" />
				<h2 id="playlists-heading">Playlists</h2>
				<span class="muted">
					{data.playlists.length === 1 ? '1 playlist' : `${data.playlists.length} playlists`}
				</span>
			</header>
			{#if data.playlists.length}
				<ul class="playlists" aria-label="Playlists">
					{#each data.playlists as playlist, index (playlist.id)}
						<PlaylistEntry
							{playlist}
							open={open.includes(playlist.id)}
							ontoggle={() =>
								open.includes(playlist.id)
									? (open = open.filter((id) => id !== playlist.id))
									: show(playlist.id)}
							onchanged={refresh}
							ondeleted={() => deleted(index)}
						/>
					{/each}
				</ul>
			{/if}
			<form class="card-row new-playlist" onsubmit={createPlaylist}>
				<label class="visually-hidden" for="new-playlist">New playlist</label>
				<input
					id="new-playlist"
					type="text"
					placeholder="New playlist name"
					maxlength="200"
					required
					bind:value={playlistName}
				/>
				<button type="submit" disabled={creating || !playlistName.trim()}>
					<Icon name="plus" />
					New playlist
				</button>
			</form>
			{#if playlistProblem}<p class="card-row problem" role="alert">{playlistProblem}</p>{/if}
		</section>

		<section class="card" id="learned" aria-labelledby="learned-heading">
			<header class="card-head">
				<Icon name="learned" />
				<h2 id="learned-heading">Learned</h2>
				<span class="muted">{count(data.learned.length)}</span>
			</header>
			{#if data.learned.length}
				<TabList items={data.learned} label="Learned" onmarked={refresh} />
			{:else}
				<p class="card-row muted">Mark a tab as learned with its tick button.</p>
			{/if}
		</section>

		<section class="card" id="edited" aria-labelledby="edited-heading">
			<header class="card-head">
				<Icon name="edit" />
				<h2 id="edited-heading">Created or edited here</h2>
				<span class="muted">{count(data.edited.length)}</span>
			</header>
			{#if data.edited.length}
				<TabList items={data.edited} label="Created or edited here" onmarked={refresh} />
			{:else}
				<p class="card-row muted">
					Tabs you start with New blank tab or change in the editor appear here.
				</p>
			{/if}
		</section>
	</div>
</div>

<style>
	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 0.125rem;
		margin-left: auto;
	}

	section {
		scroll-margin-top: 1rem;
	}

	.card-head > :global(.icon) {
		color: var(--text-3);
	}

	.playlists {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.new-playlist {
		display: flex;
		gap: 0.5rem;
	}

	.new-playlist input {
		flex: 1;
		min-width: 0;
		max-width: 22rem;
	}

	@media (max-width: 40em) {
		nav {
			margin-left: -0.625rem;
		}
	}
</style>
