<script lang="ts">
	import { onMount } from 'svelte';
	import { megabytes } from '#lib/limits.js';
	import { connection } from '#lib/offline/connection.svelte.js';
	import { clearCopies, spaceUsed } from '#lib/offline/copies.js';

	// What this browser keeps for offline use, shown in the header's Appearance
	// panel where a service worker keeps it: the space it takes, and a button
	// that empties it, while Tabster can be reached to fetch them again.

	const id = $props.id();
	let used = $state<number | null>(null);
	let cleared = $state(false);

	onMount(async () => {
		used = await spaceUsed();
	});

	async function clear() {
		await clearCopies();
		used = await spaceUsed();
		cleared = true;
	}
</script>

<div class="copies" role="group" aria-labelledby={`${id}-title`}>
	<div>
		<span id={`${id}-title`}>Offline copies</span>
		<p role="status">
			{#if used !== null}
				{cleared ? `Cleared. The app takes ${megabytes(used)}` : `${megabytes(used)} with the app`}
			{/if}
		</p>
		{#if !connection.online}
			<p id={`${id}-offline`}>Can be cleared once Tabster can be reached again</p>
		{/if}
	</div>
	<button
		type="button"
		disabled={!connection.online}
		aria-describedby={connection.online ? undefined : `${id}-offline`}
		title="Remove the pages, tabs and audio kept on this device; the app and its sounds stay"
		onclick={clear}
	>
		Clear
	</button>
</div>

<style>
	.copies {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1.5rem;
		padding: 0.5rem 0 0 0.5rem;
		border-top: 1px solid var(--border);
	}

	p {
		min-height: 1lh;
		color: var(--text-2);
		font-size: var(--size-s);
	}
</style>
