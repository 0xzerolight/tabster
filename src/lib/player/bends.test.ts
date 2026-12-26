import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { CONTROLLERS } from './banks';
import {
	BEND_CENTRE,
	SEMITONE,
	VIBRATO,
	VIBRATO_AROUND,
	VIBRATO_DELAY,
	VIBRATO_SPREAD
} from './bends';
import { BEND, FRET, readDecibels, slideSeconds, UNEVEN } from './moves';
import { bendsOn, pitchesAt, Q, rewrittenMidi } from './testing';

/** Ticks in a second at the tests' tempo, 120. */
const SECOND = 2 * Q;
/** Ticks in half the time a corner of a bend is rounded over. */
const HALF_CORNER = 0.015 * SECOND;

// The G string: fret 5 is C4 (60), 7 is D4 (62), 9 is E4 (64), 12 is G4 (67).

describe('rewriteMidi: legato slides', () => {
	it('reads alphaTab’s bend scale: a full bend is two semitones', () => {
		const midi = rewrittenMidi(30, ':4 7.3{b (0 4)} r r r |');
		const values = bendsOn(midi, 1, 62).map((event) => event.value);
		expect(Math.max(...values)).toBe(BEND_CENTRE + 2 * SEMITONE);
	});

	it('plays every note of a chain of legato slides', () => {
		const midi = rewrittenMidi(30, ':4 5.3{sl} 7.3{sl} 9.3{sl} 12.3 |');
		const middles = [0, 1, 2, 3].map((beat) => pitchesAt(midi, beat * Q + Q / 4));
		expect(middles).toEqual([[60], [62], [64], [67]]);
	});

	it('leaves no bend on a target’s key, which no note plays', () => {
		const midi = rewrittenMidi(30, ':4 5.3{sl} 7.3{sl} 9.3{sl} 12.3 |');
		expect([...bendsOn(midi, 0, 62), ...bendsOn(midi, 0, 64)]).toEqual([]);
	});

	it('carries a chain across a bar line, in each pass of a repeat', () => {
		const midi = rewrittenMidi(30, '\\ro :2 r 5.3{sl} | \\rc 2 :2 7.3{sl} 9.3 |');
		const pass = (start: number) => [
			pitchesAt(midi, start + 2 * Q + Q / 4),
			pitchesAt(midi, start + 4 * Q + Q / 2),
			pitchesAt(midi, start + 6 * Q + Q / 2)
		];
		expect(pass(0)).toEqual([[60], [62], [64]]);
		expect(pass(8 * Q)).toEqual([[60], [62], [64]]);
	});

	it('bends the sounding note when the target is bent, whichever channel alphaTab chose', () => {
		// alphaTab puts the bent target on the track's second channel, the note it slides from on the first.
		const midi = rewrittenMidi(30, ':4 5.3{sl} 7.3{b (0 4)} 0.1 0.1 |');
		expect(bendsOn(midi, 1, 62)).toEqual([]);
		expect(pitchesAt(midi, Q + Q / 8)[0]).toBeLessThan(62.5);
		expect(pitchesAt(midi, 2 * Q - 1)[0]).toBeGreaterThan(63.8);
	});

	it('plays a target’s vibrato on the sounding note', () => {
		const midi = rewrittenMidi(30, ':4 5.3{sl} 7.3{v} r r |');
		const during = Array.from({ length: 24 }, (_, i) => pitchesAt(midi, Q + (i * Q) / 24)[0]);
		expect(Math.min(...during)).toBe(62);
		expect(Math.max(...during)).toBeGreaterThan(62.4);
	});

	it('leaves the bends of a note of the same key that follows the target alone', () => {
		// The next note slides in from three semitones above: its first bends share the target's last tick.
		const midi = rewrittenMidi(30, ':4 5.3{sl} 7.3{v} 7.3{sia} r |');
		expect(pitchesAt(midi, 2 * Q)).toEqual([65]);
		expect(pitchesAt(midi, 3 * Q - 1)).toEqual([62]);
	});

	it('keeps notes reached by a shift slide or a tie as alphaTab plays them', () => {
		const shift = rewrittenMidi(30, ':4 5.3{ss} 7.3 r r |');
		expect([pitchesAt(shift, Q / 4), pitchesAt(shift, Q + Q / 4)]).toEqual([[60], [62]]);
		const tied = rewrittenMidi(30, ':4 5.3 -.3 r r |');
		expect(pitchesAt(tied, Q + Q / 2)).toEqual([60]);
	});
});

/** A note's pitch from one tick to another, sampled every few ticks. */
const pitchCurve = (midi: ReturnType<typeof rewrittenMidi>, from: number, to: number) => {
	const curve: number[] = [];
	for (let tick = from; tick < to; tick += 4) curve.push(pitchesAt(midi, tick)[0]);
	return curve;
};

/** The ticks at which a vibrato around a note rises through a fifth of a semitone above it. */
function rises(curve: number[], note: number): number[] {
	const ticks: number[] = [];
	for (let i = 1; i < curve.length; i++) {
		if (curve[i - 1] < note + 0.2 && curve[i] >= note + 0.2) ticks.push(i * 4);
	}
	return ticks;
}

/** Cycles per second of a vibrato around a note, once it is as deep as it gets. */
function hertz(curve: number[], note: number, ticksPerSecond: number): number {
	const ticks = rises(curve, note).slice(1);
	return (ticks.length - 1) / ((ticks[ticks.length - 1] - ticks[0]) / ticksPerSecond);
}

/** The bounds a vibrato's number may lie between: the spread either way, and the hundredth a pitch is read to. */
const within = (value: number, share: number) => [
	value * (1 - share) - 0.01,
	value * (1 + share) + 0.01
];

describe('rewriteMidi: vibrato', () => {
	it('shakes at the same rate whatever the tempo', () => {
		const [low, high] = within(VIBRATO.slight.hertz, VIBRATO_SPREAD.hertz);
		const rates = [60, 180].map((tempo) => {
			const midi = rewrittenMidi(30, ':1 7.3{v} |', { tempo });
			return hertz(pitchCurve(midi, 0, 4 * Q - 8), 62, (tempo * Q) / 60);
		});
		for (const rate of rates) {
			// Each shake is a little longer or shorter than the last.
			expect(rate).toBeGreaterThan(low * 0.94);
			expect(rate).toBeLessThan(high * 1.06);
		}
		expect(Math.abs(rates[0] - rates[1])).toBeLessThan(0.5);
	});

	it('bends only up from the note: about half a semitone, a semitone when wide', () => {
		const midi = rewrittenMidi(30, ':1 7.3{v} | 7.3{vw} |');
		for (const [bar, { semitones }] of [VIBRATO.slight, VIBRATO.wide].entries()) {
			const curve = pitchCurve(midi, bar * 4 * Q, (bar + 1) * 4 * Q - 8);
			const [least, most] = within(semitones, VIBRATO_SPREAD.semitones + UNEVEN.depth);
			expect(Math.min(...curve)).toBe(62);
			expect(Math.max(...curve) - 62).toBeGreaterThanOrEqual(least);
			expect(Math.max(...curve) - 62).toBeLessThanOrEqual(most);
		}
	});

	it('shakes around the note of a voice, a bow and a wind, and less far than a string’s', () => {
		const swing = (program: number) => {
			const curve = pitchCurve(rewrittenMidi(program, ':1 7.3{v} |'), 0, 4 * Q - 8);
			return [62 - Math.min(...curve), Math.max(...curve) - 62];
		};
		for (const [program, kind] of [
			[40, VIBRATO_AROUND.bowed],
			[52, VIBRATO_AROUND.voice],
			[73, VIBRATO_AROUND.wind],
			[80, VIBRATO_AROUND.other]
		] as const) {
			const [under, over] = swing(program);
			const [least, most] = within(
				kind.slight.semitones / 2,
				VIBRATO_SPREAD.semitones + UNEVEN.depth
			);
			expect(under).toBeGreaterThanOrEqual(least);
			expect(over).toBeLessThanOrEqual(most);
			expect(Math.abs(under - over)).toBeLessThanOrEqual(0.06);
			expect(over).toBeLessThan(VIBRATO.slight.semitones);
		}
		// A bass and a harp are strings a finger bends: up only.
		expect(swing(33)[0]).toBe(0);
		expect(swing(46)[0]).toBe(0);
	});

	it('starts once the note stands: after a moment, a third into a short note', () => {
		const long = rewrittenMidi(30, ':1 7.3{v} |');
		const delay = VIBRATO_DELAY * SECOND;
		expect(new Set(pitchCurve(long, 0, delay))).toEqual(new Set([62]));
		expect(Math.max(...pitchCurve(long, delay, delay + SECOND / 4))).toBeGreaterThan(62.15);
		const short = rewrittenMidi(30, ':4 7.3{v} r r r |');
		expect(new Set(pitchCurve(short, 0, Q / 3))).toEqual(new Set([62]));
		expect(Math.max(...pitchCurve(short, Q / 3, Q - 8))).toBeGreaterThan(62.15);
	});

	it('is no machine’s: each shake is a little deeper or longer than the last', () => {
		const curve = pitchCurve(rewrittenMidi(30, ':1 7.3{v} |'), 0, 4 * Q - 8);
		const starts = rises(curve, 62);
		const peaks = starts
			.slice(1)
			.map((start, i) => Math.max(...curve.slice(starts[i] / 4, start / 4)) - 62);
		const lengths = starts.slice(2).map((start, i) => start - starts[i + 1]);
		for (const values of [peaks.slice(1), lengths]) {
			const [least, most] = [Math.min(...values), Math.max(...values)];
			expect(most / least).toBeGreaterThan(1.05);
			expect(most / least).toBeLessThan(1.5);
		}
	});

	it('gives each note its own shake, the same on every play', () => {
		const tab = ':2 7.3{v} 7.3{v} | 7.3{v} 7.3{v} |';
		const midi = rewrittenMidi(30, tab);
		const shakes = [0, 1, 2, 3].map((note) => {
			const curve = pitchCurve(midi, note * 2 * Q, (note + 1) * 2 * Q - 8);
			return `${hertz(curve, 62, SECOND).toFixed(2)} Hz, ${Math.max(...curve)}`;
		});
		expect(new Set(shakes).size).toBeGreaterThan(2);
		const again = rewrittenMidi(30, tab);
		expect(pitchCurve(again, 0, 8 * Q)).toEqual(pitchCurve(midi, 0, 8 * Q));
	});

	it('shakes on through a tie over a bar line, without a gap or a new start', () => {
		const midi = rewrittenMidi(30, ':1 7.3{v} | :2 -.3 r |');
		const curve = pitchCurve(midi, 0, 6 * Q - 8);
		expect(Math.min(...curve)).toBe(62);
		const starts = rises(curve, 62);
		const cycles = starts.slice(1).map((tick, i) => tick - starts[i]);
		expect(starts[starts.length - 1]).toBeGreaterThan(5 * Q);
		expect(Math.max(...cycles)).toBeLessThan(1.5 * Math.min(...cycles));
	});

	it('starts at once on a tied note when the note before it did not shake', () => {
		const midi = rewrittenMidi(30, ':2 7.3 -.3{v} |');
		expect(new Set(pitchCurve(midi, 0, 2 * Q))).toEqual(new Set([62]));
		expect(Math.max(...pitchCurve(midi, 2 * Q, 2 * Q + SECOND / 8))).toBeGreaterThan(62.1);
	});

	it('shakes a bent string under its bent pitch, which it lets go of and comes back to', () => {
		for (const tab of [':4 7.3{b (0 4)} -.3{v} r r |', ':2 7.3{be (0 0 15 4) v} r |']) {
			const held = pitchCurve(rewrittenMidi(30, tab), Q, 2 * Q - 8);
			expect(Math.max(...held), tab).toBe(64);
			expect(Math.min(...held), tab).toBeLessThan(63.7);
			expect(Math.min(...held), tab).toBeGreaterThan(63.2);
		}
	});
});

/** Every bend of a tab's MIDI, in cents from the unbent pitch: the notes' own, or the whammy bar's. */
function bendsIn(midi: ReturnType<typeof rewrittenMidi>, wheel = false) {
	const bends: { tick: number; cents: number }[] = [];
	for (const event of midi.events) {
		const tick = event.tick - midi.tickShift;
		if (!wheel && event instanceof alphaTab.midi.NoteBendEvent) {
			bends.push({ tick, cents: ((event.value - BEND_CENTRE) / SEMITONE) * 100 });
		} else if (wheel && event instanceof alphaTab.midi.PitchBendEvent) {
			bends.push({ tick, cents: ((event.value - 8192) / 512) * 100 });
		}
	}
	return bends;
}

/** The largest step, in cents, and the least time, in ticks, between two bends that follow each other. */
function steps(bends: { tick: number; cents: number }[]) {
	let largest = 0;
	let closest = Infinity;
	for (let i = 1; i < bends.length; i++) {
		if (bends[i].tick === bends[i - 1].tick) continue;
		largest = Math.max(largest, Math.abs(bends[i].cents - bends[i - 1].cents));
		closest = Math.min(closest, bends[i].tick - bends[i - 1].tick);
	}
	return { largest, closest };
}

describe('rewriteMidi: smooth bends', () => {
	it('moves a bend in steps too small to hear, no closer than the synthesizer can follow', () => {
		// A whole tone over an eighth of a second: alphaTab writes twelve steps of a sixth of a semitone.
		const tab = ':4 7.3{be (0 0 15 4)} r r r |';
		expect(steps(bendsIn(rewrittenMidi(30, tab, { sounds: null }))).largest).toBeGreaterThan(16);
		const { largest, closest } = steps(bendsIn(rewrittenMidi(30, tab)));
		expect(largest).toBeLessThanOrEqual(4);
		expect(closest).toBeGreaterThanOrEqual(0.0015 * SECOND);
	});

	it('bends a long note in the time a hand takes, and holds it there', () => {
		const midi = rewrittenMidi(30, ':1 7.3{b (0 4)} |');
		const takes = BEND * Math.SQRT2 * SECOND;
		expect(pitchesAt(midi, takes / 2)[0]).toBeCloseTo(63, 1);
		expect(pitchesAt(midi, takes + HALF_CORNER + 1)).toEqual([64]);
		// A release comes in the middle of the time it is written over.
		const release = rewrittenMidi(30, ':1 7.3{be (0 4 60 0)} |');
		expect(pitchesAt(release, 2 * Q - takes / 2 - HALF_CORNER - 1)).toEqual([64]);
		expect(pitchesAt(release, 2 * Q)[0]).toBeCloseTo(63, 1);
		expect(pitchesAt(release, 2 * Q + takes / 2 + HALF_CORNER + 1)).toEqual([62]);
		// A curve drawn point by point stays as drawn.
		const drawn = rewrittenMidi(30, ':1 7.3{be (0 0 20 1 40 2 60 6)} |');
		expect(pitchesAt(drawn, 2 * Q)[0]).toBeCloseTo(62.75, 1);
	});

	it('starts and ends a bend where alphaTab does', () => {
		for (const tab of [
			':4 7.3{be (0 0 15 4)} r r r |',
			':2 7.3{be (0 0 10 4 20 4 30 0)} r |',
			':16 7.3{be (0 0 60 2)} r :8 r :4 r r r |'
		]) {
			const raw = bendsIn(rewrittenMidi(30, tab, { sounds: null }));
			const smooth = bendsIn(rewrittenMidi(30, tab));
			const [last, was] = [smooth[smooth.length - 1], raw[raw.length - 1]];
			expect(smooth[0]).toEqual(raw[0]);
			expect(last.cents).toBe(was.cents);
			// Half a corner later at most, where the bend arrives and holds.
			expect(last.tick - was.tick).toBeLessThanOrEqual(HALF_CORNER + 1);
			const top = (bends: typeof raw) => Math.max(...bends.map((bend) => bend.cents));
			expect(top(smooth)).toBe(top(raw));
		}
	});

	it('rounds the corner where a bend arrives', () => {
		const midi = rewrittenMidi(30, ':4 7.3{be (0 0 15 4)} r r r |');
		// alphaTab's line is at the full bend from a quarter of the note on.
		expect(pitchesAt(midi, Q / 4)[0]).toBeGreaterThan(63.9);
		expect(pitchesAt(midi, Q / 4)[0]).toBeLessThan(63.98);
		expect(pitchesAt(midi, Q / 4 + HALF_CORNER + 1)).toEqual([64]);
	});

	it('keeps a note that starts bent on its bent pitch from its first moment', () => {
		const midi = rewrittenMidi(
			30,
			':4 7.3{be (0 0 15 4)} 7.3{be (0 4 60 0)} 7.3{be (0 4 60 4)} r |'
		);
		expect(pitchesAt(midi, Q - 2)).toEqual([64]);
		expect([pitchesAt(midi, Q), pitchesAt(midi, Q + 1)]).toEqual([[64], [64]]);
		// The release comes all the way down, and the next note starts bent again.
		expect(pitchesAt(midi, 2 * Q - 2)[0]).toBeLessThan(62.03);
		expect([pitchesAt(midi, 2 * Q), pitchesAt(midi, 3 * Q - 2)]).toEqual([[64], [64]]);
	});

	it('does not glide between two notes: a held bend stays up until its note ends', () => {
		// The bend is done a quarter into each short note; the next note starts unbent a moment later.
		const midi = rewrittenMidi(30, ':16 7.3{be (0 0 15 4)} 7.3{be (0 0 15 4)} r r :4 r r r |');
		expect(pitchesAt(midi, Q / 4 - 1)).toEqual([64]);
		expect(pitchesAt(midi, Q / 4)).toEqual([62]);
		const rest = bendsIn(midi).filter((bend) => bend.tick > Q / 2);
		expect(rest).toEqual([]);
	});

	it('smooths a whammy bar’s dip', () => {
		const tab = ':2 7.3{tbe (0 0 15 -4 30 0)} r |';
		expect(steps(bendsIn(rewrittenMidi(30, tab, { sounds: null }), true)).largest).toBeGreaterThan(
			16
		);
		const bends = bendsIn(rewrittenMidi(30, tab), true);
		expect(steps(bends).largest).toBeLessThanOrEqual(3.01);
		const lowest = Math.min(...bends.map((bend) => bend.cents));
		expect(lowest).toBeLessThan(-190);
		expect(lowest).toBeGreaterThanOrEqual(-200);
		expect(bends[bends.length - 1].cents).toBe(0);
	});
});

// `tbe` counts in quarter tones: -12 dives six semitones.
describe('rewriteMidi: whammy bar', () => {
	/** The pitches just after a tick, and just before another. */
	const between = (midi: ReturnType<typeof rewrittenMidi>, from: number, to: number) => [
		pitchesAt(midi, from),
		pitchesAt(midi, to - 4)
	];

	it('dives, and plays the bent notes after the dive in tune', () => {
		const midi = rewrittenMidi(
			30,
			':4 5.3{tbe (0 0 60 -12)} 7.3{b (0 4)} 9.3 7.3{be (0 4 60 4)} |'
		);
		expect(pitchesAt(midi, Q - 4)[0]).toBeCloseTo(54, 0);
		expect(between(midi, Q, 2 * Q)).toEqual([[62], [expect.closeTo(64, 1)]]);
		expect(between(midi, 2 * Q, 3 * Q)).toEqual([[64], [64]]);
		expect(between(midi, 3 * Q, 4 * Q)).toEqual([[64], [64]]);
	});

	it('plays the notes after a dive in tune in every pass of a repeat', () => {
		const midi = rewrittenMidi(30, '\\ro \\rc 2 :2 7.3{b (0 4)} 5.3{tbe (0 0 60 -12)} |');
		expect(pitchesAt(midi, 0)).toEqual([62]);
		expect(pitchesAt(midi, 4 * Q)).toEqual([62]);
		expect(pitchesAt(midi, 6 * Q - 4)[0]).toBeCloseTo(64, 1);
	});

	it('starts a note a tie carries into another dive in tune', () => {
		const midi = rewrittenMidi(30, ':4 5.3{tbe (0 0 60 -12)} 7.3 -.3{tbe (0 0 60 -8)} 5.3{v} |');
		expect(between(midi, Q, 2 * Q)).toEqual([[62], [62]]);
		expect(pitchesAt(midi, 3 * Q - 4)[0]).toBeCloseTo(58, 0);
	});

	it('holds the pitch a dive reached through the notes tied to it', () => {
		const midi = rewrittenMidi(30, ':4 5.3{tbe (0 0 60 -12)} -.3 7.3{b (0 4)} r |');
		expect(between(midi, Q + Q / 8, 2 * Q)).toEqual([[54], [54]]);
		expect(pitchesAt(midi, 2 * Q)).toEqual([62]);
	});

	it('starts a dive that begins later in its beat from the note’s own pitch', () => {
		const midi = rewrittenMidi(30, ':2 5.3{tbe (0 0 60 -12)} r | :2 7.3{tbe (30 0 60 -8)} r |');
		expect(between(midi, 4 * Q, 5 * Q)).toEqual([[62], [62]]);
		expect(pitchesAt(midi, 6 * Q - 4)[0]).toBeCloseTo(58, 0);
	});

	it('leaves a dive alone when another voice’s note starts during it', () => {
		const midi = rewrittenMidi(
			30,
			`\\voice :1 5.3{tbe (0 0 60 -12)} |
\\voice :2 r 7.2{b (0 4)} |`
		);
		const dive = [Q, 2 * Q - 4, 2 * Q, 3 * Q, 4 * Q - 4].map((tick) => pitchesAt(midi, tick)[0]);
		// To alphaTab's own step, a sixth of a semitone: the dive's line starts anew with the note.
		[58.5, 57, 57, 55.5, 54].forEach((pitch, i) => {
			expect(Math.abs(dive[i] - pitch)).toBeLessThan(0.18);
		});
	});

	it('plays the notes after a dive in tune when another voice ends it at their start', () => {
		for (const [first, second] of [
			[':2 5.3{tbe (0 0 60 -12)} r |', ':2 r 5.2{b (0 4)} |'],
			[':2 r 5.2{b (0 4)} |', ':2 5.3{tbe (0 0 60 -12)} r |']
		]) {
			const midi = rewrittenMidi(30, `\\voice ${first}\n\\voice ${second}`);
			expect(pitchesAt(midi, 2 * Q)).toEqual([64]);
			expect(pitchesAt(midi, 4 * Q - 4)[0]).toBeCloseTo(66, 1);
		}
	});

	it('comes back to the pitch from a dive on the note before, tied or struck', () => {
		for (const [second, pitch] of [
			['-.3', 60],
			['7.3', 62]
		] as const) {
			const midi = rewrittenMidi(
				30,
				`:2 5.3{tbe (0 0 60 -8)} ${second}{tbe (0 -8 60 0)} | 5.3 7.3{b (0 4)} |`
			);
			expect(pitchesAt(midi, 0)).toEqual([60]);
			// To alphaTab's last step before a tie, a sixth of a semitone.
			expect(Math.abs(pitchesAt(midi, 2 * Q - 4)[0] - 56)).toBeLessThan(0.18);
			expect(pitchesAt(midi, 2 * Q)[0]).toBeCloseTo(pitch - 4, 1);
			expect(pitchesAt(midi, 3 * Q)[0]).toBeCloseTo(pitch - 2, 1);
			expect(Math.abs(pitchesAt(midi, 4 * Q - 4)[0] - pitch)).toBeLessThan(0.18);
			expect([pitchesAt(midi, 4 * Q), pitchesAt(midi, 6 * Q)]).toEqual([[60], [62]]);
		}
	});

	it('starts a note with the bar already pushed or pulled as far off as written', () => {
		const midi = rewrittenMidi(30, ':2 5.3{tbe (0 -4 60 0)} 7.3{tbe (0 4 60 4)} |');
		expect(pitchesAt(midi, 0)).toEqual([58]);
		expect(pitchesAt(midi, Q)[0]).toBeCloseTo(59, 1);
		expect(pitchesAt(midi, 2 * Q - 4)[0]).toBeCloseTo(60, 1);
		expect(between(midi, 2 * Q, 4 * Q)).toEqual([[64], [64]]);
	});

	it('bends every note of a chord as far as the bar goes', () => {
		const midi = rewrittenMidi(30, ':2 (5.3 5.4){tbe (0 0 60 -8)} (-.3 -.4){tbe (0 -8 60 0)} |');
		expect(pitchesAt(midi, 0)).toEqual([55, 60]);
		const middle = pitchesAt(midi, 3 * Q);
		expect(middle).toEqual([expect.closeTo(53, 1), expect.closeTo(58, 1)]);
		const [low, high] = pitchesAt(midi, 4 * Q - 4);
		expect(Math.max(Math.abs(low - 55), Math.abs(high - 60))).toBeLessThan(0.18);
	});

	it('comes back from a dive on a slide’s target to the target’s pitch', () => {
		const midi = rewrittenMidi(30, ':4 5.3{sl} 7.3{tbe (0 0 60 -8)} -.3{tbe (0 -8 60 0)} -.3 |');
		expect(Math.abs(pitchesAt(midi, 2 * Q)[0] - 58)).toBeLessThan(0.1);
		expect(between(midi, 3 * Q + Q / 8, 4 * Q)).toEqual([[62], [62]]);
	});

	it('plays a bend as it does without a bar move beside it', () => {
		const alone = rewrittenMidi(30, ':2 r 7.3{b (0 4)} |');
		const after = rewrittenMidi(30, ':2 5.3{tbe (0 0 60 -8)} 7.3{b (0 4)} |');
		expect(pitchCurve(after, 2 * Q, 4 * Q)).toEqual(pitchCurve(alone, 2 * Q, 4 * Q));
	});

	it('dives on the note a legato slide leads to', () => {
		const midi = rewrittenMidi(30, ':2 5.3{sl} 7.3{tbe (0 0 60 -8)} | 5.3{sl} 7.3 |');
		expect(pitchesAt(midi, Q)).toEqual([60]);
		const dive = [2 * Q, 3 * Q, 4 * Q - 4].map((tick) => pitchesAt(midi, tick)[0]);
		[62, 60, 58].forEach((pitch, i) => expect(Math.abs(dive[i] - pitch)).toBeLessThan(0.06));
		// The slide after it, without a dive, starts and arrives in tune.
		expect(pitchesAt(midi, 5 * Q)).toEqual([60]);
		expect(between(midi, 6 * Q, 8 * Q)).toEqual([[62], [62]]);
	});

	it('holds a bend through the tie to a dive', () => {
		const midi = rewrittenMidi(30, ':2 5.3{b (0 4)} -.3{tbe (0 0 60 -8)} |');
		const curve = pitchCurve(midi, 2 * Q - Q / 16, 2 * Q + Q / 16);
		expect(Math.min(...curve)).toBeGreaterThan(61.8);
		expect(Math.max(...curve)).toBe(62);
		const shaken = rewrittenMidi(30, ':4 5.3{b (0 4)} -.3{v} -.3{tbe (0 0 60 -8)} r |');
		expect(Math.min(...pitchCurve(shaken, Q, 2 * Q + 8))).toBeGreaterThan(61.5);
		const pushed = rewrittenMidi(30, ':4 5.3{b (0 4)} -.3{v} -.3{tbe (0 -4 60 0)} r |');
		expect(pitchesAt(pushed, 2 * Q)[0]).toBeCloseTo(60, 1);
		expect(pitchesAt(pushed, 3 * Q - 4)[0]).toBeCloseTo(62, 0);
	});

	it('holds a bend through the tie to a dive on every string of a chord', () => {
		const midi = rewrittenMidi(30, ':2 (5.3{b (0 4)} 5.4{b (0 4)}) (-.3 -.4){tbe (0 0 60 -8)} |');
		for (const [low, high] of [2 * Q - 8, 2 * Q, 2 * Q + 8].map((tick) => pitchesAt(midi, tick))) {
			expect([low, high]).toEqual([expect.closeTo(57, 0), expect.closeTo(62, 0)]);
			expect(Math.min(low - 55, high - 60)).toBeGreaterThan(1.8);
		}
	});

	it('dives, then slides on and arrives with the next note, at its pitch', () => {
		for (const [tab, depth, pitch] of [
			[':2 5.3{tbe (0 0 60 -8) sl} 7.3 |', 56, 62],
			[':2 7.3{tbe (0 0 60 -8) sl} 5.3 |', 58, 60],
			[':2 5.3{tbe (0 0 30 -8 60 -8) sl} 7.3 |', 56, 62],
			[':4 5.3{tbe (0 0 60 -8)} -.3{sl} 7.3 -.3 |', 56, 62],
			[':16 r r r r r r r 5.3{tbe (0 0 60 -8) sl} :2 7.3 |', 56, 62]
		] as const) {
			const midi = rewrittenMidi(30, tab);
			expect(Math.min(...pitchCurve(midi, 2 * Q - Q / 4, 2 * Q)), tab).toBeCloseTo(depth, 1);
			expect(between(midi, 2 * Q, 4 * Q), tab).toEqual([[pitch], [pitch]]);
		}
	});

	it('slides out of a dip that has come back as out of any note', () => {
		const dip = rewrittenMidi(30, ':2 5.3{tbe (0 0 15 -4 30 0) sl} 7.3 |');
		const plain = rewrittenMidi(30, ':2 5.3{sl} 7.3 |');
		expect(Math.min(...pitchCurve(dip, 0, Q))).toBeLessThan(58.1);
		expect(pitchesAt(dip, 2 * Q - Q / 4)).toEqual([60]);
		expect(between(dip, 2 * Q, 4 * Q)).toEqual(between(plain, 2 * Q, 4 * Q));
	});

	it('slides out of a dive on every string of a chord, in every pass of a repeat', () => {
		const midi = rewrittenMidi(30, '\\ro \\rc 2 :2 (5.3{sl} 5.4{sl}){tbe (0 0 60 -8)} (7.3 7.4) |');
		for (const pass of [0, 4 * Q]) {
			expect(pitchesAt(midi, pass)).toEqual([55, 60]);
			expect(between(midi, pass + 2 * Q, pass + 4 * Q)).toEqual([
				[57, 62],
				[57, 62]
			]);
		}
	});

	it('slides out of a dive into a note with a bar move of its own', () => {
		const midi = rewrittenMidi(30, ':4 5.3{tbe (0 0 60 -8) sl} 7.3{tbe (0 -8 60 0)} 5.3 r |');
		expect(pitchesAt(midi, Q)[0]).toBeCloseTo(58, 0);
		expect(pitchesAt(midi, Q + Q / 2)[0]).toBeCloseTo(60, 1);
		expect(pitchesAt(midi, 2 * Q - 4)[0]).toBeCloseTo(62, 1);
		const chain = rewrittenMidi(30, ':4 5.3{tbe (0 0 60 -8) sl} 7.3{tbe (0 0 60 -8) sl} 9.3 r |');
		expect(Math.min(...pitchCurve(chain, Q, 2 * Q))).toBeCloseTo(58, 1);
		expect(between(chain, 2 * Q, 3 * Q)).toEqual([[64], [64]]);
	});

	it('slides out of a dive that a bend was tied into', () => {
		const midi = rewrittenMidi(30, ':4 5.3{b (0 4)} -.3{tbe (0 0 60 -8) sl} 9.3 r |');
		expect(pitchesAt(midi, Q)).toEqual([62]);
		expect(between(midi, 2 * Q, 3 * Q)).toEqual([[64], [64]]);
	});

	it('leaves the bar where another voice’s note has brought it back before the slide', () => {
		const midi = rewrittenMidi(
			30,
			`\\voice :4 5.3{tbe (0 0 60 -8)} -.3{sl} 7.3 r |
\\voice :4 r :8 r 7.2{b (0 4)} :2 r |`
		);
		const slide = pitchCurve(midi, Q + Q / 2, 2 * Q);
		expect(Math.min(...slide)).toBe(60);
		expect(pitchesAt(midi, 2 * Q)).toEqual([62]);
	});

	it('dives, bends and slides out all the way on a note a tie or a slide leads to', () => {
		for (const [tab, pitch] of [
			[':2 5.3 -.3{tbe (0 0 60 -8)} |', 56],
			[':2 5.3{sl} 7.3{tbe (0 0 60 -8)} |', 58],
			[':2 5.3 -.3{b (0 4)} |', 62],
			[':2 5.3{sl} 7.3{b (0 4)} |', 64],
			[':2 7.3 -.3{sod} |', 55]
		] as const) {
			const last = pitchesAt(rewrittenMidi(30, tab), 4 * Q - 1)[0];
			expect(Math.abs(last - pitch), tab).toBeLessThan(0.25);
		}
	});

	it('keeps a dive’s last bend apart from the next note’s first', () => {
		const midi = rewrittenMidi(
			30,
			':4 5.3 -.3{tbe (0 0 60 -8)} 7.3{tbe (0 -4 60 0)} 5.3{b (0 4)} |'
		);
		expect(Math.abs(pitchesAt(midi, 2 * Q - 1)[0] - 56)).toBeLessThan(0.06);
		expect(pitchesAt(midi, 2 * Q)[0]).toBeCloseTo(60, 1);
		expect(pitchesAt(midi, 2 * Q + Q / 2)[0]).toBeCloseTo(61, 1);
		expect(pitchesAt(midi, 3 * Q)).toEqual([60]);
	});

	it('slides to a dive from a note of the same key as the one before it', () => {
		const midi = rewrittenMidi(30, ':4 5.3 5.3{sl} 7.3{tbe (0 0 60 -8)} 5.3 |');
		expect([Q / 2, Q, Q + Q / 4].map((tick) => pitchesAt(midi, tick))).toEqual([[60], [60], [60]]);
		expect(pitchesAt(midi, 2 * Q)).toEqual([62]);
		expect(pitchesAt(midi, 3 * Q - 4)[0]).toBeLessThan(58.18);
		expect(between(midi, 3 * Q, 4 * Q)).toEqual([[60], [60]]);
		expect(pitchesAt(midi, 4 * Q)).toEqual([]);
	});

	it('shakes the note a legato slide leads to with the bar', () => {
		const midi = rewrittenMidi(30, ':2 5.3{sl} 7.3.2{vw} |');
		const curve = pitchCurve(midi, 2 * Q, 4 * Q);
		expect(Math.min(...curve)).toBeLessThan(61.6);
		expect(Math.max(...curve)).toBeGreaterThan(62.4);
	});
});

describe('rewriteMidi: slides', () => {
	/** Ticks a slide across this many frets takes, at most. */
	const slide = (frets: number) => slideSeconds(frets) * SECOND;
	/** The share of a stretch of a curve that stands within a tenth of a semitone of a fret's pitch. */
	const onFrets = (curve: number[]) =>
		curve.filter((pitch) => Math.abs(pitch - Math.round(pitch)) < 0.1).length / curve.length;

	it('holds a long note, then crosses the frets to the next in the time a hand takes', () => {
		const midi = rewrittenMidi(30, ':2 5.3{sl} 7.3 |');
		expect(pitchesAt(midi, 2 * Q - slide(2) - 1)).toEqual([60]);
		// It stands on the fret between.
		expect(pitchesAt(midi, 2 * Q - slide(2) / 2)).toEqual([61]);
		expect(pitchesAt(midi, 2 * Q)).toEqual([62]);
		const long = rewrittenMidi(30, ':2 5.3{sl} 13.3 |');
		expect(onFrets(pitchCurve(long, 2 * Q - slide(8), 2 * Q))).toBeGreaterThan(0.5);
		// No frets on a fretless bass: it glides.
		const fretless = rewrittenMidi(35, ':2 5.3{sl} 13.3 |');
		expect(onFrets(pitchCurve(fretless, 2 * Q - slide(8), 2 * Q))).toBeLessThan(0.35);
	});

	it('slides a short note over its second half', () => {
		const midi = rewrittenMidi(30, ':32 5.3{sl} 7.3 r r :8 r :4 r r r |');
		expect(pitchesAt(midi, Q / 16 - 1)).toEqual([60]);
		expect(pitchesAt(midi, Q / 8)).toEqual([62]);
	});

	it('slides out of a note at its end, far down the neck or to the nut', () => {
		const midi = rewrittenMidi(30, ':2 12.3{sod} 2.3{sod} |');
		expect(pitchesAt(midi, 2 * Q - slide(8) - 1)).toEqual([67]);
		expect(pitchesAt(midi, 2 * Q - 1)[0]).toBeLessThan(59.3);
		expect(pitchesAt(midi, 4 * Q - 1)[0]).toBeLessThan(55.3);
	});

	it('slides in from the note’s first moment and arrives in the time a hand takes', () => {
		const midi = rewrittenMidi(30, ':2 7.3{sib} r |');
		expect(pitchesAt(midi, 0)).toEqual([59]);
		expect(pitchesAt(midi, slide(3) / 2)[0]).toBeGreaterThan(59.9);
		expect(pitchesAt(midi, slide(3) + 1)).toEqual([62]);
	});

	it('goes from one fret to the next as fast as a string does', () => {
		const curve = pitchCurve(rewrittenMidi(30, ':2 5.3{sl} 6.3 |'), 2 * Q - Q / 4, 2 * Q + 4);
		expect(curve.filter((pitch) => pitch > 60 && pitch < 61).length * 4).toBeLessThanOrEqual(
			FRET * SECOND
		);
	});

	/** What a slide's MIDI tells the synthesizer: the decibels lost, and the scrapes' rises. */
	const told = (notes: string, program = 30) => {
		const midi = rewrittenMidi(program, notes);
		const of = (controller: number) =>
			midi.events.flatMap((event) =>
				event instanceof alphaTab.midi.ControlChangeEvent &&
				(event.controller as number) === controller
					? [readDecibels(event.value).decibels]
					: []
			);
		return { lost: of(CONTROLLERS.fade), scrapes: of(CONTROLLERS.scrape) };
	};

	it('scrapes over each fret of a wound string, less where it sinks one fret back', () => {
		expect(told(':2 5.5{sl} 7.5 |').scrapes).toEqual([12, 12]);
		// A little less on each fret of a longer one.
		expect(told(':2 5.5{sl} 8.5 |').scrapes).toEqual([10.5, 10.5, 10.5]);
		expect(told(':2 8.5{sl} 6.5 |').scrapes).toEqual([12, 12]);
		expect(told(':2 8.5{sl} 7.5 |').scrapes).toEqual([4]);
		// Its third string is wound on a steel-string guitar alone.
		expect(told(':2 5.3{sl} 7.3 |').scrapes).toEqual([]);
		expect(told(':2 5.3{sl} 7.3 |', 25).scrapes).toEqual([12, 12]);
		// A muted string and a harmonic do not.
		expect(told(':2 5.5{pm sl} 7.5 |').scrapes).toEqual([]);
		expect(told(':2 12.5{nh sl} 14.5 |').scrapes).toEqual([]);
	});

	it('loses more of the string towards the nut, and so much at most', () => {
		expect(told(':2 5.3{sl} 7.3 |').lost.at(-1)).toBeCloseTo(0.6, 1);
		expect(told(':2 7.3{sl} 5.3 |').lost.at(-1)).toBeCloseTo(2.8, 1);
		expect(told(':4 17.3{sl} 9.3{sl} 1.3 r |').lost.at(-1)).toBe(9);
	});
});
