<script lang="ts" module>
	import { DIAL_CENTS } from '#lib/tuner/needle.js';

	// The dial's drawing, in the units of its view box: an arc of ticks around
	// CENTRE, five cents apart, the scale's ends a little above the horizontal.

	const WIDTH = 320;
	const HEIGHT = 164;
	const CENTRE = { x: WIDTH / 2, y: 152 };
	/** Degrees the needle turns for a cent: the scale's ends are 80° from straight up. */
	const SWEEP = 1.6;
	/** The ticks' outer ends, and the inner ends of a tick every ten cents and of those between. */
	const RIM = 148;
	const LONG = 133;
	const SHORT = 140;
	/** The needle's ends: its tip among the ticks, its foot clear of the name in the middle. */
	const TIP = 143;
	const FOOT = 76;

	/** The point `radius` from the centre, in the direction the needle has at `cents`. */
	function point(cents: number, radius: number): string {
		const angle = (cents * SWEEP * Math.PI) / 180;
		const x = CENTRE.x + radius * Math.sin(angle);
		const y = CENTRE.y - radius * Math.cos(angle);
		return `${x.toFixed(2)} ${y.toFixed(2)}`;
	}

	const TICKS = Array.from({ length: (2 * DIAL_CENTS) / 5 + 1 }, (_, index) => {
		const cents = index * 5 - DIAL_CENTS;
		const long = cents % 10 === 0;
		return { cents, long, d: `M ${point(cents, long ? LONG : SHORT)} L ${point(cents, RIM)}` };
	}).filter((tick) => tick.cents !== 0);

	/** An arc around the centre between two readings. */
	const arc = (from: number, to: number, radius: number) =>
		`M ${point(from, radius)} A ${radius} ${radius} 0 0 1 ${point(to, radius)}`;
</script>

<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { IN_TUNE_CENTS } from '#lib/tuner/notes.js';
	import { glide, needleTarget } from '#lib/tuner/needle.js';

	// The tuner's dial: a needle over an arc of cents, flat to the left and
	// sharp to the right, around the name of the note. The needle glides to
	// each reading and rests at the middle without one.

	interface Props {
		/** Cents off the note; null: no reading. */
		cents: number | null;
		/** The note's name, or what stands for none. */
		name: string;
		/** Whether the reading is not of this moment: nothing is heard, or no longer. */
		faded: boolean;
		inTune: boolean;
	}

	let { cents, name, faded, inTune }: Props = $props();

	let target = $derived(cents === null ? 0 : needleTarget(cents));
	/** Which end of the scale the note is beyond, if it is. */
	let beyond = $derived(
		faded || cents === null || Math.abs(cents) <= DIAL_CENTS ? 0 : Math.sign(cents)
	);
	/** Where the needle is, in cents. */
	let shown = $state(0);
	let request = 0;
	let before = 0;

	function step(now: number) {
		shown = glide(shown, target, now - before);
		before = now;
		request = shown === target ? 0 : requestAnimationFrame(step);
	}

	$effect(() => {
		if (target === untrack(() => shown) || request) return;
		before = performance.now();
		request = requestAnimationFrame(step);
	});

	onMount(() => () => cancelAnimationFrame(request));
</script>

<div class="dial" class:faded class:in-tune={inTune}>
	<div
		role="meter"
		aria-label="Cents off"
		aria-valuemin={-DIAL_CENTS}
		aria-valuemax={DIAL_CENTS}
		aria-valuenow={faded || cents === null
			? 0
			: Math.max(-DIAL_CENTS, Math.min(DIAL_CENTS, Math.round(cents)))}
	>
		<svg viewBox="0 0 {WIDTH} {HEIGHT}" aria-hidden="true">
			<path class="zone" d={arc(-IN_TUNE_CENTS, IN_TUNE_CENTS, (RIM + LONG) / 2)} />
			{#each TICKS as tick (tick.cents)}
				<path class="tick" class:long={tick.long} d={tick.d} />
			{/each}
			<path class="middle" d="M {point(0, LONG - 3)} L {point(0, RIM)}" />
			<text class="side" class:beyond={beyond < 0} x="6" y={HEIGHT - 3}>Flat</text>
			<text class="side" class:beyond={beyond > 0} x={WIDTH - 6} y={HEIGHT - 3} text-anchor="end">
				Sharp
			</text>
			<path
				class="needle"
				d="M {CENTRE.x} {CENTRE.y - TIP} L {CENTRE.x + 3.5} {CENTRE.y - FOOT} L {CENTRE.x -
					3.5} {CENTRE.y - FOOT} Z"
				transform="rotate({(shown * SWEEP).toFixed(2)} {CENTRE.x} {CENTRE.y})"
			/>
		</svg>
	</div>
	<p class="name">{name}</p>
</div>

<style>
	/* Everything in the dial is a share of its width, the name too. */
	.dial {
		container-type: inline-size;
		position: relative;
		width: 100%;
	}

	svg {
		display: block;
		width: 100%;
		overflow: visible;
	}

	path {
		fill: none;
		stroke-linecap: round;
		transition:
			stroke 150ms,
			fill 150ms,
			opacity 150ms;
	}

	.tick {
		stroke: var(--border-strong);
		stroke-width: 1.5;
	}

	.tick.long {
		stroke: var(--text-3);
	}

	/* In tune: the band around the middle, ±5 cents wide. */
	.zone {
		stroke: var(--ok);
		stroke-width: 15;
		stroke-linecap: butt;
		opacity: 0.18;
	}

	.middle {
		stroke: var(--ok);
		stroke-width: 2.5;
	}

	.side {
		fill: var(--text-3);
		font-size: 12px;
		font-weight: 500;
		transition: fill 150ms;
	}

	/* The note is further off than the scale reaches: that side says so. */
	.side.beyond {
		fill: var(--accent);
		font-weight: 700;
	}

	.needle {
		fill: var(--accent);
		stroke: var(--accent);
		stroke-width: 2;
		stroke-linejoin: round;
	}

	.name {
		position: absolute;
		inset: auto 0 2.8cqw;
		color: var(--text);
		font-size: 16cqw;
		font-weight: 700;
		line-height: 1;
		letter-spacing: -0.02em;
		text-align: center;
		transition: color 150ms;
	}

	.faded .needle {
		fill: var(--text-3);
		stroke: var(--text-3);
		opacity: 0.45;
	}

	.faded .name {
		color: var(--text-3);
	}

	.in-tune .zone {
		opacity: 0.45;
	}

	.in-tune .needle {
		fill: var(--ok);
		stroke: var(--ok);
	}

	.in-tune .name {
		color: var(--ok);
	}
</style>
