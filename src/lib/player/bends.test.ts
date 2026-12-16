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
		expect(Math.max(...during) - Math.min(...during)).toBeGreaterThan(0.2);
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
