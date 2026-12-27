<script lang="ts">
	import { tick } from 'svelte';
	import { resolve } from '$app/paths';
	import type { ApiError, LibraryItem, PlaylistDetail } from '#lib/types.js';
	import Dialog from './Dialog.svelte';
	import Icon from './Icon.svelte';
	import TabList from './TabList.svelte';

	// A playlist in My tabs: its name, which opens and closes it, and when open
	// its tabs in order, with everything that changes the playlist.

	interface Props {
		playlist: PlaylistDetail;
		open: boolean;
		ontoggle: () => void;
		/** Loads the playlists again, after a change or a mark. */
		onchanged: () => Promise<unknown>;
		/** Loads them again without this one, once it is deleted. */
		ondeleted: () => Promise<unknown>;
	}

	let { playlist, open, ontoggle, onchanged, ondeleted }: Props = $props();

	const items = $derived(playlist.items);

	let busy = $state(false);
	let problem = $state('');
	let renaming = $state(false);
	let deleting = $state(false);

	/** A tab's player, opened as part of this playlist (previous and next links). */
	const inPlaylist = (item: LibraryItem) =>
		resolve(`/tab/[id]?playlist=${playlist.id}`, { id: String(item.id) });

	/** Runs a request, then `then`; when it fails, says why. */
	async function send(url: string, init: RequestInit, then = onchanged) {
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

	const playlistUrl = () => resolve('/api/playlists/[id]', { id: String(playlist.id) });

	const entryUrl = (item: LibraryItem) =>
		resolve('/api/playlists/[id]/tabs/[tabId]', {
			id: String(playlist.id),
			tabId: String(item.id)
		});

	/**
	 * Moves a tab to a 1-based position, unless a request is out or it is already
	 * at that end. Its row moves in the page, which drops the focus of the button
	 * pressed: that button gets it back, for the next step.
	 */
	async function move(button: HTMLButtonElement, item: LibraryItem, position: number) {
		if (busy || position < 1 || position > items.length) return;
		await send(entryUrl(item), json('PATCH', { position }));
		await tick();
		if (document.activeElement === document.body) button.focus();
	}

	/** Null once another page was opened. */
	let entry: HTMLElement | null = null;

	/** Removes a tab. Its row goes, and the focus to the button of the next one, or the last, or the playlist's name. */
	async function remove(item: LibraryItem, index: number) {
		if (busy) return;
		await send(entryUrl(item), { method: 'DELETE' });
		await tick();
		if (!entry || document.activeElement !== document.body) return;
		const buttons = entry.querySelectorAll<HTMLElement>('.remove');
		(
			buttons[Math.min(index, buttons.length - 1)] ?? entry.querySelector<HTMLElement>('.toggle')
		)?.focus({ preventScroll: true });
	}

	async function rename(event: SubmitEvent) {
		event.preventDefault();
		const name = new FormData(event.currentTarget as HTMLFormElement).get('name');
		if (await send(playlistUrl(), json('PATCH', { name }))) renaming = false;
	}
</script>

<li id="playlist-{playlist.id}" bind:this={entry}>
	<h3>
		<button
			type="button"
			class="toggle"
			aria-expanded={open}
			aria-controls="playlist-{playlist.id}-tabs"
			onclick={ontoggle}
		>
			<Icon name={open ? 'chevron-down' : 'chevron-right'} />
			<span class="name">{playlist.name}</span>
			<span class="muted count">{items.length === 1 ? '1 tab' : `${items.length} tabs`}</span>
		</button>
	</h3>
	<div class="opened" id="playlist-{playlist.id}-tabs" hidden={!open}>
		{#if open}
			<div class="tools">
				{#if items.length}
					<a class="button primary" href={inPlaylist(items[0])}>
						<Icon name="play" size={14} />
						Open the first tab
					</a>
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

			{#if problem && !renaming && !deleting}<p class="problem" role="alert">{problem}</p>{/if}

			{#if items.length}
				<TabList {items} label="Tabs in {playlist.name}" href={inPlaylist} onmarked={onchanged}>
					{#snippet actions(item: LibraryItem, index: number)}
						<button
							type="button"
							class="ghost icon"
							aria-label="Move {item.title} up"
							title="Move up"
							aria-disabled={busy || index === 0}
							onclick={(event) => move(event.currentTarget, item, index)}
						>
							<Icon name="arrow-up" />
						</button>
						<button
							type="button"
							class="ghost icon"
							aria-label="Move {item.title} down"
							title="Move down"
							aria-disabled={busy || index === items.length - 1}
							onclick={(event) => move(event.currentTarget, item, index + 2)}
						>
							<Icon name="arrow-down" />
						</button>
						<button
							type="button"
							class="ghost icon remove"
							aria-label="Remove {item.title} from the playlist"
							title="Remove from the playlist"
							aria-disabled={busy}
							onclick={() => remove(item, index)}
						>
							<Icon name="x" />
						</button>
					{/snippet}
				</TabList>
			{:else}
				<p class="empty muted">
					This playlist is empty. Add tabs with the playlist button of a row in the
					<a href={resolve('/')}>library</a>, or with More, Add to playlist on a tab’s page.
				</p>
			{/if}
		{/if}
	</div>
</li>

{#if renaming}
	<Dialog title="Rename playlist" onclose={() => (renaming = false)}>
		<form class="form" onsubmit={rename}>
			<label class="field">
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
			<button
				type="button"
				class="danger"
				disabled={busy}
				onclick={() => send(playlistUrl(), { method: 'DELETE' }, ondeleted)}
			>
				Delete
			</button>
		</div>
	</Dialog>
{/if}

<style>
	li {
		border-top: 1px solid var(--border);
		scroll-margin-top: 1rem;
	}

	h3 {
		margin: 0;
	}

	.toggle {
		justify-content: flex-start;
		width: 100%;
		min-height: 2.5rem;
		padding: 0.25rem 1rem;
		border: 0;
		border-radius: 0;
		background: none;
		text-align: start;
		white-space: normal;
	}

	.toggle:focus-visible {
		outline-offset: -2px;
	}

	.toggle > :global(.icon) {
		flex: none;
		color: var(--text-3);
	}

	.name {
		min-width: 0;
		overflow-wrap: anywhere;
		font-weight: 600;
	}

	.count {
		margin-left: auto;
		font-size: var(--size-s);
		font-weight: 400;
		white-space: nowrap;
	}

	/* Set in under the name, so an open playlist's end is seen. */
	.opened {
		padding: 0 0 0.5rem 1.75rem;
	}

	.tools {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		padding: 0.25rem 1rem 0.625rem 0.5rem;
	}

	.problem,
	.empty {
		padding: 0 1rem 0.5rem 0.5rem;
	}

	@media (max-width: 40em) {
		.toggle {
			padding-inline: 0.75rem;
		}

		.opened {
			padding-left: 0.25rem;
		}
	}
</style>
