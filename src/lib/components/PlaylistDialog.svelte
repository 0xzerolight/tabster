<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import type { ApiError, Playlist } from '#lib/types.js';
	import Dialog from './Dialog.svelte';

	// "Add to playlist" for one tab: every playlist with a checkbox (ticked when
	// the tab is in it; changes are saved at once), and a new playlist made
	// with the tab already in it.

	interface Props {
		tabId: number;
		/** The tab's title, shown in the dialog. */
		title: string;
		onclose: () => void;
		/** After the tab was added to or removed from a playlist. */
		onchange?: () => unknown;
	}

	let { tabId, title, onclose, onchange }: Props = $props();

	let playlists = $state<Playlist[] | null>(null);
	let busy = $state(false);
	let problem = $state('');
	let name = $state('');

	async function failure(response: Response): Promise<string> {
		const body = (await response.json().catch(() => null)) as ApiError | null;
		return body?.message ?? `The server answered ${response.status}.`;
	}

	async function load() {
		try {
			const response = await fetch(`${resolve('/api/playlists')}?tab=${tabId}`);
			if (!response.ok) throw new Error(await failure(response));
			playlists = (await response.json()) as Playlist[];
		} catch (error) {
			problem = `The playlists could not be loaded: ${(error as Error).message}`;
		}
	}

	onMount(() => void load());

	/** Adds the tab to the playlist or takes it out. */
	async function set(playlist: Playlist, on: boolean) {
		busy = true;
		problem = '';
		try {
			const id = String(playlist.id);
			const response = on
				? await fetch(resolve('/api/playlists/[id]/tabs', { id }), {
						method: 'POST',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify({ tabId })
					})
				: await fetch(resolve('/api/playlists/[id]/tabs/[tabId]', { id, tabId: String(tabId) }), {
						method: 'DELETE'
					});
			if (!response.ok) throw new Error(await failure(response));
			await onchange?.();
		} catch (error) {
			problem = (error as Error).message;
		} finally {
			busy = false;
			await load();
		}
	}

	async function create(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		problem = '';
		try {
			const response = await fetch(resolve('/api/playlists'), {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ name })
			});
			if (!response.ok) throw new Error(await failure(response));
			const playlist = (await response.json()) as Playlist;
			name = '';
			busy = false;
			await set(playlist, true);
		} catch (error) {
			problem = (error as Error).message;
		} finally {
			busy = false;
		}
	}
</script>

<Dialog title="Add to playlist" {onclose}>
	<p class="muted tab">{title}</p>
	{#if playlists === null}
		{#if !problem}<p class="muted" role="status">Loading the playlists…</p>{/if}
	{:else if playlists.length === 0}
		<p class="muted">No playlists yet: name one below.</p>
	{:else}
		<ul aria-label="Playlists">
			{#each playlists as playlist (playlist.id)}
				<li>
					<label>
						<input
							type="checkbox"
							checked={playlist.hasTab}
							disabled={busy}
							onchange={(event) => set(playlist, event.currentTarget.checked)}
						/>
						<span class="name">{playlist.name}</span>
						<span class="muted count">{playlist.tabCount}</span>
					</label>
				</li>
			{/each}
		</ul>
	{/if}
	<form onsubmit={create}>
		<label>
			New playlist
			<input type="text" bind:value={name} required maxlength="200" placeholder="Name" />
		</label>
		<button type="submit" disabled={busy || !name.trim()}>Create and add</button>
	</form>
	{#if problem}
		<p class="problem" role="alert">{problem}</p>
	{/if}
	<div class="buttons">
		<button type="button" class="primary" onclick={onclose}>Done</button>
	</div>
</Dialog>

<style>
	p {
		margin: 0 0 var(--gap);
	}

	.tab {
		margin-top: -0.4rem;
		overflow-wrap: anywhere;
	}

	ul {
		max-height: 16rem;
		margin: 0 0 var(--gap);
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}

	li label {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.3rem 0;
		border-bottom: 1px solid var(--border);
		cursor: pointer;
	}

	input[type='checkbox'] {
		accent-color: var(--accent);
	}

	.name {
		flex: 1;
		overflow-wrap: anywhere;
	}

	.count {
		font-size: 0.85rem;
	}

	form {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.5rem;
		margin-bottom: var(--gap);
	}

	form label {
		display: grid;
		flex: 1;
		gap: 0.25rem;
		min-width: 10rem;
		font-size: 0.9rem;
		color: var(--text-2);
	}

	form input {
		min-width: 0;
		color: var(--text);
	}

	.problem {
		color: var(--danger);
	}

	.buttons {
		display: flex;
		justify-content: flex-end;
	}
</style>
