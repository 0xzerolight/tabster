<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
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
	// target and plays its note, which needs no microphone.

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
	let advice = $derived(
		sounding
			? 'Listen'
			: cents !== null
				? tuneText(cents)
				: phase === 'listening'
					? 'Play a string'
					: ''
	);
	/** The reading in words, and what a screen reader has been told of it. */
	let reading = $derived.by(() => {
		if (cents === null || !note) return advice;
		if (!string) return `${nameOf(note.midi)}, ${advice}`;
		return `${nameOf(string.midi)}, string ${stringNumber(string.index, tuning.notes.length)}, ${advice}`;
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
			announcer.stop();
			tone.close();
		};
	});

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
		held = index;
		sounding = true;
		frequency = null;
		tone.play(frequencyOf(tuning.notes[index], settings.reference));
	}

	function release() {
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
		data-frequency={frequency === null ? '' : frequency.toFixed(2)}
	>
		<h1>Tuner</h1>

		{#if problem === 'insecure'}
			<div class="note" role="note">
				<p>
					The tuner listens through the microphone, and browsers allow the microphone only on a
					secure connection: open Tabster over HTTPS, or on this computer at localhost.
				</p>
				<p class="muted">This page was opened over plain http at {page.url.host}.</p>
			</div>
		{:else if problem === 'unsupported'}
			<p class="note" role="note">This browser cannot record from a microphone.</p>
		{/if}

		<div class="settings">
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

		{#if !problem}
			<div class="display" class:quiet={frequency === null} class:in-tune={inTune}>
				<p class="target">
					{#if target}
						<span class="name">{nameOf(target.midi)}</span>
						<span class="detail">String {stringNumber(target.index, tuning.notes.length)}</span>
					{:else if note}
						<span class="name">{nameOf(note.midi)}</span>
					{:else}
						<span class="name">–</span>
					{/if}
				</p>
				<div
					class="meter"
					role="meter"
					aria-label="Cents off"
					aria-valuemin={-50}
					aria-valuemax={50}
					aria-valuenow={cents === null ? 0 : Math.max(-50, Math.min(50, Math.round(cents)))}
				>
					<span class="scale" aria-hidden="true">
						<span>−50</span><span>0</span><span>+50</span>
					</span>
					<span class="zone" aria-hidden="true"></span>
					{#if cents !== null}
						<span
							class="needle"
							aria-hidden="true"
							style:left="{50 + Math.max(-50, Math.min(50, cents))}%"
						></span>
					{/if}
				</div>
				<p class="advice">{advice}</p>
				<p class="visually-hidden" role="status">{announced}</p>
				<p class="heard muted">
					{#if frequency !== null && note}
						Hearing {nameOf(note.midi)}, {frequency.toFixed(1)} Hz
					{:else}
						&nbsp;
					{/if}
				</p>
			</div>
		{/if}

		{#if mode === 'strings'}
			<ol class="strings" aria-label="Strings">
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
					Click a string to hear its note and tune only that string. Click it again to go back to
					the nearest string.
				{/if}
			</p>
		{/if}

		{#if !problem}
			<div class="actions">
				{#if phase === 'listening'}
					<button type="button" onclick={stop}>Stop</button>
				{:else}
					<button
						type="button"
						class="primary"
						disabled={problem === undefined || phase === 'starting'}
						onclick={start}
					>
						{phase === 'starting' ? 'Starting…' : 'Start tuner'}
					</button>
				{/if}
			</div>
			{#if failure}<p class="failure" role="alert">{failure}</p>{/if}
		{/if}
	</section>
</div>

<style>
	.tuner {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		max-width: 34rem;
	}

	.note {
		display: grid;
		gap: 0.375rem;
		padding: 0.75rem 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
	}

	.settings {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem var(--gap);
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

	.reference input {
		width: 4.5rem;
		color: var(--text);
	}

	.display {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.5rem;
		padding: 1.5rem 1.25rem 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface);
	}

	.target {
		display: flex;
		align-items: baseline;
		gap: 0.625rem;
	}

	.name {
		font-size: var(--size-3xl);
		font-weight: 700;
		line-height: 1;
		letter-spacing: -0.02em;
	}

	.detail {
		color: var(--text-2);
	}

	.quiet .name {
		color: var(--text-3);
	}

	.in-tune .name,
	.in-tune .advice {
		color: var(--ok);
	}

	.meter {
		position: relative;
		width: 100%;
		height: 3.25rem;
		border-bottom: 2px solid var(--border-strong);
		/* A tick every ten cents. */
		background: repeating-linear-gradient(to right, var(--border-strong) 0 1px, transparent 1px 10%)
			bottom left / calc(100% + 1px) 0.5rem no-repeat;
	}

	.scale {
		position: absolute;
		inset: 0 0 auto;
		display: flex;
		justify-content: space-between;
		color: var(--text-3);
		font-size: var(--size-xs);
	}

	/* The in-tune zone, ±5 cents around the middle. */
	.zone {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 45%;
		width: 10%;
		border-radius: var(--radius-s) var(--radius-s) 0 0;
		background: color-mix(in srgb, var(--ok) 16%, transparent);
	}

	.needle {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 3px;
		margin-left: -1.5px;
		border-radius: 2px;
		background: var(--accent);
		transition: left 80ms linear;
	}

	.in-tune .needle {
		background: var(--ok);
	}

	.advice {
		min-height: 1.45em;
		font-size: var(--size-l);
		font-weight: 600;
	}

	.heard {
		font-size: var(--size-s);
	}

	.strings {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.375rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	/* A card's colour behind each string: a held one's tint lets it through. */
	.strings li {
		display: flex;
		border-radius: var(--radius);
		background: var(--surface);
	}

	.strings button {
		flex-direction: column;
		gap: 0;
		min-width: 3rem;
		padding: 0.375rem 0.5rem;
		line-height: inherit;
		font-weight: 600;
	}

	/* The string being read is outlined; a held one is filled as well (app.css). */
	.strings [aria-current='true'] button {
		border-color: var(--accent);
		color: var(--accent);
	}

	.strings button[aria-pressed='true'] {
		border-color: var(--accent);
		color: var(--accent-hover);
	}

	.hint {
		text-align: center;
	}

	.number {
		color: var(--text-3);
		font-size: var(--size-xs);
		font-weight: 500;
	}

	.strings button[aria-pressed='true'] .number {
		color: var(--text-2);
	}

	.actions {
		display: flex;
		justify-content: center;
	}

	.actions button {
		min-width: 10rem;
		min-height: 2.5rem;
	}

	.failure {
		color: var(--danger);
		text-align: center;
	}

	/* On a phone the tuning has a row of its own, under the mode and A4, and reads whole. */
	@media (max-width: 640px) {
		.settings select {
			order: 1;
			flex-basis: 100%;
		}
	}

	/* A phone on its side: the reading (if there is a microphone) beside the settings, strings and button. */
	@media (max-height: 31.25em) and (min-width: 40.0625em) {
		.tuner:has(.display) {
			display: grid;
			grid-template-columns: 1fr 1fr;
			align-items: start;
			gap: 0.75rem 1rem;
			max-width: 56rem;
		}

		.tuner > :global(*) {
			grid-column: 2;
		}

		.tuner > h1 {
			grid-column: 1 / -1;
		}

		.display {
			grid-column: 1;
			grid-row: 2 / span 4;
		}

		.name {
			font-size: 2.75rem;
		}
	}
</style>
