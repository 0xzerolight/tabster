<script lang="ts">
	import Popover from '#lib/components/Popover.svelte';
	import type { TabPlayer } from '#lib/player/player.svelte.js';

	// The Chords menu: chord names detected from the notes, shown above the tab
	// (remembered), and the chords view over the notation.

	interface Props {
		player: TabPlayer;
		/** Whether the chords view is open. */
		view: boolean;
		/** The chords view cannot open (the tab editor is open). */
		viewDisabled: boolean;
		onview: () => void;
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
	}

	let { player, view, viewDisabled, onview, open, ontoggle, onclose }: Props = $props();
</script>

<Popover
	title="Chords"
	{open}
	{ontoggle}
	{onclose}
	hint="Chord names above the tab, and the song's chords with a capo"
>
	{#snippet button()}Chords <span aria-hidden="true" class="caret">▾</span>{/snippet}
	<ul>
		<li>
			<button
				type="button"
				aria-pressed={player.preferences.detectChords}
				onclick={() => player.setDetectChords(!player.preferences.detectChords)}
			>
				Detect chords
			</button>
			<span class="muted detail">Names above the tab, from the notes every track plays</span>
		</li>
		<li>
			<button
				type="button"
				aria-pressed={view}
				disabled={viewDisabled}
				onclick={() => {
					onview();
					onclose();
				}}
			>
				Chords view
			</button>
			<span class="muted detail">The song's chords and lyrics, with a capo and print</span>
		</li>
	</ul>
</Popover>

<style>
	.caret {
		font-size: 0.75rem;
	}

	ul {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		width: 16rem;
		max-width: 100%;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}

	li button {
		justify-content: flex-start;
		width: 100%;
	}

	.detail {
		font-size: 0.8rem;
	}
</style>
