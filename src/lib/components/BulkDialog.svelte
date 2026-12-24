<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { failureReason, sharedValue, type BulkAction, type BulkTask } from '#lib/bulk.js';
	import { DIFFICULTIES, DIFFICULTY_LABELS, isDifficulty } from '#lib/marks.js';
	import type { LibraryItem, Playlist, TabPatch } from '#lib/types.js';
	import Dialog from './Dialog.svelte';

	// Asks what to do with the library's selected tabs: the artist and album, the
	// difficulty or the playlist to give them, or whether to delete them.

	interface Props {
		action: BulkAction;
		items: LibraryItem[];
		onclose: () => void;
		/** The question is answered: what to do to each tab. */
		onrun: (task: BulkTask) => void;
	}

	let { action, items, onclose, onrun }: Props = $props();

	let tabs = $derived(items.length === 1 ? '1 tab' : `${items.length} tabs`);
	const TITLES: Record<BulkAction, string> = {
		details: 'Set artist and album',
		difficulty: 'Set difficulty',
		playlist: 'Add to playlist',
		delete: 'Delete tabs?'
	};

	const tabUrl = (tab: LibraryItem) => resolve('/api/tabs/[id]', { id: String(tab.id) });

	const sendJson = (url: string, method: 'PATCH' | 'POST', body: unknown) =>
		fetch(url, {
			method,
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});

	const patchTask = (patch: TabPatch): BulkTask => ({
		doing: 'Saving',
		did: 'changed',
		change: (tab) => sendJson(tabUrl(tab), 'PATCH', patch)
	});

	// Artist and album: the value the tabs share, or none when they differ. Only
	// a field that was changed is sent, so the other keeps each tab's own value.
	// svelte-ignore state_referenced_locally
	const shared = {
		artist: sharedValue(items.map((item) => item.artist)),
		album: sharedValue(items.map((item) => item.album))
	};
	let artist = $state(shared.artist ?? '');
	let album = $state(shared.album ?? '');
	let details = $derived<TabPatch>({
		...(artist !== (shared.artist ?? '') && { artist }),
		...(album !== (shared.album ?? '') && { album })
	});

	/** The difficulty to set; "none" clears it, "" is no choice yet. */
	let difficulty = $state('');

	/** The playlist to add to: its id, or "new" for the one named in `name`. */
	let playlists = $state.raw<Playlist[] | null>(null);
	let playlist = $state('');
	let name = $state('');
	let busy = $state(false);
	let problem = $state('');

	async function loadPlaylists() {
		try {
			const response = await fetch(resolve('/api/playlists'));
			if (!response.ok) throw new Error(await failureReason(response));
			playlists = (await response.json()) as Playlist[];
			if (!playlists.length) playlist = 'new';
		} catch (error) {
			problem = `The playlists could not be loaded: ${(error as Error).message}`;
		}
	}

	onMount(() => {
		if (action === 'playlist') void loadPlaylists();
	});

	async function addToPlaylist() {
		busy = true;
		problem = '';
		try {
			let target = playlists?.find(({ id }) => String(id) === playlist);
			if (!target) {
				const response = await sendJson(resolve('/api/playlists'), 'POST', { name });
				if (!response.ok) throw new Error(await failureReason(response));
				target = (await response.json()) as Playlist;
			}
			const url = resolve('/api/playlists/[id]/tabs', { id: String(target.id) });
			onrun({
				doing: `Adding to “${target.name}”`,
				did: `added to “${target.name}”`,
				change: (tab) => sendJson(url, 'POST', { tabId: tab.id })
			});
		} catch (error) {
			problem = (error as Error).message;
		} finally {
			busy = false;
		}
	}

	function onsubmit(event: SubmitEvent) {
		event.preventDefault();
		if (action === 'details') onrun(patchTask(details));
		else if (action === 'playlist') void addToPlaylist();
		else if (action === 'difficulty') {
			onrun(patchTask({ difficulty: isDifficulty(difficulty) ? difficulty : null }));
		} else {
			onrun({
				doing: 'Deleting',
				did: 'deleted',
				change: async (tab) => {
					const response = await fetch(tabUrl(tab), { method: 'DELETE' });
					// Already gone counts as done.
					return response.status === 404 ? new Response(null, { status: 204 }) : response;
				}
			});
		}
	}
</script>

<Dialog title={TITLES[action]} {onclose}>
	<form class="form" {onsubmit}>
		{#if action === 'details'}
			<label class="field">
				Artist
				<input
					type="text"
					bind:value={artist}
					maxlength="500"
					placeholder={shared.artist === null ? 'Several artists' : ''}
				/>
			</label>
			<label class="field">
				Album
				<input
					type="text"
					bind:value={album}
					maxlength="500"
					placeholder={shared.album === null ? 'Several albums' : ''}
				/>
			</label>
			<p class="hint">
				For {tabs}. A field you do not change keeps each tab’s own value.
			</p>
		{:else if action === 'difficulty'}
			<label class="field">
				Difficulty for {tabs}
				<select bind:value={difficulty} required>
					<option value="" disabled>Choose…</option>
					<option value="none">Not set</option>
					{#each DIFFICULTIES as level (level)}
						<option value={level}>{DIFFICULTY_LABELS[level]}</option>
					{/each}
				</select>
			</label>
		{:else if action === 'playlist'}
			{#if playlists}
				{#if playlists.length}
					<label class="field">
						Playlist for {tabs}
						<select bind:value={playlist} required>
							<option value="" disabled>Choose…</option>
							{#each playlists as { id, name: called } (id)}
								<option value={String(id)}>{called}</option>
							{/each}
							<option value="new">New playlist…</option>
						</select>
					</label>
				{/if}
				{#if playlist === 'new'}
					<label class="field">
						{playlists.length ? 'Name of the new playlist' : `New playlist for ${tabs}`}
						<input type="text" bind:value={name} required maxlength="200" placeholder="Name" />
					</label>
				{/if}
			{:else if !problem}
				<p class="muted" role="status">Loading the playlists…</p>
			{/if}
		{:else}
			<p>
				{items.length === 1 ? '1 tab and all its' : `${items.length} tabs and all their`} revisions will
				be deleted from the library. The files and audio move to the archive folder on the server.
			</p>
		{/if}
		{#if problem}
			<p class="problem" role="alert">{problem}</p>
		{/if}
		<div class="buttons">
			<button type="button" onclick={onclose}>Cancel</button>
			{#if action === 'delete'}
				<button type="submit" class="danger">Delete {tabs}</button>
			{:else if action === 'playlist'}
				<button
					type="submit"
					class="primary"
					disabled={busy || !playlist || (playlist === 'new' && !name.trim())}
				>
					Add
				</button>
			{:else}
				<button
					type="submit"
					class="primary"
					disabled={action === 'details' ? !Object.keys(details).length : !difficulty}
				>
					Save
				</button>
			{/if}
		</div>
	</form>
</Dialog>
