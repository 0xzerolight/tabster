<script lang="ts">
	import type { Overlay } from '#lib/player/overlay.js';
	import { LYRICS } from '#lib/player/lyrics.js';
	import { RHYTHM, RHYTHM_TEXT } from '#lib/player/rhythm.js';

	// What the page draws over alphaTab's notation: the rhythm row under a tab
	// staff and the song's words (see player/overlay.ts). It lies exactly over
	// the notation and takes no clicks.

	interface Props {
		overlay: Overlay;
		/** The notation's zoom, 1 for 100%. */
		scale: number;
	}

	let { overlay, scale }: Props = $props();
</script>

<svg class="overlay" aria-hidden="true">
	{#if overlay.rhythm}
		{@const row = overlay.rhythm}
		<g class="rhythm" data-beams={row.beams ? 'yes' : 'no'}>
			<path class="stems" d={row.stems} />
			<path class="beams" d={row.beams} stroke-width={RHYTHM.beam * scale} />
			<path class="dots" d={row.dots} />
			{#each row.rests as rest, index (index)}
				<text class="rest" x={rest.x} y={rest.y} font-size={RHYTHM_TEXT.rest * scale}>
					{rest.text}
				</text>
			{/each}
			{#each row.tuplets as tuplet, index (index)}
				<text class="tuplet" x={tuplet.x} y={tuplet.y} font-size={RHYTHM_TEXT.tuplet * scale}>
					{tuplet.text}
				</text>
			{/each}
		</g>
	{/if}
	{#if overlay.lyrics.length}
		<g class="lyrics" font-size={LYRICS.size * scale}>
			{#each overlay.lyrics as word, index (index)}
				<text x={word.x} y={word.y}>{word.text}</text>
			{/each}
		</g>
	{/if}
</svg>

<style>
	.overlay {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
		pointer-events: none;
	}

	.stems,
	.beams {
		fill: none;
		stroke: var(--tab-rhythm);
	}

	.stems {
		stroke-width: 1.2;
	}

	.dots {
		fill: var(--tab-rhythm);
	}

	.rest {
		fill: var(--tab-muted);
		font-family: var(--music-font);
		text-anchor: middle;
	}

	.tuplet {
		fill: var(--tab-muted);
		font-family: var(--font);
		text-anchor: middle;
	}

	.lyrics {
		fill: var(--tab-muted);
		font-family: var(--font);
	}
</style>
