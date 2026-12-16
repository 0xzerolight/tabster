<script lang="ts">
	import Icon from '#lib/components/Icon.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import { drumLegend, staffPosition, type DrumPiece } from '#lib/player/drums.js';
	import { keyLabel } from '#lib/player/keys.js';
	import type { TabPlayer } from '#lib/player/player.svelte.js';

	// Alt+L or the Legend button, while a drum track is shown: which line or
	// space and which note head is which drum, for the pieces the track plays.

	interface Props {
		player: TabPlayer;
		open: boolean;
		ontoggle: () => void;
		onclose: () => void;
	}

	let { player, open, ontoggle, onclose }: Props = $props();

	let pieces = $derived.by((): DrumPiece[] => {
		// Read again after every render: the score is not reactive.
		void player.status.renderCount;
		const track = player.score?.tracks[player.state.track];
		return open && track?.isPercussion ? drumLegend(track) : [];
	});

	/** Staff spacing in pixels: a step (line to space) is half of it. */
	const SPACE = 8;
	const STEP = SPACE / 2;
	const WIDTH = 44;
	/** Pieces further off the staff than this are described without a picture. */
	const DRAWN = { min: -10, max: 18 };

	/** The picture's top and bottom in steps: the staff, the piece, and room around. */
	const extent = (step: number) => ({ top: Math.min(0, step) - 2, bottom: Math.max(8, step) + 2 });

	function ledgers(step: number): number[] {
		const lines: number[] = [];
		for (let line = -2; line >= step; line -= 2) lines.push(line);
		for (let line = 10; line <= step; line += 2) lines.push(line);
		return lines;
	}
</script>

<Popover
	title="Drum legend"
	{open}
	{ontoggle}
	{onclose}
	align="end"
	label="Legend"
	hint={`Drum legend (${keyLabel('legend')})`}
>
	{#snippet button()}
		<Icon name="drum" />
		<span class="bar-label" aria-hidden="true">Legend</span>
	{/snippet}
	{#if pieces.length === 0}
		<p class="muted">This track plays no drums.</p>
	{:else}
		<ul>
			{#each pieces as piece (`${piece.name}|${piece.staffLine}|${piece.noteHead}`)}
				{@const step = piece.staffLine}
				<li>
					{#if step >= DRAWN.min && step <= DRAWN.max}
						{@const { top, bottom } = extent(step)}
						<svg
							width={WIDTH}
							height={(bottom - top) * STEP}
							viewBox={`0 ${top * STEP} ${WIDTH} ${(bottom - top) * STEP}`}
							aria-hidden="true"
						>
							{#each [0, 2, 4, 6, 8] as line (line)}
								<line class="staff" x1="2" x2={WIDTH - 2} y1={line * STEP} y2={line * STEP} />
							{/each}
							{#each ledgers(step) as line (line)}
								<line class="staff" x1="13" x2={WIDTH - 13} y1={line * STEP} y2={line * STEP} />
							{/each}
							<text class="head" x={WIDTH / 2} y={step * STEP} font-size={SPACE * 4}>
								{String.fromCodePoint(piece.noteHead)}
							</text>
						</svg>
					{/if}
					<span class="name">{piece.name}</span>
					<span class="muted where">{staffPosition(step)}</span>
				</li>
			{/each}
		</ul>
	{/if}
</Popover>

<style>
	ul {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		margin: 0;
		padding: 0.25rem 0.5rem;
		list-style: none;
	}

	li {
		display: grid;
		grid-template-columns: 44px auto;
		grid-template-rows: auto auto;
		align-items: center;
		column-gap: 0.6rem;
	}

	svg {
		grid-row: span 2;
		overflow: visible;
	}

	.name,
	.where {
		grid-column: 2;
	}

	.name {
		align-self: end;
		font-weight: 500;
	}

	.where {
		align-self: start;
		font-size: var(--size-s);
	}

	.staff {
		stroke: var(--text-2);
		stroke-width: 1;
	}

	.head {
		fill: var(--text);
		font-family: var(--music-font);
		text-anchor: middle;
	}
</style>
