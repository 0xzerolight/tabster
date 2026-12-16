<script lang="ts">
	import type { TrackSpec } from '#lib/editor/tracks.js';
	import { GM_PROGRAMS, instrumentName, noteName } from '#lib/music.js';
	import {
		findPreset,
		isBassProgram,
		MAX_CAPO,
		MAX_STRINGS,
		MIN_STRINGS,
		NAME_MAX_LENGTH,
		standardTuning,
		TUNING_PRESETS,
		TUNING_RANGE
	} from '#lib/tunings.js';

	// The fields of a fretted track: name, General MIDI instrument, strings,
	// tuning (a preset or each string chosen) and capo. Used by the new-tab
	// form and the editor's track dialog; `spec` is edited in place.

	interface Props {
		spec: TrackSpec;
		/** Whether the name field is shown (a new tab names its track after the instrument). */
		named?: boolean;
		/** False for a track without strings (drums, piano): no strings, tuning or capo. */
		stringed?: boolean;
		/** False for drums, whose kit is not a General MIDI program. */
		instrumentShown?: boolean;
	}

	let {
		spec = $bindable(),
		named = true,
		stringed = true,
		instrumentShown = true
	}: Props = $props();

	const STRING_COUNTS = Array.from(
		{ length: MAX_STRINGS - MIN_STRINGS + 1 },
		(_, index) => MIN_STRINGS + index
	);
	const NOTES = Array.from(
		{ length: TUNING_RANGE.max - TUNING_RANGE.min + 1 },
		(_, index) => TUNING_RANGE.max - index
	);

	/** "custom" shows a note picker per string. */
	let custom = $state(findPreset(spec.tuning) === null);
	let preset = $derived(custom ? 'custom' : (findPreset(spec.tuning)?.name ?? 'custom'));

	function setInstrument(program: number) {
		const wasBass = isBassProgram(spec.instrument);
		spec.instrument = program;
		// A bass starts on four strings in bass tuning, a guitar on six.
		if (isBassProgram(program) && !wasBass && spec.tuning.length === 6) {
			spec.tuning = standardTuning(4);
			custom = false;
		} else if (
			!isBassProgram(program) &&
			wasBass &&
			findPreset(spec.tuning)?.name.startsWith('Bass')
		) {
			spec.tuning = standardTuning(6);
			custom = false;
		}
	}

	function setStrings(count: number) {
		spec.tuning = standardTuning(count);
		custom = false;
	}

	function setPreset(name: string) {
		if (name === 'custom') {
			custom = true;
			return;
		}
		const found = TUNING_PRESETS[spec.tuning.length]?.find((each) => each.name === name);
		if (found) spec.tuning = [...found.notes];
		custom = false;
	}

	function setString(index: number, note: number) {
		spec.tuning = spec.tuning.map((each, position) => (position === index ? note : each));
	}
</script>

<div class="fields">
	{#if named}
		<label>
			Track name
			<input
				type="text"
				maxlength={NAME_MAX_LENGTH}
				placeholder={instrumentName(spec.instrument, false)}
				bind:value={spec.name}
			/>
		</label>
	{/if}
	{#if instrumentShown}
		<label>
			Instrument
			<select
				value={spec.instrument}
				onchange={(event) => setInstrument(Number(event.currentTarget.value))}
			>
				{#each GM_PROGRAMS as name, program (program)}
					<option value={program}>{name}</option>
				{/each}
			</select>
		</label>
	{/if}
	{#if stringed}
		<div class="row">
			<label>
				Strings
				<select
					value={spec.tuning.length}
					onchange={(event) => setStrings(Number(event.currentTarget.value))}
				>
					{#each STRING_COUNTS as count (count)}
						<option value={count}>{count}</option>
					{/each}
				</select>
			</label>
			<label class="wide">
				Tuning
				<select value={preset} onchange={(event) => setPreset(event.currentTarget.value)}>
					{#each TUNING_PRESETS[spec.tuning.length] ?? [] as each (each.name)}
						<option value={each.name}>{each.name}</option>
					{/each}
					<option value="custom">Custom…</option>
				</select>
			</label>
			<label>
				Capo
				<input type="number" min="0" max={MAX_CAPO} required bind:value={spec.capo} />
			</label>
		</div>
		{#if custom}
			<fieldset>
				<legend>Strings, highest first</legend>
				<div class="strings">
					{#each [...spec.tuning.keys()].reverse() as index (index)}
						<label>
							<span class="muted">{spec.tuning.length - index}</span>
							<select
								aria-label={`String ${spec.tuning.length - index}`}
								value={spec.tuning[index]}
								onchange={(event) => setString(index, Number(event.currentTarget.value))}
							>
								{#each NOTES as note (note)}
									<option value={note}>{noteName(note)}</option>
								{/each}
							</select>
						</label>
					{/each}
				</div>
			</fieldset>
		{:else}
			<p class="muted notes">{spec.tuning.map(noteName).join(' ')}</p>
		{/if}
	{/if}
</div>

<style>
	.fields {
		display: grid;
		gap: var(--gap);
	}

	label {
		display: grid;
		gap: 0.25rem;
		font-size: 0.9rem;
		color: var(--text-2);
	}

	input,
	select {
		width: 100%;
		color: var(--text);
	}

	.row {
		display: flex;
		gap: var(--gap);
	}

	.row label {
		flex: 1 1 4rem;
	}

	.row .wide {
		flex: 3 1 10rem;
	}

	fieldset {
		margin: 0;
		padding: 0.5rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}

	legend {
		font-size: 0.85rem;
		color: var(--text-2);
	}

	.strings {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(5.5rem, 1fr));
		gap: 0.4rem;
	}

	.strings label {
		grid-template-columns: auto 1fr;
		align-items: center;
		gap: 0.3rem;
	}

	.notes {
		margin: 0;
		font-family: var(--mono);
		font-size: 0.85rem;
	}
</style>
