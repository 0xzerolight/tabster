import { describe, expect, it } from 'vitest';
import { BEND_CENTRE, SEMITONE } from './bends';
import { bendsOn, pitchesAt, Q, rewrittenMidi } from './testing';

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

/** Cycles per second of a vibrato around a note, timed between its rises through a quarter semitone above it. */
function hertz(curve: number[], note: number, ticksPerSecond: number): number {
	const rises: number[] = [];
	for (let i = 1; i < curve.length; i++) {
		if (curve[i - 1] < note + 0.25 && curve[i] >= note + 0.25) rises.push(i * 4);
	}
	return (rises.length - 1) / ((rises[rises.length - 1] - rises[0]) / ticksPerSecond);
}

describe('rewriteMidi: vibrato', () => {
	it('shakes at the same rate whatever the tempo', () => {
		for (const tempo of [60, 180]) {
			const midi = rewrittenMidi(30, ':1 7.3{v} |', { tempo });
			const curve = pitchCurve(midi, 0, 4 * Q - 8);
			expect(hertz(curve, 62, (tempo * Q) / 60)).toBeCloseTo(5.5, 0);
		}
	});

	it('bends only up from the note: half a semitone, a semitone when wide', () => {
		const midi = rewrittenMidi(30, ':2 7.3{v} 7.3{vw} |');
		const slight = pitchCurve(midi, 0, 2 * Q - 8);
		const wide = pitchCurve(midi, 2 * Q, 4 * Q - 8);
		expect([Math.min(...slight), Math.max(...slight)]).toEqual([62, 62.5]);
		expect([Math.min(...wide), Math.max(...wide)]).toEqual([62, 63]);
	});

	it('starts small: each of its first shakes goes further, the third all the way', () => {
		const midi = rewrittenMidi(30, ':1 7.3{v} |');
		// 5.5 shakes a second, 1920 ticks a second.
		const cycle = (2 * Q) / 5.5;
		const peak = (i: number) =>
			Math.max(...pitchCurve(midi, Math.ceil(i * cycle), Math.floor((i + 1) * cycle))) - 62;
		expect(peak(0)).toBeCloseTo(0.25, 1);
		expect(peak(1)).toBeGreaterThan(peak(0) + 0.1);
		expect(peak(2)).toBeGreaterThan(peak(1) + 0.05);
		expect([peak(2), peak(3), peak(8)]).toEqual([0.5, 0.5, 0.5]);
	});

	it('shakes a tied bend around its bent pitch', () => {
		const midi = rewrittenMidi(30, ':4 7.3{b (0 4)} -.3{v} r r |');
		const held = pitchCurve(midi, Q, 2 * Q - 8);
		expect(Math.min(...held)).toBe(64);
		expect(Math.max(...held)).toBeGreaterThan(64.4);
	});
});
