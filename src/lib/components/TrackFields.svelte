<script lang="ts">
	import type { TrackSpec } from '#lib/editor/tracks.js';
	import { GM_PROGRAMS, instrumentName, tuningNoteName } from '#lib/music.js';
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

	// The fields of a track: name and instrument, which is drums or a General
	// MIDI one, with strings, tuning (a preset or each string chosen) and capo
	// unless it is drums. Used by the new-tab
	// form and the editor's track dialog; `spec` is edited in place.

	interface Props {
		spec: TrackSpec;
		/** Whether the name field is shown (a new tab names its track after the instrument). */
		named?: boolean;
		/** False for a track without strings (drums, piano): no strings, tuning or capo. */
		stringed?: boolean;
		/** False for drums, whose kit is not a General MIDI program. */
		instrumentShown?: boolean;
		/** Whether the track may be drums; false for one that has its strings already. */
		drumsOffered?: boolean;
	}

	let {
		spec = $bindable(),
		named = true,
		stringed = true,
		instrumentShown = true,
		drumsOffered = true
	}: Props = $props();

	const STRING_COUNTS = Array.from(
		{ length: MAX_STRINGS - MIN_STRINGS + 1 },
		(_, index) => MIN_STRINGS + index
	);
	const NOTES = Array.from(
		{ length: TUNING_RANGE.max - TUNING_RANGE.min + 1 },
		(_, index) => TUNING_RANGE.max - index
	);

	/** The Instrument list's value for drums, beside the programs. */
	const DRUMS = -1;

	/** "custom" shows a note picker per string. */
	let custom = $state(findPreset(spec.tuning) === null);
	let preset = $derived(custom ? 'custom' : (findPreset(spec.tuning)?.name ?? 'custom'));

	function setInstrument(program: number) {
		spec.drums = program === DRUMS || undefined;
		if (program === DRUMS) return;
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

	/** Names a string's note, spelt as the tuning's other notes are. */
	let nameOf = $derived(tuningNoteName(spec.tuning));

	function setString(index: number, note: number) {
		spec.tuning = spec.tuning.map((each, position) => (position === index ? note : each));
	}
</script>

<div class="form">
	{#if named}
		<label class="field">
			Track name
			<input
				type="text"
				maxlength={NAME_MAX_LENGTH}
				placeholder={instrumentName(spec.instrument, spec.drums ?? false)}
				bind:value={spec.name}
			/>
		</label>
	{/if}
	{#if instrumentShown}
		<label class="field">
			Instrument
			<select
				value={spec.drums ? DRUMS : spec.instrument}
				onchange={(event) => setInstrument(Number(event.currentTarget.value))}
			>
				{#if drumsOffered}
					<option value={DRUMS}>Drums</option>
				{/if}
				{#each GM_PROGRAMS as name, program (program)}
					<option value={program}>{name}</option>
				{/each}
			</select>
		</label>
	{/if}
	{#if stringed && !spec.drums}
		<div class="fields">
			<label class="field">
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
			<label class="field wide">
				Tuning
				<select value={preset} onchange={(event) => setPreset(event.currentTarget.value)}>
					{#each TUNING_PRESETS[spec.tuning.length] ?? [] as each (each.name)}
						<option value={each.name}>{each.name}</option>
					{/each}
					<option value="custom">Custom…</option>
				</select>
			</label>
			<label class="field">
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
									<option value={note}>{nameOf(note)}</option>
								{/each}
							</select>
						</label>
					{/each}
				</div>
			</fieldset>
		{:else}
			<p class="muted notes">{spec.tuning.map(nameOf).join(' ')}</p>
		{/if}
	{/if}
</div>

<style>
	.fields .wide {
		flex: 3 1 0;
	}

	fieldset {
		margin: 0;
		padding: 0.5rem 0.625rem 0.625rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}

	legend {
		padding: 0 0.25rem;
		color: var(--text-2);
		font-size: var(--size-s);
		font-weight: 500;
	}

	.strings {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(5.5rem, 1fr));
		gap: 0.375rem;
	}

	.strings label {
		display: grid;
		grid-template-columns: auto 1fr;
		align-items: center;
		gap: 0.375rem;
		font-size: var(--size-s);
	}

	.strings select {
		width: 100%;
	}

	.notes {
		font-family: var(--mono);
		font-size: var(--size-s);
	}
</style>
