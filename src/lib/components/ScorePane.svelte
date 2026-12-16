<script lang="ts">
	import * as alphaTab from '@coderline/alphatab';
	import { onMount, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { applyNotation } from '#lib/player/notation.js';
	import {
		applyPaperColours,
		paperClass,
		paperShade,
		readPaperColours,
		sameColours,
		type PaperColours
	} from '#lib/player/paper.js';
	import { FONT_DIRECTORY, type Rect } from '#lib/player/player.svelte.js';
	import type { Paper } from '#lib/player/state.js';

	// One revision's notation in the comparison: a track drawn as tab, without
	// audio, with its changed bars marked.

	interface Props {
		/** "Revision 3". */
		label: string;
		/** Parsed for this pane alone; drawn as tab. */
		score: alphaTab.model.Score;
		track: number;
		/** The player's paper choice: the notation is drawn on the same paper. */
		paper: Paper;
		/** Changed bars, 0-based. */
		changed: number[];
	}

	let { label, score, track, paper, changed }: Props = $props();

	const systemDark = new MediaQuery('(prefers-color-scheme: dark)');
	let shade = $derived(paperShade(paper, systemDark.current));
	let sheet: HTMLDivElement;
	let colours: PaperColours | null = null;

	const HIDDEN = [
		alphaTab.NotationElement.ScoreTitle,
		alphaTab.NotationElement.ScoreSubTitle,
		alphaTab.NotationElement.ScoreArtist,
		alphaTab.NotationElement.ScoreAlbum,
		alphaTab.NotationElement.ScoreWords,
		alphaTab.NotationElement.ScoreMusic,
		alphaTab.NotationElement.ScoreWordsAndMusic,
		alphaTab.NotationElement.ScoreCopyright,
		alphaTab.NotationElement.TrackNames
	];

	let element: HTMLDivElement;
	/** Plain, never reactive. */
	let api: alphaTab.AlphaTabApi | null = null;
	let shownTrack = -1;
	let renderCount = $state(0);

	function show(index: number) {
		if (!api || index === shownTrack) return;
		shownTrack = index;
		api.renderScore(score, [index]);
	}

	onMount(() => {
		applyNotation(score, 'tab');
		const instance = new alphaTab.AlphaTabApi(element, {
			core: { fontDirectory: FONT_DIRECTORY, logLevel: alphaTab.LogLevel.Warning },
			// The page names the tab already: no title block in each pane.
			notation: { elements: new Map(HIDDEN.map((element) => [element, false])) },
			display: {
				layoutMode: alphaTab.LayoutMode.Page,
				scale: 0.9,
				resources: { ...(colours = readPaperColours(sheet)) }
			},
			player: { playerMode: alphaTab.PlayerMode.Disabled }
		});
		const unsubscribe = instance.postRenderFinished.on(() => renderCount++);
		api = instance;
		show(track);
		return () => {
			unsubscribe();
			instance.destroy();
			api = null;
		};
	});

	$effect(() => show(track));

	// Redrawn in the paper's colours when the system switches between light and dark.
	$effect(() => {
		void shade;
		untrack(() => {
			const next = readPaperColours(sheet);
			if (!api || sameColours(next, colours)) return;
			colours = next;
			applyPaperColours(api.settings.display.resources, next);
			api.updateSettings();
			api.render();
		});
	});

	/** Where the changed bars are, from alphaTab's last layout. */
	let marks = $derived.by((): Rect[] => {
		if (renderCount === 0 || !api?.boundsLookup) return [];
		const lookup = api.boundsLookup;
		return changed.flatMap((bar) => {
			const bounds = lookup.findMasterBarByIndex(bar)?.lineAlignedBounds;
			return bounds ? [{ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }] : [];
		});
	});
</script>

<figure
	class="pane"
	aria-label={label}
	data-render-count={renderCount}
	data-changed-bars={changed.map((bar) => bar + 1).join(' ')}
>
	<figcaption>{label}</figcaption>
	<div class={['paper', paperClass(shade)]} bind:this={sheet}>
		<div class="marks" aria-hidden="true">
			{#each marks as rect, index (index)}
				<div
					class="changed"
					style:left="{rect.x}px"
					style:top="{rect.y}px"
					style:width="{rect.w}px"
					style:height="{rect.h}px"
				></div>
			{/each}
		</div>
		<div class="alphatab" bind:this={element}></div>
	</div>
</figure>

<style>
	.pane {
		display: flex;
		flex-direction: column;
		min-width: 0;
		margin: 0;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		overflow: hidden;
	}

	figcaption {
		padding: 0.4rem 0.75rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
		font-weight: 600;
		font-size: 0.9rem;
	}

	.paper {
		position: relative;
		background: var(--paper);
		color: var(--paper-ink);
	}

	.marks > div {
		position: absolute;
		border-bottom: 3px solid var(--paper-changed-edge);
		background: var(--paper-changed);
	}

	.alphatab :global(.at-selection),
	.alphatab :global(.at-cursor-bar),
	.alphatab :global(.at-cursor-beat) {
		display: none;
	}
</style>
