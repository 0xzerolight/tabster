<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import { keyLabel } from '#lib/player/keys.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';

	// The shown track and the list to switch it (one track at a time, as on
	// Songsterr), with auto-switch: the button names the track drawn, which
	// during playback may stand in for the chosen one, and its instrument.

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
		<Icon name={current?.isPercussion ? 'drum' : 'tracks'} />
		<span class="visually-hidden">Track:</span>
		<span class="shown">
			<span class="name">{current?.name ?? 'Tracks'}</span>
			{#if current}
				<span class="instrument" aria-hidden="true">{current.detail}</span>
			{/if}
		</span>
		<Icon name="chevron-down" size={14} />
	{/snippet}
	<ul class="menu">
		{#each player.tracks as track (track.index)}
			{@const selected = track.index === player.state.track}
			<li>
				{#if selected}
					<button type="button" aria-current="true" use:focus onclick={onclose}>
						<span class="name">{track.name}</span>
						<span class="detail">{track.detail}</span>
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
						<span class="detail">{track.detail}</span>
					</button>
				{/if}
			</li>
		{/each}
	</ul>
	<hr class="menu-rule" />
	<label class="auto">
		<input
			type="checkbox"
			checked={player.preferences.autoSwitch}
			onchange={(event) => player.setAutoSwitch(event.currentTarget.checked)}
		/>
		Switch tracks automatically
	</label>
</Popover>

<style>
	/* One line high: the instrument is cut short, and with next to no room beside the name wraps out of sight. */
	.shown {
		display: flex;
		flex-wrap: wrap;
		column-gap: 0.375rem;
		min-width: 0;
		height: 1.2em;
		overflow: hidden;
	}

	.name {
		max-width: 12rem;
		overflow: hidden;
		font-weight: 600;
		text-overflow: ellipsis;
	}

	.instrument {
		flex: 1 1 4rem;
		max-width: max-content;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--text-3);
		font-weight: 400;
	}

	.menu {
		min-width: 15rem;
	}

	.menu button {
		justify-content: space-between;
		gap: 1.5rem;
	}

	.menu .name {
		font-weight: 500;
	}

	.detail {
		color: var(--text-3);
		font-size: var(--size-s);
		font-weight: 400;
	}

	.auto {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0.25rem 0.5rem;
	}
</style>
