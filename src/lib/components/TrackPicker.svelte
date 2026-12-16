<script lang="ts">
	import Popover from '#lib/components/Popover.svelte';
	import { keyLabel } from '#lib/player/keys.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';

	// The shown track and the list to switch it (one track at a time, as on
	// Songsterr), with auto-switch: the button names the track drawn, which
	// during playback may stand in for the chosen one.

	interface Props {
		player: TabPlayer;
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
	}

	let { player, open, ontoggle, onclose }: Props = $props();

	let current = $derived(player.tracks[player.shown] ?? player.tracks[player.state.track]);

	function focus(node: HTMLElement) {
		node.focus();
	}
</script>

<Popover
	title="Tracks"
	{open}
	{ontoggle}
	{onclose}
	hint={`Tracks (${keyLabel('tracks')})`}
	disabled={player.tracks.length === 0}
>
	{#snippet button()}
		<span class="visually-hidden">Track:</span>
		<span class="name">{current?.name ?? 'Tracks'}</span>
		<span aria-hidden="true" class="caret">▾</span>
	{/snippet}
	<ul>
		{#each player.tracks as track (track.index)}
			{@const selected = track.index === player.state.track}
			<li>
				{#if selected}
					<button type="button" aria-current="true" use:focus onclick={onclose}>
						<span class="name">{track.name}</span>
						<span class="muted detail">{track.detail}</span>
					</button>
				{:else}
					<button
						type="button"
						onclick={() => {
							player.showTrack(track.index);
							onclose();
						}}
					>
						<span class="name">{track.name}</span>
						<span class="muted detail">{track.detail}</span>
					</button>
				{/if}
			</li>
		{/each}
	</ul>
	<label class="auto">
		<input
			type="checkbox"
			checked={player.preferences.autoSwitch}
			onchange={(event) => player.setAutoSwitch(event.currentTarget.checked)}
		/>
		<span>
			Switch tracks automatically
			<span class="muted detail">
				While this track rests during playback, show another of its kind that plays
			</span>
		</span>
	</label>
</Popover>

<style>
	.name {
		max-width: 12rem;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.caret {
		font-size: 0.75rem;
	}

	ul {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li button {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		width: 100%;
		border-color: transparent;
		text-align: left;
	}

	li button[aria-current='true'] {
		border-color: var(--accent);
	}

	.detail {
		display: block;
		font-size: 0.8rem;
	}

	.auto {
		display: flex;
		align-items: flex-start;
		gap: 0.5rem;
		max-width: 18rem;
		margin-top: 0.5rem;
		padding-top: 0.5rem;
		border-top: 1px solid var(--border);
	}

	.auto input {
		margin-top: 0.2rem;
	}
</style>
