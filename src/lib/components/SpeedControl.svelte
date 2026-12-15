<script lang="ts">
	import Popover from '#lib/components/Popover.svelte';
	import { keyLabel } from '#lib/player/keys.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';
	import { SPEED_LIMITS } from '#lib/player/state.js';

	// Playback speed, 25% to 200%; the synthesizer keeps the pitch.

	interface Props {
		player: TabPlayer;
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
	}

	let { player, open, ontoggle, onclose }: Props = $props();

	const PRESETS = [25, 50, 75, 100, 125, 150, 200];

	function focus(node: HTMLElement) {
		node.focus();
	}
</script>

<Popover
	title="Playback speed"
	{open}
	{ontoggle}
	{onclose}
	label={`Speed ${player.state.speed}%`}
	hint={`Playback speed (${keyLabel('speed')})`}
>
	{#snippet button()}
		<span aria-hidden="true">{player.state.speed}%</span>
	{/snippet}
	<div class="slider">
		<span>Speed <output>{player.state.speed}%</output></span>
		<input
			type="range"
			aria-label="Speed"
			min={SPEED_LIMITS.min}
			max={SPEED_LIMITS.max}
			step="5"
			value={player.state.speed}
			oninput={(event) => player.setSpeed(Number(event.currentTarget.value))}
			use:focus
		/>
	</div>
	<div class="presets" role="group" aria-label="Preset speeds">
		{#each PRESETS as preset (preset)}
			<button
				type="button"
				aria-pressed={player.state.speed === preset}
				onclick={() => player.setSpeed(preset)}
			>
				{preset}%
			</button>
		{/each}
	</div>
</Popover>

<style>
	.slider {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.slider span {
		display: flex;
		justify-content: space-between;
	}

	.presets {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
	}

	.presets button {
		padding: 0.25rem 0.5rem;
		font-size: 0.85rem;
	}
</style>
