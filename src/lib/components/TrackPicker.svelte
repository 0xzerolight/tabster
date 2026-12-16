<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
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
		<Icon name={current?.isPercussion ? 'drum' : 'tracks'} />
		<span class="visually-hidden">Track:</span>
		<span class="name">{current?.name ?? 'Tracks'}</span>
		{#if current?.detail}
			<span class="tuning" aria-hidden="true">{current.detail}</span>
		{/if}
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
		<span>
			Switch tracks automatically
			<span class="detail">
				While this track rests during playback, show another of its kind that plays
			</span>
		</span>
	</label>
</Popover>

<style>
	.name {
		max-width: 12rem;
		overflow: hidden;
		font-weight: 600;
		text-overflow: ellipsis;
	}

	.tuning {
		max-width: 9rem;
		overflow: hidden;
		color: var(--text-3);
		font-weight: 400;
		text-overflow: ellipsis;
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
		align-items: flex-start;
		gap: 0.5rem;
		max-width: 19rem;
		padding: 0.25rem 0.5rem;
	}

	.auto input {
		margin-top: 0.2rem;
	}

	.auto .detail {
		display: block;
	}

	/* A narrow screen: the name alone. */
	@media (max-width: 900px) {
		.tuning {
			display: none;
		}
	}
</style>
