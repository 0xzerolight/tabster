<script lang="ts">
	import { chordSheet } from '#lib/player/chord-sheet.js';
	import { transposeChord } from '#lib/player/chords.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';

	// The chords view (the Chords button): the song's chords in order over its
	// lyrics, re-named for a capo, printable (Print prints this sheet while it
	// is open). It covers the notation, which stays drawn and keeps playing.

	interface Props {
		player: TabPlayer;
		title: string;
		artist: string;
	}

	let { player, title, artist }: Props = $props();

	/** The capo's fret: chords are named as the shapes played with it on. */
	let capo = $state(0);
	const CAPOS = Array.from({ length: 12 }, (_, fret) => fret);

	let sheet = $derived.by(() => {
		// Read again after every render (an edit): the score is not reactive.
		void player.status.renderCount;
		const score = player.score;
		return score ? chordSheet(score) : null;
	});

	const named = (name: string) => transposeChord(name, -capo);
</script>

<section class="chord-view" aria-label="Chords view">
	<header>
		<div class="title">
			<h2>{title}</h2>
			{#if artist}<p class="muted">{artist}</p>{/if}
		</div>
		<label class="capo">
			<span class="visually-hidden">Capo</span>
			<select aria-label="Capo" bind:value={capo}>
				{#each CAPOS as fret (fret)}
					<option value={fret}>{fret === 0 ? 'No capo' : `Capo ${fret}`}</option>
				{/each}
			</select>
		</label>
		{#if capo > 0}<p class="note">Chord shapes with a capo on fret {capo}</p>{/if}
	</header>
	{#if sheet?.detected && !sheet.empty}
		<p class="muted note">Detected from the notes: the file names no chords.</p>
	{/if}
	{#if sheet?.empty}
		<p class="muted">No chords: no two notes sound together anywhere in this song.</p>
	{:else if sheet}
		{#each sheet.lines as line, index (index)}
			{#if line.section}<h3>{line.section}</h3>{/if}
			<ol class="line">
				{#each line.bars as bar (bar.bar)}
					<li
						class:playing={player.status.playback !== 'stopped' && player.status.bar === bar.bar}
						data-bar={bar.bar + 1}
					>
						<span class="chords">
							{#each bar.chords as name, at (at)}<b class="chord">{named(name)}</b>{/each}
						</span>
						<span class="lyrics">{bar.lyrics}</span>
					</li>
				{/each}
			</ol>
		{/each}
	{/if}
</section>

<style>
	.chord-view {
		position: absolute;
		inset: 0;
		z-index: 5;
		overflow: auto;
		padding: 1.5rem max(1.25rem, calc((100% - 60rem) / 2)) 2.5rem;
		background: var(--tab-bg);
		color: var(--text);
	}

	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem var(--gap);
		margin-bottom: 1rem;
	}

	.title {
		flex: 1 1 12rem;
		min-width: 0;
	}

	h2 {
		font-size: var(--size-xl);
	}

	.note {
		flex-basis: 100%;
		margin-bottom: 0.75rem;
		font-size: var(--size-s);
	}

	header .note {
		margin: 0;
	}

	h3 {
		margin: 1.25rem 0 0.375rem;
		color: var(--text-3);
		font-size: var(--size-xs);
		font-weight: 600;
		letter-spacing: 0.04em;
		text-transform: uppercase;
	}

	.line {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		margin: 0 0 0.5rem;
		padding: 0;
		list-style: none;
	}

	.line li {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
		min-height: 3.25rem;
		padding: 0.25rem 0.625rem;
		border-left: 1px solid var(--tab-line);
	}

	.line li:last-child {
		border-right: 1px solid var(--tab-line);
	}

	.line li.playing {
		background: var(--tab-cursor-bar);
	}

	.chords {
		display: flex;
		flex-wrap: wrap;
		gap: 0 1rem;
		min-height: 1.5rem;
	}

	.chord {
		font-size: var(--size-l);
		font-weight: 650;
	}

	.lyrics {
		color: var(--text-2);
		overflow-wrap: anywhere;
	}

	@media (max-width: 32rem) {
		.line {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.line li:nth-child(2n) {
			border-right: 1px solid var(--tab-line);
		}
	}

	/*
	 * Printed alone, in the print colours whatever the theme: everything else
	 * on the page goes, the boxes around the sheet let it flow from page to page.
	 */
	@media print {
		:global(html:has(.chord-view)),
		:global(body:has(.chord-view)),
		:global(body:has(.chord-view) *:has(.chord-view)) {
			display: block;
			position: static;
			height: auto;
			min-height: 0;
			overflow: visible;
			background: none;
			color-scheme: light;
		}

		:global(body:has(.chord-view) *:not(:has(.chord-view), .chord-view, .chord-view *)) {
			display: none;
		}

		.chord-view {
			position: static;
			overflow: visible;
			padding: 0;
			background: var(--print-bg);
			color: var(--print-ink);
		}

		.capo {
			display: none;
		}

		h3,
		.lyrics,
		.muted {
			color: var(--print-ink);
		}

		.line li,
		.line li:last-child,
		.line li:nth-child(2n) {
			border-color: var(--print-line);
		}

		.line {
			break-inside: avoid;
		}

		h3 {
			break-after: avoid;
		}

		.line li.playing {
			background: none;
		}
	}
</style>
