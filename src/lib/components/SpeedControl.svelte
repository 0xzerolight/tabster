<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import { keyLabel } from '#lib/player/keys.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';
	import { SPEED_LIMITS, speedForTempo } from '#lib/player/state.js';

	// Playback speed, 15% to 200%, pitch kept: by the percent, or as the tempo it
	// makes. A YouTube video plays only its own rates, so its speeds replace the
	// presets and the slider snaps to them.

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

	/** The tempo typed, as the speed that makes it; the field then says what it became. */
	function setTempo(field: HTMLInputElement) {
		if (field.value.trim() !== '' && field.valueAsNumber >= 0) {
			player.setSpeed(speedForTempo(field.valueAsNumber, player.status.tempo, player.state.speed));
		}
		field.value = String(bpm);
	}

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
	<div class="exact">
		<div class="percent" role="group" aria-label="Speed">
			{#if !snapped}
				<button
					type="button"
					class="icon"
					aria-label="1% slower"
					title="1% slower"
					disabled={player.state.speed <= SPEED_LIMITS.min}
					onclick={() => player.setSpeed(player.state.speed - 1)}
				>
					<Icon name="minus" />
				</button>
			{/if}
			<output>{player.state.speed}%</output>
			{#if !snapped}
				<button
					type="button"
					class="icon"
					aria-label="1% faster"
					title="1% faster"
					disabled={player.state.speed >= SPEED_LIMITS.max}
					onclick={() => player.setSpeed(player.state.speed + 1)}
				>
					<Icon name="plus" />
				</button>
			{/if}
		</div>
		{#if bpm !== null}
			<label>
				Tempo (BPM)
				<input
					type="number"
					min="1"
					step="1"
					value={bpm}
					title="The tempo at the cursor, at this speed"
					onchange={(event) => setTempo(event.currentTarget)}
				/>
			</label>
		{/if}
	</div>
	<input
		class="slider"
		type="range"
		aria-label="Speed"
		aria-valuetext={`${player.state.speed}%`}
		min={snapped ? presets[0] : SPEED_LIMITS.min}
		max={snapped ? presets[presets.length - 1] : SPEED_LIMITS.max}
		step={snapped ? 25 : 5}
		value={player.state.speed}
		oninput={(event) => player.setSpeed(Number(event.currentTarget.value))}
		use:focus
	/>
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
	.exact {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.375rem 0.75rem;
		padding: 0.25rem 0.25rem 0;
	}

	.percent {
		display: flex;
		align-items: center;
		gap: 0.25rem;
	}

	output {
		min-width: 3.25rem;
		font-size: var(--size-l);
		font-weight: 600;
		text-align: center;
	}

	.exact label {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		color: var(--text-2);
	}

	input[type='number'] {
		width: 3.75rem;
		color: var(--text);
	}

	.slider {
		margin: 0 0.25rem;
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
