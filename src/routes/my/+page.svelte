<script lang="ts">
	import { goto, invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Dialog from '#lib/components/Dialog.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import LocalTime from '#lib/components/LocalTime.svelte';
	import TabList from '#lib/components/TabList.svelte';
	import type { ApiError, HistoryItem, Playlist } from '#lib/types.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const refresh = () => invalidate('app:my');

	/** The question before the history is cleared. */
	let asking = $state(false);
	let clearing = $state(false);
	let problem = $state('');

	async function clearHistory() {
		clearing = true;
		problem = '';
		try {
			const response = await fetch(resolve('/api/history'), { method: 'DELETE' });
			if (!response.ok) throw new Error(String(response.status));
			await refresh();
			asking = false;
		} catch {
			problem = 'The history could not be cleared; try again.';
		} finally {
			clearing = false;
		}
	}

	const count = (n: number) => (n === 1 ? '1 tab' : `${n} tabs`);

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
			const playlist = (await response.json()) as Playlist;
			playlistName = '';
			await goto(resolve('/playlists/[id]', { id: String(playlist.id) }));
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

<div class="page">
	<div class="narrow">
		<header class="page-head">
			<h1>My tabs</h1>
			<nav aria-label="Sections">
				<a class="button ghost" href="#favourites">Favourites</a>
				<a class="button ghost" href="#playlists">Playlists</a>
				<a class="button ghost" href="#history">History</a>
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
					{#each data.playlists as playlist (playlist.id)}
						<li>
							<a href={resolve('/playlists/[id]', { id: String(playlist.id) })}>{playlist.name}</a>
							<span class="muted">{count(playlist.tabCount)}</span>
						</li>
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

		<section class="card" id="history" aria-labelledby="history-heading">
			<header class="card-head">
				<Icon name="history" />
				<h2 id="history-heading">History</h2>
				<span class="muted">{count(data.history.length)}</span>
				{#if data.history.length}
					<button
						type="button"
						class="ghost end"
						onclick={() => {
							problem = '';
							asking = true;
						}}
					>
						Clear history
					</button>
				{/if}
			</header>
			{#if data.history.length}
				<TabList items={data.history} label="History" onmarked={refresh}>
					{#snippet actions(item: HistoryItem)}
						<span class="muted opened"><LocalTime value={item.openedAt} /></span>
					{/snippet}
				</TabList>
			{:else}
				<p class="card-row muted">Tabs you open appear here, the most recent first.</p>
			{/if}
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

{#if asking}
	<Dialog title="Clear history?" onclose={() => (asking = false)}>
		<p>The list of tabs you opened will be emptied. The tabs stay in the library.</p>
		{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
		<div class="buttons">
			<button type="button" onclick={() => (asking = false)}>Cancel</button>
			<button type="button" class="danger" disabled={clearing} onclick={clearHistory}>Clear</button>
		</div>
	</Dialog>
{/if}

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

	.card-head .end {
		margin-left: auto;
	}

	.playlists {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.playlists li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--gap);
		min-height: 2.5rem;
		padding: 0.25rem 1rem;
		border-top: 1px solid var(--border);
	}

	.playlists a {
		overflow-wrap: anywhere;
		color: var(--text);
		font-weight: 600;
	}

	.playlists a:hover {
		color: var(--accent);
		text-decoration: none;
	}

	.playlists span,
	.opened {
		font-size: var(--size-s);
		white-space: nowrap;
	}

	.opened {
		padding-right: 0.5rem;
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

	@media (max-width: 640px) {
		nav {
			margin-left: -0.625rem;
		}

		.playlists li {
			padding-inline: 0.75rem;
		}
	}
</style>
