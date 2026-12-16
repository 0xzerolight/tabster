<script lang="ts">
	import * as alphaTab from '@coderline/alphatab';
	import { onMount, untrack } from 'svelte';
	import { getAppearance } from '#lib/appearance.svelte.js';
	import NotationOverlay from '#lib/components/NotationOverlay.svelte';
	import { narrowEmptyBars } from '#lib/player/empty-bars.js';
	import { watchLabels } from '#lib/player/labels.js';
	import { applyNotation } from '#lib/player/notation.js';
	import { NO_OVERLAY, readOverlay, roomUnder, type Overlay } from '#lib/player/overlay.js';
	import {
		applyLettering,
		applyPaperColours,
		fontReady,
		HIDDEN_ELEMENTS,
		readFontFamily,
		readPaperColours,
		sameColours,
		type PaperColours
	} from '#lib/player/paper.js';
	import { FONT_DIRECTORY, type Rect } from '#lib/player/player.svelte.js';

	// One revision's notation in the comparison: a track drawn as tab, without
	// audio, with its changed bars marked.

	interface Props {
		/** "Revision 3". */
		label: string;
		/** Parsed for this pane alone; drawn as tab. */
		score: alphaTab.model.Score;
		track: number;
		/** Changed bars, 0-based. */
		changed: number[];
	}

	let { label, score, track, changed }: Props = $props();

	const appearance = getAppearance();
	const SCALE = 0.9;
	/** Under each staff, for the rhythm row. */
	const ROOM = roomUnder(true, false);
	let sheet: HTMLDivElement;
	let colours: PaperColours | null = null;

	let element: HTMLDivElement;
	/** Plain, never reactive. */
	let api: alphaTab.AlphaTabApi | null = null;
	let shownTrack = -1;
	let renderCount = $state(0);
	let overlay = $state.raw<Overlay>(NO_OVERLAY);

	function show(index: number) {
		if (!api || index === shownTrack) return;
		shownTrack = index;
		api.renderScore(score, [index]);
	}

	onMount(() => {
		let cleanup = () => {};
		let gone = false;
		applyNotation(score, 'tab');
		narrowEmptyBars(score);
		const family = readFontFamily(sheet);
		// alphaTab measures its text as it starts: the font must be there by then.
		void fontReady(family).then(() => {
			if (gone) return;
			const settings = new alphaTab.Settings();
			settings.fillFromJson({
				core: { fontDirectory: FONT_DIRECTORY, logLevel: alphaTab.LogLevel.Warning },
				notation: {
					rhythmMode: alphaTab.TabRhythmMode.Hidden,
					elements: new Map(HIDDEN_ELEMENTS.map((hidden) => [hidden, false]))
				},
				display: {
					layoutMode: alphaTab.LayoutMode.Page,
					scale: SCALE,
					padding: [12, 10],
					notationStaffPaddingBottom: ROOM,
					lastNotationStaffPaddingBottom: ROOM
				},
				player: { playerMode: alphaTab.PlayerMode.Disabled }
			});
			applyPaperColours(settings.display.resources, (colours = readPaperColours(sheet)));
			applyLettering(settings.display.resources, family);
			const instance = new alphaTab.AlphaTabApi(element, settings);
			const unwatch = watchLabels(element);
			const unsubscribe = instance.postRenderFinished.on(() => {
				renderCount++;
				const lookup = instance.boundsLookup;
				overlay = lookup
					? readOverlay(lookup, { scale: SCALE, room: ROOM, lyrics: null, wordWidth: () => 0 })
					: NO_OVERLAY;
			});
			api = instance;
			show(untrack(() => track));
			cleanup = () => {
				unsubscribe();
				unwatch();
				instance.destroy();
				api = null;
			};
		});
		return () => {
			gone = true;
			cleanup();
		};
	});

	$effect(() => show(track));

	// Redrawn in the theme's colours when it changes (read from the pane's own `data-theme`).
	$effect(() => {
		void appearance.shade;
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
	<div class="paper" data-theme={appearance.shade} bind:this={sheet}>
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
		<NotationOverlay {overlay} scale={SCALE} />
	</div>
</figure>

<style>
	.pane {
		display: flex;
		flex-direction: column;
		min-width: 0;
		margin: 0;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		overflow: hidden;
	}

	figcaption {
		padding: 0.5rem 0.75rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
		font-weight: 600;
	}

	.paper {
		position: relative;
		background: var(--tab-bg);
		color: var(--tab-ink);
	}

	.marks > div {
		position: absolute;
		border-bottom: 3px solid var(--tab-changed-edge);
		background: var(--tab-changed);
	}

	.alphatab :global(.at-selection),
	.alphatab :global(.at-cursor-bar),
	.alphatab :global(.at-cursor-beat) {
		display: none;
	}
</style>
