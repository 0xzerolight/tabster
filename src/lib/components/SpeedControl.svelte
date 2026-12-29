<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import { keyLabel } from '#lib/player/keys.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';
	import {
		nearestSpeedStep,
		nextSpeedStep,
		SPEED_LIMITS,
		SPEED_STEPS,
		speedForTempo,
		TRAINER_LIMITS,
		type TrainerSettings
	} from '#lib/player/state.js';

	// Playback speed, 15% to 200%, pitch kept: by the percent, or as the tempo it
	// makes. The slider moves in steps (`SPEED_STEPS`), each with its button, but
	// stands at any speed set another way. A YouTube video plays only its own
	// rates, so its speeds replace the steps and the slider snaps to them. Below,
	// the speed trainer: "Speed up while looping".

	interface Props {
		player: TabPlayer;
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
	}

	let { player, open, ontoggle, onclose }: Props = $props();

	let presets = $derived(
		player.speeds?.filter((speed) => speed >= SPEED_LIMITS.min && speed <= SPEED_LIMITS.max) ??
			SPEED_STEPS
	);
	let snapped = $derived(player.speeds !== null);
	// What the speed makes of the tempo written at the cursor; real audio has its own.
	let bpm = $derived(
		player.onSynth && player.status.tempo > 0
			? Math.round((player.status.tempo * player.state.speed) / 100)
			: null
	);

	const TRAINER_FIELDS: { name: keyof TrainerSettings; label: string; hint: string }[] = [
		{ name: 'start', label: 'Start %', hint: 'The speed to start at' },
		{ name: 'target', label: 'Target %', hint: 'The speed to reach' },
		{ name: 'step', label: 'Step %', hint: 'How much faster each time' },
		{ name: 'every', label: 'Repeats', hint: 'How often the bars repeat at each speed' }
	];
	let trainer = $derived(player.preferences.trainer);
	/** Why the trainer cannot be turned on; null when it can. */
	let untrainable = $derived(
		snapped
			? 'Not with a YouTube video, which plays its own speeds only.'
			: !player.trainable
				? 'Select the bars to repeat, with Loop on.'
				: trainer.target <= trainer.start
					? 'The target must be faster than the start.'
					: null
	);

	function setTrainer(field: HTMLInputElement, name: keyof TrainerSettings) {
		if (field.value.trim() !== '') player.setTrainer({ [name]: field.valueAsNumber });
		field.value = String(player.preferences.trainer[name]);
	}

	const SLIDER_KEYS: Record<string, 1 | -1> = {
		ArrowRight: 1,
		ArrowUp: 1,
		ArrowLeft: -1,
		ArrowDown: -1
	};

	function slide(slider: HTMLInputElement) {
		player.setSpeed(snapped ? slider.valueAsNumber : nearestSpeedStep(slider.valueAsNumber));
		// Dragged within a step, the speed is the same and the knob must go back to it.
		slider.value = String(player.state.speed);
	}

	/** An arrow key moves the slider by 1%, which would snap back: it goes a step instead. */
	function stepByKey(event: KeyboardEvent) {
		const direction = SLIDER_KEYS[event.key];
		if (snapped || !direction || event.ctrlKey || event.metaKey || event.altKey) return;
		event.preventDefault();
		player.setSpeed(nextSpeedStep(player.state.speed, direction));
	}

	/** The tempo typed, as the speed that makes it; the field then says what it became. */
	function setTempo(field: HTMLInputElement) {
		if (field.value.trim() !== '' && field.valueAsNumber >= 0) {
			player.setSpeed(speedForTempo(field.valueAsNumber, player.status.tempo, player.state.speed));
		}
		field.value = String(bpm);
	}

	/** Keeps the field at the tempo there is now, but not under someone typing in it. */
	function showTempo(field: HTMLInputElement) {
		const tempo = String(bpm);
		if (field !== document.activeElement) field.value = tempo;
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
					title="The tempo at the cursor, at this speed"
					onchange={(event) => setTempo(event.currentTarget)}
					onblur={(event) => (event.currentTarget.value = String(bpm))}
					{@attach showTempo}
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
		step={snapped ? 25 : 1}
		value={player.state.speed}
		oninput={(event) => slide(event.currentTarget)}
		onkeydown={stepByKey}
		use:focus
	/>
	<div class={['presets', { few: snapped }]} role="group" aria-label="Preset speeds">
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
	<hr class="menu-rule" />
	<label class="switch">
		<input
			type="checkbox"
			checked={player.training !== null}
			disabled={untrainable !== null && !player.training}
			onchange={(event) => player.train(event.currentTarget.checked)}
		/>
		Speed up while looping
	</label>
	<div class="trainer">
		{#each TRAINER_FIELDS as { name, label, hint } (name)}
			<label class="field" title={hint}>
				{label}
				<input
					type="number"
					min={TRAINER_LIMITS[name].min}
					max={TRAINER_LIMITS[name].max}
					value={trainer[name]}
					disabled={snapped}
					onchange={(event) => setTrainer(event.currentTarget, name)}
				/>
			</label>
		{/each}
	</div>
	<p class="note">
		{#if !player.training}
			{untrainable ?? 'Starts slow and speeds up as the bars repeat.'}
		{:else if player.training.speed >= trainer.target}
			At the target speed.
		{:else}
			At {player.training.speed}%: repeat {player.training.repeats + 1} of {trainer.every}.
		{/if}
	</p>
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

	.exact input {
		width: 3.75rem;
		color: var(--text);
	}

	.slider {
		margin: 0 0.25rem;
	}

	/* Six in a row: up to 42%, up to 92%, then from full speed. */
	.presets {
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 1fr));
		gap: 0.25rem;
		padding: 0 0.25rem;
	}

	.presets.few {
		grid-template-columns: repeat(4, minmax(0, 1fr));
	}

	.presets button {
		min-height: 1.625rem;
		padding: 0;
		font-size: var(--size-s);
	}

	/* A panel too tall for the window scrolls; its line stays. */
	hr {
		flex: none;
	}

	.switch {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		padding: 0 0.25rem;
	}

	.trainer {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 0.5rem;
		/* What makes the panel's width: all of a narrow window's. */
		width: min(19rem, calc(100vw - 2.25rem));
		padding: 0 0.25rem;
	}

	.note {
		padding: 0 0.25rem;
		color: var(--text-2);
		font-size: var(--size-s);
	}
</style>
