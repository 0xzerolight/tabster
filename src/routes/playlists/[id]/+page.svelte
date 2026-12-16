<script lang="ts">
	import { goto, invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Dialog from '#lib/components/Dialog.svelte';
	import TabList from '#lib/components/TabList.svelte';
	import type { ApiError, LibraryItem } from '#lib/types.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let playlist = $derived(data.playlist);

	const refresh = () => invalidate('app:playlist');

	let busy = $state(false);
	let problem = $state('');
	let renaming = $state(false);
	let deleting = $state(false);

	/** A tab's player, opened as part of this playlist (previous and next links). */
	const inPlaylist = (item: LibraryItem) =>
		resolve(`/tab/[id]?playlist=${playlist.id}`, { id: String(item.id) });

	/** Runs a request; on success refreshes the page (or runs `then`), otherwise says why. */
	async function send(url: string, init: RequestInit, then: () => unknown = refresh) {
		busy = true;
		problem = '';
		try {
			const response = await fetch(url, init);
			if (!response.ok) {
				const body = (await response.json().catch(() => null)) as ApiError | null;
				problem = body?.message ?? `The server answered ${response.status}.`;
				return false;
			}
			await then();
			return true;
		} catch {
			problem = 'The server could not be reached.';
			return false;
		} finally {
			busy = false;
		}
	}

	const json = (method: string, body: unknown): RequestInit => ({
		method,
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});

	const entryUrl = (item: LibraryItem) =>
		resolve('/api/playlists/[id]/tabs/[tabId]', {
			id: String(playlist.id),
			tabId: String(item.id)
		});

	/** Moves a tab to a 1-based position. */
	const move = (item: LibraryItem, position: number) =>
		send(entryUrl(item), json('PATCH', { position }));

	const remove = (item: LibraryItem) => send(entryUrl(item), { method: 'DELETE' });

	async function rename(event: SubmitEvent) {
		event.preventDefault();
		const name = new FormData(event.currentTarget as HTMLFormElement).get('name');
		const url = resolve('/api/playlists/[id]', { id: String(playlist.id) });
		if (await send(url, json('PATCH', { name }))) renaming = false;
	}

	async function destroy() {
		const url = resolve('/api/playlists/[id]', { id: String(playlist.id) });
		await send(url, { method: 'DELETE' }, () => goto(resolve('/my')));
	}

	const count = (n: number) => (n === 1 ? '1 tab' : `${n} tabs`);
</script>

<svelte:head>
	<title>{playlist.name} · tabster</title>
</svelte:head>

<div class="playlist">
	<header>
		<p class="muted kind">
			<a href={resolve('/my')}>My tabs</a> · Playlist
		</p>
		<h1>{playlist.name}</h1>
		<div class="tools">
			<span class="muted">{count(data.items.length)}</span>
			{#if data.items.length}
				<a class="button primary" href={inPlaylist(data.items[0])}>Open the first tab</a>
			{/if}
			<button
				type="button"
				onclick={() => {
					problem = '';
					renaming = true;
				}}
			>
				Rename
			</button>
			<button
				type="button"
				class="danger"
				onclick={() => {
					problem = '';
					deleting = true;
				}}
			>
				Delete
			</button>
		</div>
	</header>

	{#if problem && !renaming && !deleting}<p class="problem" role="alert">{problem}</p>{/if}

	{#if data.items.length}
		<TabList
			items={data.items}
			label="Tabs in {playlist.name}"
			href={inPlaylist}
			onmarked={refresh}
		>
			{#snippet actions(item: LibraryItem, index: number)}
				<button
					type="button"
					class="small"
					aria-label="Move {item.title} up"
					title="Move up"
					disabled={busy || index === 0}
					onclick={() => move(item, index)}
				>
					↑
				</button>
				<button
					type="button"
					class="small"
					aria-label="Move {item.title} down"
					title="Move down"
					disabled={busy || index === data.items.length - 1}
					onclick={() => move(item, index + 2)}
				>
					↓
				</button>
				<button
					type="button"
					class="small"
					aria-label="Remove {item.title} from the playlist"
					title="Remove from the playlist"
					disabled={busy}
					onclick={() => remove(item)}
				>
					Remove
				</button>
			{/snippet}
		</TabList>
	{:else}
		<p class="muted empty">
			This playlist is empty. Add tabs with the + button in the <a href={resolve('/')}>library</a>
			or with Playlists on a tab’s page.
		</p>
	{/if}
</div>

{#if renaming}
	<Dialog title="Rename playlist" onclose={() => (renaming = false)}>
		<form class="dialog-form" onsubmit={rename}>
			<label>
				Name
				<input type="text" name="name" value={playlist.name} required maxlength="200" />
			</label>
			{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
			<div class="buttons">
				<button type="button" onclick={() => (renaming = false)}>Cancel</button>
				<button type="submit" class="primary" disabled={busy}>Save</button>
			</div>
		</form>
	</Dialog>
{/if}

{#if deleting}
	<Dialog title="Delete playlist?" onclose={() => (deleting = false)}>
		<p>“{playlist.name}” will be deleted. Its tabs stay in the library.</p>
		{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
		<div class="buttons">
			<button type="button" onclick={() => (deleting = false)}>Cancel</button>
			<button type="button" class="danger" disabled={busy} onclick={destroy}>Delete</button>
		</div>
	</Dialog>
{/if}

<style>
	.playlist {
		display: flex;
		flex-direction: column;
		gap: var(--gap);
		max-width: 56rem;
		margin: 0 auto;
		padding: 1rem;
	}

	header {
		display: flex;
		flex-direction: column;
		gap: 0.4rem;
	}

	.kind {
		margin: 0;
		font-size: 0.85rem;
	}

	h1 {
		overflow-wrap: anywhere;
	}

	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	.tools .button.primary:hover {
		filter: brightness(1.08);
		background: var(--accent);
	}

	.small {
		padding: 0.2rem 0.55rem;
		font-size: 0.85rem;
	}

	p {
		margin: 0;
	}

	.problem {
		color: var(--danger);
	}

	.dialog-form {
		display: grid;
		gap: var(--gap);
	}

	.dialog-form label {
		display: grid;
		gap: 0.25rem;
		font-size: 0.9rem;
		color: var(--text-2);
	}

	.dialog-form input {
		color: var(--text);
	}

	.buttons {
		display: flex;
		justify-content: flex-end;
		gap: 0.5rem;
		margin-top: var(--gap);
	}

	.dialog-form .buttons {
		margin-top: 0;
	}
</style>
