<script lang="ts">
	import Popover from '#lib/components/Popover.svelte';
	import { keyLabel } from '#lib/player/keys.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';
	import type { Track } from '#lib/types.js';

	// The shown track and the list to switch it (one track at a time, as on Songsterr).

	interface Props {
		player: TabPlayer;
		/** The library's description of the tracks, for instrument and tuning. */
		details: Track[];
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
	}

	let { player, details, open, ontoggle, onclose }: Props = $props();

	let current = $derived(player.tracks[player.state.track]);

	function describe(index: number): string {
		const track = details[index];
		if (!track) return '';
		if (track.isPercussion) return 'Drums';
		const tuning = track.stringCount > 0 ? (track.tuningName ?? track.tuning.join(' ')) : '';
		const capo = track.capo > 0 ? `capo ${track.capo}` : '';
		return [tuning, capo].filter(Boolean).join(', ');
	}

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
						<span class="muted detail">{describe(track.index)}</span>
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
						<span class="muted detail">{describe(track.index)}</span>
					</button>
				{/if}
			</li>
		{/each}
	</ul>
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
		font-size: 0.8rem;
	}
</style>
