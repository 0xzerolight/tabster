<script lang="ts">
	import type { ChordShape } from '#lib/player/chord-shapes.js';

	// How to finger a chord, as in a chord book: the strings from the lowest on
	// the left, the nut or the first fret's number on top, a dot for each finger,
	// a bar for one that lies across strings, x and o over the strings. It is
	// drawn in the text's colour, so it follows the theme and print.

	interface Props {
		name: string;
		shape: ChordShape;
	}

	let { name, shape }: Props = $props();

	const STRING = 10;
	const FRET = 13;
	const LEFT = 16;
	const TOP = 14;
	const RIGHT = 8;
	const DOT = 3.75;

	let right = $derived(LEFT + (shape.frets.length - 1) * STRING);
	let bottom = $derived(TOP + shape.rows * FRET);
	const x = (string: number) => LEFT + string * STRING;
	const y = (fret: number) => TOP + (fret - shape.firstFret + 0.5) * FRET;
	let spoken = $derived(shape.frets.map((fret) => (fret < 0 ? 'x' : fret)).join(' '));
</script>

<svg
	role="img"
	aria-label="{name}: {spoken}"
	width={right + RIGHT}
	height={bottom + 2}
	viewBox="0 0 {right + RIGHT} {bottom + 2}"
>
	<g class="grid">
		{#each { length: shape.frets.length }, string (string)}
			<line x1={x(string)} y1={TOP} x2={x(string)} y2={bottom} />
		{/each}
		{#each { length: shape.rows + 1 }, row (row)}
			<line x1={LEFT} y1={TOP + row * FRET} x2={right} y2={TOP + row * FRET} />
		{/each}
	</g>
	{#if shape.firstFret === 1}
		<line class="nut" x1={LEFT - 0.5} y1={TOP} x2={right + 0.5} y2={TOP} />
	{:else}
		<text class="fret" x={LEFT - 7} y={TOP + FRET / 2} text-anchor="end">{shape.firstFret}</text>
	{/if}
	{#each shape.barres as { fret, from, to } (fret)}
		<rect
			x={x(from) - DOT}
			y={y(fret) - DOT}
			width={x(to) - x(from) + 2 * DOT}
			height={2 * DOT}
			rx={DOT}
		/>
	{/each}
	{#each shape.frets as fret, string (string)}
		{#if fret > 0}
			<circle cx={x(string)} cy={y(fret)} r={DOT} />
		{:else if fret === 0}
			<circle class="open" cx={x(string)} cy={TOP - 7} r="2.5" />
		{:else}
			<path class="muted-string" d="M{x(string) - 2.5} {TOP - 9.5}l5 5m0 -5l-5 5" />
		{/if}
	{/each}
</svg>

<style>
	svg {
		display: block;
		fill: currentColor;
	}

	.grid {
		stroke: currentColor;
		opacity: 0.45;
	}

	.nut {
		stroke: currentColor;
		stroke-width: 3;
	}

	.fret {
		font-size: 9px;
		font-weight: 600;
		dominant-baseline: central;
	}

	.open,
	.muted-string {
		fill: none;
		stroke: currentColor;
		stroke-width: 1.2;
	}
</style>
