<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import { keyLabel } from '#lib/player/keys.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';
	import { SPEED_LIMITS } from '#lib/player/state.js';

	// Playback speed, 25% to 200%, pitch kept. A YouTube video plays only its
	// own rates, so its speeds replace the presets and the slider snaps to them.

	interface Props {
		player: TabPlayer;
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
	}

	let { player, open, ontoggle, onclose }: Props = $props();

	const PRESETS = [25, 50, 75, 100, 125, 150, 200];

	let presets = $derived(
		player.speeds?.filter((speed) => speed >= SPEED_LIMITS.min && speed <= SPEED_LIMITS.max) ??
			PRESETS
	);
	let snapped = $derived(player.speeds !== null);
	// What the speed makes of the tempo written at the cursor; real audio has its own.
	let bpm = $derived(
		player.onSynth && player.status.tempo > 0
			? Math.round((player.status.tempo * player.state.speed) / 100)
			: null
	);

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
	kind="ghost"
>
	{#snippet button()}
		<Icon name="speed" />
		<span class="dock-label" aria-hidden="true">Speed</span>
		<span class="dock-value" aria-hidden="true">{player.state.speed}%</span>
	{/snippet}
	<div class="slider">
		<span>
			Speed
			<output>
				{player.state.speed}%{#if bpm !== null}<span class="bpm">= {bpm} BPM</span>{/if}
			</output>
		</span>
		<input
			type="range"
			aria-label="Speed"
			min={snapped ? presets[0] : SPEED_LIMITS.min}
			max={snapped ? presets[presets.length - 1] : SPEED_LIMITS.max}
			step={snapped ? 25 : 5}
			value={player.state.speed}
			oninput={(event) => player.setSpeed(Number(event.currentTarget.value))}
			use:focus
		/>
	</div>
	<div class="presets" role="group" aria-label="Preset speeds">
		{#each presets as preset (preset)}
			<button
				type="button"
				aria-pressed={player.state.speed === preset}
				onclick={() => player.setSpeed(preset)}
			>
				{preset}%
			</button>
		{/each}
	</div>
	{#if snapped}
		<p class="note">YouTube plays these speeds only.</p>
	{/if}
</Popover>

<style>
	.slider {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		padding: 0.25rem 0.25rem 0;
	}

	.slider > span {
		display: flex;
		justify-content: space-between;
		color: var(--text-2);
	}

	.bpm {
		margin-left: 0.375rem;
		color: var(--text-2);
		font-weight: 400;
	}

	.slider output {
		color: var(--text);
		font-weight: 600;
	}

	.presets {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
	}

	.presets button {
		min-height: 1.625rem;
		padding: 0 0.5rem;
		font-size: var(--size-s);
	}

	.note {
		padding: 0 0.25rem;
		color: var(--text-2);
		font-size: var(--size-s);
	}
</style>
