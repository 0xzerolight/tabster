<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import Icon from '#lib/components/Icon.svelte';
	import TunerDial from '#lib/components/TunerDial.svelte';
	import { createSaver, type Saver } from '#lib/player/persist.js';
	import { createAnnouncer } from '#lib/tuner/announcer.js';
	import { listen, microphoneProblem, type Listening } from '#lib/tuner/microphone.js';
	import {
		createSmoother,
		frequencyOf,
		IN_TUNE_CENTS,
		nearestNote,
		nearestString,
		REFERENCE,
		stringNumber,
		stringReading,
		tuneText
	} from '#lib/tuner/notes.js';
	import { noteName, tuningNoteName } from '#lib/music.js';
	import { steadyCents } from '#lib/tuner/needle.js';
	import { detectPitch } from '#lib/tuner/pitch.js';
	import {
		initialTuning,
		tabTuningFrom,
		tuningOptions,
		type TabTuning,
		type TunerMode,
		type TunerSettings
	} from '#lib/tuner/settings.js';
	import { createReferenceTone } from '#lib/tuner/tone.js';
	import type { PageProps } from './$types';

	// The tuner: the microphone's pitch as a note and cents off it, against a
	// tuning's strings or the chromatic scale. Opened from a tab, its track's
	// tuning is listed first and chosen. A click on a string holds it as the
	// target and plays its note, which needs no microphone. The reading is on a
	// dial, where the last one stays for a moment, dimmed, after its sound.

	/** How long the last reading stays on the dial once nothing is heard, in milliseconds. */
	const LINGER = 1500;

	/** What the dial shows. */
	interface Shown {
		/** The string or note the reading is measured against. */
		midi: number;
		/** Its string's index in the tuning, if it is one. */
		string: number | null;
		/** Cents off it; null without a reading. */
		cents: number | null;
		/** The note and the frequency heard. */
		heard?: { midi: number; frequency: number };
	}

	let { data }: PageProps = $props();

	let settings = $state<TunerSettings>(untrack(() => ({ ...data.settings })));
	/** The tab's tuning from the URL, read once mounted (the server renders the same page for all). */
	let tab = $state.raw<TabTuning | null>(null);
	let options = $derived(tuningOptions(tab, settings.tuning));
	let selected = $state(
		untrack(
			() => initialTuning(tuningOptions(null, data.settings.tuning), data.settings.tuning).key
		)
	);
	let tuning = $derived(options.find((option) => option.key === selected) ?? options[0]);
	let groups = $derived([...new Set(options.map((option) => option.group))]);

	/** Why the microphone cannot be used here; undefined until mounted. */
	let problem = $state<ReturnType<typeof microphoneProblem> | undefined>(undefined);
	let phase = $state<'idle' | 'starting' | 'listening' | 'error'>('idle');
	let failure = $state('');
	/** The steady frequency heard, or null. */
	let frequency = $state<number | null>(null);
	let listening: Listening | null = null;
	/** Whether the page has been left, perhaps while the browser asks for the microphone. */
	let left = false;
	let saver: Saver<TunerSettings> | null = null;

	/** Without a microphone there is only the strings' notes to hear, so no other mode. */
	let mode = $derived(problem ? 'strings' : settings.mode);
	/** The string held as the target; null: whichever is nearest. */
	let held = $state<number | null>(null);
	/** Whether a string's note plays (the microphone hears it too, so it is not read then). */
	let sounding = $state(false);
	const tone = createReferenceTone(() => {
		sounding = false;
		// With no reading to hold the string for, it was held for its note.
		if (problem) held = null;
	});

	/** Names a note; among strings spelt as the tuning's own notes are. */
	let nameOf = $derived(mode === 'strings' ? tuningNoteName(tuning.notes) : noteName);
	let note = $derived(frequency === null ? null : nearestNote(frequency, settings.reference));
	let string = $derived(
		frequency === null || mode !== 'strings'
			? null
			: held === null
				? nearestString(frequency, tuning.notes, settings.reference)
				: stringReading(frequency, tuning.notes, held, settings.reference)
	);
	/** The string shown as the target: a held one also while nothing is heard. */
	let target = $derived(
		mode === 'strings' && held !== null ? { index: held, midi: tuning.notes[held] } : string
	);
	/** Cents off the target: the held or nearest string, or in chromatic mode the nearest note. */
	let cents = $derived(string ? string.cents : (note?.cents ?? null));
	let inTune = $derived(cents !== null && Math.abs(cents) <= IN_TUNE_CENTS);
	/** The whole cents last put in words. */
	let said: number | null = null;
	/** The whole cents to say: they keep still while the reading wavers between two. */
	let whole = $derived.by(() => (said = cents === null ? null : steadyCents(said, cents)));
	let advice = $derived(
		sounding
			? 'Listen'
			: cents !== null
				? tuneText(cents, whole ?? undefined)
				: phase === 'listening'
					? 'Play a string'
					: ''
	);
	/** What stands in the advice's place before there is any to give. */
	let prompt = $derived(
		phase === 'idle'
			? 'Start the tuner, then play a string'
			: phase === 'starting'
				? 'Waiting for the microphone…'
				: ''
	);
	/** The reading in words, and what a screen reader has been told of it. */
	let reading = $derived.by(() => {
		if (cents === null || !note) return advice;
		if (!string) return `${nameOf(note.midi)}, ${advice}`;
		return `${nameOf(string.midi)}, string ${stringNumber(string.index, tuning.notes.length)}, ${advice}`;
	});
	/** The reading of this moment, as the dial shows it. */
	let heard = $derived<Shown | null>(
		cents === null || frequency === null || !note
			? null
			: {
					midi: string?.midi ?? note.midi,
					string: string?.index ?? null,
					cents,
					heard: { midi: note.midi, frequency }
				}
	);
	/** The last reading, which stays on the dial for a moment after its sound has gone. */
	let last = $state.raw<Shown | null>(null);
	let fading: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		if (heard) {
			clearTimeout(fading);
			fading = undefined;
			last = heard;
		} else if (fading === undefined && untrack(() => last)) {
			fading = setTimeout(forget, LINGER);
		}
	});
	/** The reading, else the last one, else a held string without one. */
	let shown = $derived<Shown | null>(
		heard ?? last ?? (target ? { midi: target.midi, string: target.index, cents: null } : null)
	);
	/** Under the advice: the string, and the frequency heard, with its note when that is another. */
	let detail = $derived.by(() => {
		if (!shown) return '';
		const parts: string[] = [];
		if (shown.string !== null) {
			parts.push(`String ${stringNumber(shown.string, tuning.notes.length)}`);
		}
		if (shown.heard) {
			const hertz = `${shown.heard.frequency.toFixed(1)} Hz`;
			parts.push(
				shown.heard.midi === shown.midi ? hertz : `Hearing ${nameOf(shown.heard.midi)}, ${hertz}`
			);
		}
		return parts.join(' · ');
	});
	let announced = $state('');
	const announcer = createAnnouncer((text) => (announced = text));
	$effect(() => {
		// Nothing is said over a string's note.
		if (!sounding) announcer.update(reading);
	});

	onMount(() => {
		problem = microphoneProblem();
		tab = tabTuningFrom(page.url.searchParams);
		if (tab) selected = 'tab';
		saver = createSaver<TunerSettings>(resolve('/api/preferences/tuner'));
		const flush = () => void saver?.flush(true);
		window.addEventListener('pagehide', flush);
		return () => {
			window.removeEventListener('pagehide', flush);
			flush();
			left = true;
			stop();
			forget();
			announcer.stop();
			tone.close();
		};
	});

	/** Takes the last reading off the dial: it was of another string, mode or tuning. */
	function forget() {
		clearTimeout(fading);
		fading = undefined;
		last = null;
	}

	function change(patch: Partial<TunerSettings>) {
		Object.assign(settings, patch);
		saver?.save(patch);
	}

	/** Holds a string and plays its note; the held one is let go. */
	function toggleString(index: number) {
		if (held === index) {
			release();
			return;
		}
		forget();
		held = index;
		sounding = true;
		frequency = null;
		tone.play(frequencyOf(tuning.notes[index], settings.reference));
	}

	function release() {
		forget();
		held = null;
		tone.stop();
	}

	function setMode(mode: TunerMode) {
		release();
		change({ mode });
	}

	function choose(key: string) {
		release();
		selected = key;
		const option = options.find((candidate) => candidate.key === key);
		if (option) change({ tuning: [...option.notes] });
	}

	function setReference(input: HTMLInputElement) {
		const value = Math.round(input.valueAsNumber);
		if (!Number.isFinite(value) || value < REFERENCE.min || value > REFERENCE.max) {
			input.value = String(settings.reference);
			return;
		}
		change({ reference: value });
	}

	async function start() {
		if (phase === 'starting' || phase === 'listening') return;
		phase = 'starting';
		failure = '';
		const smoother = createSmoother();
		try {
			const opened = await listen(
				(frame, sampleRate) => {
					const heard = sounding ? null : detectPitch(frame, sampleRate);
					const steady = smoother.push(heard?.frequency ?? null);
					frequency = sounding ? null : steady;
				},
				() => {
					stop();
					phase = 'error';
					failure = 'The microphone was disconnected.';
				}
			);
			if (left) {
				opened.stop();
				return;
			}
			listening = opened;
			phase = 'listening';
		} catch (error) {
			phase = 'error';
			const name = (error as DOMException).name;
			failure =
				name === 'NotAllowedError'
					? 'The microphone is blocked for this site. Allow it in the browser’s site settings, then start again.'
					: name === 'NotFoundError'
						? 'No microphone was found.'
						: `The microphone could not be opened: ${(error as Error).message}`;
		}
	}

	function stop() {
		listening?.stop();
		listening = null;
		frequency = null;
		forget();
		if (phase !== 'error') phase = 'idle';
	}

	const MODES: { mode: TunerMode; label: string }[] = [
		{ mode: 'strings', label: 'Strings' },
		{ mode: 'chromatic', label: 'Chromatic' }
	];
</script>

<svelte:head>
	<title>Tuner · Tabster</title>
</svelte:head>

<div class="page">
	<section
		class="tuner"
		aria-label="Tuner"
		data-state={problem ?? phase}
		data-note={note ? nameOf(note.midi) : ''}
		data-cents={cents === null ? '' : Math.round(cents)}
		data-string={target ? stringNumber(target.index, tuning.notes.length) : ''}
		data-dial={shown ? nameOf(shown.midi) : ''}
		data-frequency={frequency === null ? '' : frequency.toFixed(2)}
	>
		<h1>Tuner</h1>

		<div class="card instrument">
			{#if problem}
				<div class="notice" role="note">
					<Icon name="info" />
					{#if problem === 'insecure'}
						<div>
							<p>
								The tuner listens through the microphone, and browsers allow the microphone only on
								a secure connection: open Tabster over HTTPS, or on this computer at localhost.
							</p>
							<p class="muted">This page was opened over plain http at {page.url.host}.</p>
						</div>
					{:else}
						<p>This browser cannot record from a microphone.</p>
					{/if}
				</div>
			{:else}
				<div class="reading">
					<TunerDial
						cents={shown?.cents ?? null}
						name={shown ? nameOf(shown.midi) : '–'}
						faded={!heard}
						{inTune}
					/>
					<p class="advice" class:prompt={!advice} class:in-tune={inTune}>{advice || prompt}</p>
					<p class="detail">{detail}</p>
					<p class="visually-hidden" role="status">{announced}</p>
				</div>
			{/if}

			<div class="controls">
				{#if mode === 'strings'}
					<ol
						class="strings"
						class:many={tuning.notes.length > 8}
						aria-label="Strings"
						style:--count={tuning.notes.length}
					>
						{#each tuning.notes as midi, index (index)}
							{@const number = stringNumber(index, tuning.notes.length)}
							<li aria-current={string?.index === index ? 'true' : undefined}>
								<button
									type="button"
									aria-label="String {number}, {nameOf(midi)}"
									aria-pressed={held === index}
									onclick={() => toggleString(index)}
								>
									<span class="number">{number}</span>
									{nameOf(midi)}
								</button>
							</li>
						{/each}
					</ol>
					<p class="hint">
						{#if problem}
							Click a string to hear its note.
						{:else}
							Click a string to hear it and tune only that one. Click it again to let it go.
						{/if}
					</p>
				{/if}

				{#if !problem}
					{#if phase === 'listening'}
						<button type="button" class="power" onclick={stop}>Stop</button>
					{:else}
						<button
							type="button"
							class="power primary"
							disabled={problem === undefined || phase === 'starting'}
							onclick={start}
						>
							{phase === 'starting' ? 'Starting…' : 'Start tuner'}
						</button>
					{/if}
					{#if failure}<p class="failure" role="alert">{failure}</p>{/if}
				{/if}
			</div>

			<div class="card-row settings">
				{#if !problem}
					<div class="segmented" role="group" aria-label="Mode">
						{#each MODES as choice (choice.mode)}
							<button
								type="button"
								aria-pressed={mode === choice.mode}
								onclick={() => setMode(choice.mode)}
							>
								{choice.label}
							</button>
						{/each}
					</div>
				{/if}
				{#if mode === 'strings'}
					<select
						aria-label="Tuning"
						value={selected}
						onchange={(event) => choose(event.currentTarget.value)}
					>
						{#each groups as group (group)}
							<optgroup label={group}>
								{#each options.filter((option) => option.group === group) as option (option.key)}
									<option value={option.key}>{option.label}</option>
								{/each}
							</optgroup>
						{/each}
					</select>
				{/if}
				<label class="reference">
					A4 =
					<input
						type="number"
						aria-label="Reference pitch (A4) in hertz"
						min={REFERENCE.min}
						max={REFERENCE.max}
						step="1"
						value={settings.reference}
						onchange={(event) => setReference(event.currentTarget)}
					/>
					Hz
				</label>
			</div>
		</div>
	</section>
</div>

<style>
	.tuner {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		max-width: 34rem;
	}

	/* One instrument: the dial, the strings and the button, and its settings along the foot. */
	.instrument {
		display: flex;
		flex-direction: column;
	}

	.reading {
		display: flex;
		flex-direction: column;
		align-items: center;
		padding: 1.5rem 1.25rem 0;
	}

	.reading :global(.dial) {
		max-width: 23rem;
	}

	/* Both lines keep their height with nothing to say, so that nothing under them moves. */
	.advice {
		display: flex;
		align-items: center;
		min-height: 1.75rem;
		margin-top: 0.75rem;
		font-size: var(--size-xl);
		font-weight: 650;
		text-align: center;
	}

	.advice.prompt {
		color: var(--text-2);
		font-size: var(--size-l);
		font-weight: 500;
	}

	.advice.in-tune {
		color: var(--ok);
	}

	.detail {
		min-height: 1.45em;
		color: var(--text-2);
		font-size: var(--size-s);
		text-align: center;
	}

	.notice {
		display: flex;
		gap: 0.625rem;
		padding: 1rem 1.25rem;
		border-bottom: 1px solid var(--border);
	}

	.notice :global(svg) {
		flex: none;
		margin-top: 0.0625rem;
		color: var(--text-3);
	}

	.notice div {
		display: grid;
		gap: 0.375rem;
	}

	.controls {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.75rem;
		padding: 1rem 1.25rem 1.25rem;
	}

	/* The strings in one row, however many. */
	.strings {
		display: grid;
		grid-template-columns: repeat(var(--count), minmax(0, 3.75rem));
		justify-content: center;
		gap: 0.375rem;
		width: 100%;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	/* The card's colour behind each string: a held one's tint lets it through. */
	.strings li {
		display: flex;
		border-radius: var(--radius);
		background: var(--surface);
	}

	.strings button {
		flex: 1;
		flex-direction: column;
		gap: 0.125rem;
		min-width: 0;
		min-height: 3.25rem;
		padding: 0.375rem 0.125rem;
		font-size: var(--size-l);
		font-weight: 650;
	}

	/* The string being read is ringed; a held one is filled as well (app.css). */
	.strings [aria-current='true'] button {
		border-color: var(--accent);
		box-shadow: inset 0 0 0 1px var(--accent);
		color: var(--accent);
	}

	.strings button[aria-pressed='true'] {
		border-color: var(--accent);
		color: var(--accent-hover);
	}

	.number {
		color: var(--text-3);
		font-size: var(--size-xs);
		font-weight: 500;
	}

	.strings button[aria-pressed='true'] .number {
		color: var(--text-2);
	}

	.hint {
		text-align: center;
	}

	.power {
		min-width: 11rem;
		min-height: 2.5rem;
		font-size: var(--size-l);
	}

	.failure {
		color: var(--danger);
		text-align: center;
	}

	.settings {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem var(--gap);
		padding-block: 0.75rem;
	}

	.settings select {
		flex: 1 1 12rem;
		min-width: 0;
	}

	.reference {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		color: var(--text-2);
		white-space: nowrap;
	}

	/* At the row's end, after the mode or the tuning. */
	.settings > * + .reference {
		margin-left: auto;
	}

	.reference input {
		width: 4.5rem;
		color: var(--text);
	}

	/* On a phone the tuning has a row of its own, under the mode and A4, and reads whole. */
	@media (max-width: 40em) {
		.reading {
			padding: 1.25rem 0.75rem 0;
		}

		.controls {
			padding-inline: 0.75rem;
		}

		.settings select {
			order: 1;
			flex-basis: 100%;
		}

		/* More strings than a row holds legibly: two rows. */
		.strings.many {
			grid-template-columns: repeat(5, minmax(0, 3.75rem));
		}
	}

	/* A phone on its side: the dial (if there is a microphone) beside the strings, the button and the settings. */
	@media (max-height: 31.25em) and (min-width: 40.0625em) {
		.tuner {
			max-width: 56rem;
		}

		/* The page's name is in the bar above; here it would cost the dial its room. */
		.tuner > h1 {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}

		.instrument:has(.reading) {
			display: grid;
			grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
			grid-template-rows: 1fr auto;
		}

		.reading {
			grid-row: 1 / span 2;
			justify-content: center;
			padding: 0.75rem 1rem;
			border-right: 1px solid var(--border);
		}

		.reading :global(.dial) {
			max-width: 17rem;
		}

		.advice {
			margin-top: 0.375rem;
		}

		.controls {
			justify-content: center;
			padding: 0.75rem 1rem;
		}
	}
</style>
