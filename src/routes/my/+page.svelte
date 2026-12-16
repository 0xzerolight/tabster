<script lang="ts">
	import { goto, invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import TabList from '#lib/components/TabList.svelte';
	import type { ApiError, HistoryItem, Playlist } from '#lib/types.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const refresh = () => invalidate('app:my');

	let clearing = $state(false);
	let problem = $state('');

	async function clearHistory() {
		clearing = true;
		problem = '';
		try {
			const response = await fetch(resolve('/api/history'), { method: 'DELETE' });
			if (!response.ok) throw new Error(String(response.status));
			await refresh();
		} catch {
			problem = 'The history could not be cleared; try again.';
		} finally {
			clearing = false;
		}
	}

	// Formatted in UTC so the server's and the browser's rendering agree.
	const dateFormat = new Intl.DateTimeFormat('en-GB', {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		timeZone: 'UTC'
	});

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
	<title>My tabs · tabster</title>
</svelte:head>

<div class="my">
	<h1>My tabs</h1>
	<nav aria-label="Sections">
		<a href="#favourites">Favourites</a>
		<a href="#playlists">Playlists</a>
		<a href="#history">History</a>
		<a href="#learned">Learned</a>
		<a href="#edited">Created or edited</a>
	</nav>

	<section id="favourites" aria-labelledby="favourites-heading">
		<header>
			<h2 id="favourites-heading">Favourites</h2>
			<span class="muted">{count(data.favourites.length)}</span>
		</header>
		{#if data.favourites.length}
			<TabList items={data.favourites} label="Favourites" onmarked={refresh} />
		{:else}
			<p class="muted empty">Star a tab in the library or the player to keep it here.</p>
		{/if}
	</section>

	<section id="playlists" aria-labelledby="playlists-heading">
		<header>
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
		<form class="new-playlist" onsubmit={createPlaylist}>
			<label class="visually-hidden" for="new-playlist">New playlist</label>
			<input
				id="new-playlist"
				type="text"
				placeholder="New playlist name"
				maxlength="200"
				required
				bind:value={playlistName}
			/>
			<button type="submit" disabled={creating || !playlistName.trim()}>New playlist</button>
		</form>
		{#if playlistProblem}<p class="problem" role="alert">{playlistProblem}</p>{/if}
	</section>

	<section id="history" aria-labelledby="history-heading">
		<header>
			<h2 id="history-heading">History</h2>
			<span class="muted">{count(data.history.length)}</span>
			{#if data.history.length}
				<button type="button" onclick={clearHistory} disabled={clearing}>Clear history</button>
			{/if}
		</header>
		{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
		{#if data.history.length}
			<TabList items={data.history} label="History" onmarked={refresh}>
				{#snippet actions(item: HistoryItem)}
					<time class="muted opened" datetime={item.openedAt}>
						{dateFormat.format(new Date(item.openedAt))}
					</time>
				{/snippet}
			</TabList>
		{:else}
			<p class="muted empty">Tabs you open appear here, the most recent first.</p>
		{/if}
	</section>

	<section id="learned" aria-labelledby="learned-heading">
		<header>
			<h2 id="learned-heading">Learned</h2>
			<span class="muted">{count(data.learned.length)}</span>
		</header>
		{#if data.learned.length}
			<TabList items={data.learned} label="Learned" onmarked={refresh} />
		{:else}
			<p class="muted empty">Mark a tab as learned with its ✓ button.</p>
		{/if}
	</section>

	<section id="edited" aria-labelledby="edited-heading">
		<header>
			<h2 id="edited-heading">Created or edited here</h2>
			<span class="muted">{count(data.edited.length)}</span>
		</header>
		{#if data.edited.length}
			<TabList items={data.edited} label="Created or edited here" onmarked={refresh} />
		{:else}
			<p class="muted empty">Tabs you make with New tab or change in the editor appear here.</p>
		{/if}
	</section>
</div>

<style>
	.my {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
		max-width: 56rem;
		margin: 0 auto;
		padding: 1rem;
	}

	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 0.4rem 1rem;
		margin-top: -0.75rem;
		font-size: 0.9rem;
	}

	section {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		scroll-margin-top: 1rem;
	}

	section > header {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0.4rem var(--gap);
	}

	section > header button {
		margin-left: auto;
		padding: 0.2rem 0.6rem;
		font-size: 0.85rem;
	}

	.empty,
	.problem {
		margin: 0;
	}

	.problem {
		color: var(--danger);
	}

	.playlists {
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.playlists li {
		display: flex;
		align-items: baseline;
		gap: var(--gap);
		padding: 0.4rem 0;
		border-bottom: 1px solid var(--border);
	}

	.playlists a {
		overflow-wrap: anywhere;
		font-weight: 600;
		color: var(--text);
	}

	.playlists a:hover {
		color: var(--accent);
	}

	.playlists span {
		font-size: 0.85rem;
		white-space: nowrap;
	}

	.new-playlist {
		display: flex;
		gap: 0.5rem;
		max-width: 28rem;
	}

	.new-playlist input {
		flex: 1;
		min-width: 0;
	}

	.opened {
		font-size: 0.85rem;
		white-space: nowrap;
	}
</style>
