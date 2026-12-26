<script lang="ts">
	import ChordDiagram from '#lib/components/ChordDiagram.svelte';
	import { chordShapes } from '#lib/player/chord-shapes.js';
	import { chordSheet, playedName, sheetDiagrams } from '#lib/player/chord-sheet.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';
	import { CHORDS_CAPO_LIMITS } from '#lib/player/state.js';

	// The chords view (the Chords button): diagrams of the song's chords, then the
	// chords in order over its lyrics, all for a capo (remembered per tab),
	// printable (Print prints this sheet while it is open). It covers the
	// notation, which stays drawn and keeps playing; the bar that plays is marked
	// and kept in view.

	interface Props {
		player: TabPlayer;
		title: string;
		artist: string;
		/** Back to the notation under the sheet. */
		onclose: () => void;
	}

	let { player, title, artist, onclose }: Props = $props();

	const CAPOS = Array.from({ length: CHORDS_CAPO_LIMITS.max + 1 }, (_, fret) => fret);
	let view: HTMLElement;

	let song = $derived.by(() => {
		// Read again after every render (an edit): the score is not reactive.
		void player.status.renderCount;
		const score = player.score;
		return score ? { sheet: chordSheet(score), shapeOf: chordShapes(score) } : null;
	});
	let sheet = $derived(song?.sheet);
	/** The capo's fret: chords are named as the shapes played with it on. Until one is chosen, the file's. */
	let capo = $derived(player.state.chordsCapo ?? sheet?.capo ?? 0);
	let diagrams = $derived(song ? sheetDiagrams(song.sheet, capo, song.shapeOf) : []);

	// The playing bar's line comes to the middle when playback leaves what is
	// shown, unless the reader has scrolled away since Play (as in the notation).
	$effect(() => {
		const bar = player.status.bar;
		if (player.status.playback !== 'playing' || !player.followsScroll) return;
		const item = view.querySelector(`li[data-bar="${bar + 1}"]`);
		if (!item) return;
		const shown = view.getBoundingClientRect();
		const at = item.getBoundingClientRect();
		if (at.top < shown.top || at.bottom > shown.bottom) item.scrollIntoView({ block: 'center' });
	});
</script>

<section
	class="chord-view"
	aria-label="Chords view"
	bind:this={view}
	onwheel={() => player.lookAway()}
	ontouchmove={() => player.lookAway()}
	onpointerdown={(event) => {
		// On its scrollbar, which is past what the view holds.
		if (event.target === view && event.offsetX >= view.clientWidth) player.lookAway();
	}}
>
	<header>
		<div class="title">
			<h2>{title}</h2>
			{#if artist}<p class="muted">{artist}</p>{/if}
		</div>
		<label class="capo">
			<span class="visually-hidden">Capo</span>
			<select
				aria-label="Capo"
				value={capo}
				onchange={(event) => player.setChordsCapo(Number(event.currentTarget.value))}
			>
				{#each CAPOS as fret (fret)}
					<option value={fret}>{fret === 0 ? 'No capo' : `Capo ${fret}`}</option>
				{/each}
			</select>
		</label>
		<button type="button" class="back-to-tab" onclick={onclose}>Back to the tab</button>
		{#if capo > 0}<p class="note">Chord shapes with a capo on fret {capo}</p>{/if}
	</header>
	{#if sheet?.detected}
		<p class="muted note">
			{#if sheet.named}
				The file names some of the chords; the others are detected from the notes.
			{:else}
				Detected from the notes: the file names no chords.
			{/if}
		</p>
	{/if}
	{#if sheet?.empty}
		<p class="muted">No chords: no two notes sound together anywhere in this song.</p>
	{:else if sheet}
		{#if diagrams.length}
			<ul class="diagrams" aria-label="Chord diagrams">
				{#each diagrams as { name, shape } (name)}
					<li>
						<span class="name" aria-hidden="true">{name}</span>
						<ChordDiagram {name} {shape} />
					</li>
				{/each}
			</ul>
		{/if}
		{#each sheet.lines as line, index (index)}
			{@const marked = line.bars.some((bar) => bar.ending || bar.signs.length || bar.jumps.length)}
			{#if line.section}<h3>{line.section}</h3>{/if}
			<ol class="line" class:sung={line.sung}>
				{#each line.bars as bar (bar.bar)}
					<li
						class:playing={player.status.playback !== 'stopped' && player.status.bar === bar.bar}
						data-bar={bar.bar + 1}
					>
						{#if marked}
							<span class="marks">
								<span>{[bar.ending, ...bar.signs].filter(Boolean).join(' ')}</span>
								<span class="jumps">{bar.jumps.join(' ')}</span>
							</span>
						{/if}
						<span class="body">
							{#if bar.repeatStart}
								<span class="repeat start">
									<span class="visually-hidden">Repeat from here</span>
								</span>
							{/if}
							{#each bar.pieces as { chord, words }, at (at)}
								<span class="piece">
									{#if chord}<b class="chord">{playedName(chord, capo)}</b>{:else}<span
											class="chord-row"
										></span>{/if}
									{#each words as text, verse (verse)}
										<span class="lyrics" class:split={text.endsWith('-')}>{text}</span>
									{/each}
								</span>
							{/each}
							{#if bar.plays}
								<span class="repeat end">
									<span class="visually-hidden">Repeat, played {bar.plays} times</span>
									<span class="plays" aria-hidden="true">×{bar.plays}</span>
								</span>
							{/if}
						</span>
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

	.diagrams {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem 1rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.diagrams li {
		display: flex;
		flex-direction: column;
		align-items: center;
		break-inside: avoid;
	}

	.name {
		/* Over the strings, which leave room for a fret's number on their left. */
		padding-left: 0.5rem;
		font-size: var(--size-m);
		font-weight: 650;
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

	/* Endings and signs at the bar's start, jumps at its end, above the chords. */
	.marks {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		min-height: 1lh;
		color: var(--text-2);
		font-size: var(--size-s);
		font-weight: 600;
	}

	.jumps {
		text-align: right;
	}

	.body {
		display: flex;
		flex: 1;
		flex-wrap: wrap;
		gap: 0 0.5rem;
	}

	/* A repeat sign: a thick line with two dots inside, on the bar's line. */
	.repeat {
		display: flex;
		gap: 0.25rem;
		font-size: var(--size-l);
		font-weight: 650;
	}

	.repeat.start {
		margin: 0 0.375rem 0 -0.625rem;
		border-left: 3px solid;
	}

	.repeat.start::after,
	.repeat.end::after {
		content: ':';
		font-weight: 800;
	}

	.repeat.start::after {
		margin-left: 0.1875rem;
	}

	.repeat.end {
		margin: 0 -0.625rem 0 auto;
		border-right: 3px solid;
	}

	.repeat.end::after {
		margin-right: 0.1875rem;
	}

	.plays {
		color: var(--text-2);
		font-size: var(--size-s);
		line-height: calc(var(--size-l) * 1.45);
	}

	/* A chord over the words sung from it on, a row for each verse. */
	.piece {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.chord,
	.chord-row {
		min-height: 1lh;
		padding-right: 0.5rem;
		font-size: var(--size-l);
		font-weight: 650;
	}

	.lyrics {
		min-height: 1lh;
		padding-right: 0.3em;
		color: var(--text-2);
		font-size: var(--size-l);
		overflow-wrap: anywhere;
	}

	/* The rest of the word follows under the next chord. */
	.lyrics.split {
		padding-right: 0;
	}

	/*
	 * A line with words reads as text: each bar as wide as its words, wrapped
	 * between bars where it is too long.
	 */
	.line.sung {
		display: flex;
		flex-wrap: wrap;
		row-gap: 0.5rem;
	}

	.line.sung li {
		min-width: 4rem;
		max-width: 100%;
	}

	.line.sung .body {
		column-gap: 0;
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

		.capo,
		.back-to-tab {
			display: none;
		}

		h3,
		.lyrics,
		.marks,
		.plays,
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
