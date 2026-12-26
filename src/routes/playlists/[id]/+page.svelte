<script lang="ts">
	import { tick } from 'svelte';
	import { goto, invalidate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import Dialog from '#lib/components/Dialog.svelte';
	import Icon from '#lib/components/Icon.svelte';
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

	/**
	 * Moves a tab to a 1-based position, unless a request is out or it is already
	 * at that end. Its row moves in the page, which drops the focus of the button
	 * pressed: that button gets it back, for the next step.
	 */
	async function move(button: HTMLButtonElement, item: LibraryItem, position: number) {
		if (busy || position < 1 || position > data.items.length) return;
		await send(entryUrl(item), json('PATCH', { position }));
		await tick();
		if (document.activeElement === document.body) button.focus();
	}

	/** Null once another page was opened. */
	let card: HTMLElement | null = null;
	let back: HTMLAnchorElement;

	/** Removes a tab. Its row goes, and the focus to the button of the next one, or the last, or the way back. */
	async function remove(item: LibraryItem, index: number) {
		if (busy) return;
		await send(entryUrl(item), { method: 'DELETE' });
		await tick();
		if (!card || document.activeElement !== document.body) return;
		const buttons = card.querySelectorAll<HTMLElement>('.remove');
		(buttons[Math.min(index, buttons.length - 1)] ?? back).focus({ preventScroll: true });
	}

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
	<title>{playlist.name} · Tabster</title>
</svelte:head>

<div class="page">
	<div class="narrow">
		<a class="button ghost back" href={resolve('/my')} bind:this={back}>
			<Icon name="arrow-left" />
			My tabs
		</a>
		<header class="page-head">
			<h1>{playlist.name}</h1>
			<span class="muted">Playlist · {count(data.items.length)}</span>
			<div class="tools">
				{#if data.items.length}
					<a class="button primary" href={inPlaylist(data.items[0])}>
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
		</header>

		{#if problem && !renaming && !deleting}<p class="problem" role="alert">{problem}</p>{/if}

		<section class="card" bind:this={card}>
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
							aria-disabled={busy || index === data.items.length - 1}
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
		</section>
	</div>
</div>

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
			<button type="button" class="danger" disabled={busy} onclick={destroy}>Delete</button>
		</div>
	</Dialog>
{/if}

<style>
	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
		margin-left: auto;
	}

	.problem {
		margin-bottom: 1rem;
	}

	/* The first row of the list needs no line over it. */
	.card :global(li:first-child) {
		border-top: 0;
	}

	.empty {
		padding: 1rem;
	}

	@media (max-width: 40em) {
		.tools {
			flex-basis: 100%;
			margin-left: 0;
		}
	}
</style>
