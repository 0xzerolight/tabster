<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import { createSaver, type Saver } from '#lib/player/persist.js';
	import { listen, microphoneProblem, type Listening } from '#lib/tuner/microphone.js';
	import {
		createSmoother,
		IN_TUNE_CENTS,
		nearestNote,
		nearestString,
		REFERENCE,
		stringNumber,
		tuneText
	} from '#lib/tuner/notes.js';
	import { noteName } from '#lib/music.js';
	import { detectPitch } from '#lib/tuner/pitch.js';
	import {
		initialTuning,
		tabTuningFrom,
		tuningOptions,
		type TabTuning,
		type TunerMode,
		type TunerSettings
	} from '#lib/tuner/settings.js';
	import type { PageProps } from './$types';

	// The tuner: the microphone's pitch as a note and cents off it, against a
	// tuning's strings or the chromatic scale. Opened from a tab, its track's
	// tuning is listed first and chosen.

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
	let saver: Saver<TunerSettings> | null = null;

	let note = $derived(frequency === null ? null : nearestNote(frequency, settings.reference));
	let string = $derived(
		frequency === null || settings.mode !== 'strings'
			? null
			: nearestString(frequency, tuning.notes, settings.reference)
	);
	/** Cents off the target: the nearest string, or in chromatic mode the nearest note. */
	let cents = $derived(string ? string.cents : (note?.cents ?? null));
	let inTune = $derived(cents !== null && Math.abs(cents) <= IN_TUNE_CENTS);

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
			stop();
		};
	});

	function change(patch: Partial<TunerSettings>) {
		Object.assign(settings, patch);
		saver?.save(patch);
	}

	function choose(key: string) {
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
			listening = await listen((frame, sampleRate) => {
				frequency = smoother.push(detectPitch(frame, sampleRate)?.frequency ?? null);
			});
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
	<title>Tuner · tabster</title>
</svelte:head>

<section
	class="tuner"
	aria-label="Tuner"
	data-state={problem ?? phase}
	data-note={note?.name ?? ''}
	data-cents={cents === null ? '' : Math.round(cents)}
	data-string={string ? stringNumber(string.index, tuning.notes.length) : ''}
	data-frequency={frequency === null ? '' : frequency.toFixed(2)}
>
	<h1>Tuner</h1>

	{#if problem === 'insecure'}
		<div class="note" role="note">
			<p>
				The tuner listens through the microphone, and browsers allow the microphone only on a secure
				connection: open tabster over HTTPS, or on this computer at localhost.
			</p>
			<p class="muted">This page was opened over plain http at {page.url.host}.</p>
		</div>
	{:else if problem === 'unsupported'}
		<p class="note" role="note">This browser cannot record from a microphone.</p>
	{:else}
		<div class="settings">
			<div class="segmented" role="group" aria-label="Mode">
				{#each MODES as { mode, label } (mode)}
					<button
						type="button"
						aria-pressed={settings.mode === mode}
						onclick={() => change({ mode })}
					>
						{label}
					</button>
				{/each}
			</div>
			{#if settings.mode === 'strings'}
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

		<div class="display" class:quiet={frequency === null} class:in-tune={inTune}>
			<p class="target" aria-live="polite">
				{#if string}
					<span class="name">{noteName(string.midi)}</span>
					<span class="detail">String {stringNumber(string.index, tuning.notes.length)}</span>
				{:else if note}
					<span class="name">{note.name}</span>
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
			<p class="advice" role="status">
				{#if cents === null}
					{phase === 'listening' ? 'Play a string' : ' '}
				{:else}
					{tuneText(cents)}
				{/if}
			</p>
			<p class="heard muted">
				{#if frequency !== null && note}
					Hearing {note.name}, {frequency.toFixed(1)} Hz
				{:else}
					&nbsp;
				{/if}
			</p>
		</div>

		{#if settings.mode === 'strings'}
			<ol class="strings" aria-label="Strings">
				{#each tuning.notes as midi, index (index)}
					<li aria-current={string?.index === index ? 'true' : undefined}>
						<span class="number">{stringNumber(index, tuning.notes.length)}</span>
						{noteName(midi)}
					</li>
				{/each}
			</ol>
		{/if}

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

<style>
	.tuner {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		max-width: 34rem;
		margin: 0 auto;
		padding: 1rem;
	}

	.note {
		margin: 0;
		padding: 0.75rem 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.note p {
		margin: 0 0 0.4rem;
	}

	.note p:last-child {
		margin: 0;
	}

	.settings {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem var(--gap);
	}

	.settings select {
		flex: 1 1 14rem;
		min-width: 0;
	}

	.segmented {
		display: inline-flex;
	}

	.segmented button {
		border-radius: 0;
	}

	.segmented button:first-child {
		border-radius: var(--radius) 0 0 var(--radius);
	}

	.segmented button:last-child {
		border-radius: 0 var(--radius) var(--radius) 0;
	}

	.segmented button + button {
		margin-left: -1px;
	}

	.reference {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		white-space: nowrap;
	}

	.reference input {
		width: 5rem;
	}

	.display {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 0.5rem;
		padding: 1.25rem 1rem 1rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
	}

	.target {
		display: flex;
		align-items: baseline;
		gap: 0.6rem;
		margin: 0;
	}

	.name {
		font-size: 3.5rem;
		font-weight: 700;
		line-height: 1;
	}

	.detail {
		color: var(--text-2);
	}

	.quiet .name {
		color: var(--text-2);
	}

	.in-tune .name,
	.in-tune .advice {
		color: var(--ok);
	}

	.meter {
		position: relative;
		width: 100%;
		height: 3rem;
		border-bottom: 2px solid var(--border);
	}

	.scale {
		position: absolute;
		inset: auto 0 0.2rem;
		display: flex;
		justify-content: space-between;
		color: var(--text-2);
		font-family: var(--mono);
		font-size: 0.75rem;
	}

	/* The in-tune zone, ±5 cents around the middle. */
	.zone {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 45%;
		width: 10%;
		border-radius: var(--radius) var(--radius) 0 0;
		background: color-mix(in srgb, var(--ok) 18%, transparent);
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
		margin: 0;
		font-size: 1.1rem;
		font-weight: 600;
	}

	.heard {
		margin: 0;
		font-size: 0.9rem;
	}

	.strings {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.4rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.strings li {
		display: flex;
		flex-direction: column;
		align-items: center;
		min-width: 3rem;
		padding: 0.35rem 0.5rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		font-weight: 600;
	}

	.strings li[aria-current='true'] {
		border-color: var(--accent);
		background: var(--accent);
		color: var(--accent-text);
	}

	.number {
		font-size: 0.75rem;
		font-weight: normal;
		opacity: 0.75;
	}

	.actions {
		display: flex;
		justify-content: center;
	}

	.actions button {
		min-width: 10rem;
		padding: 0.6rem 1.2rem;
	}

	.failure {
		margin: 0;
		color: var(--danger);
	}

	/* A phone on its side: the reading beside the settings, strings and button. */
	@media (max-height: 500px) and (min-width: 641px) {
		.tuner {
			display: grid;
			grid-template-columns: 1fr 1fr;
			align-items: start;
			gap: 0.75rem 1rem;
			max-width: 56rem;
			padding: 0.75rem 1rem;
		}

		.tuner > :global(*) {
			grid-column: 2;
		}

		.tuner > h1,
		.tuner > .note {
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
