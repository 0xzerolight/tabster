import { describe, expect, it } from 'vitest';
import { drumTab, midiOf, played, Q } from './testing';

const HAT = 42;
const sixteenths = drumTab(
	`${':16 (KickHit HiHatClosed) HiHatClosed HiHatClosed HiHatClosed'.repeat(1)} ${'HiHatClosed '.repeat(12)} | `.repeat(
		4
	)
);

/** The hits of one drum, as written by alphaTab and as played. */
function hits(tex: string, key: number) {
	const of = (midi: ReturnType<typeof midiOf>) => played(midi).filter((note) => note.key === key);
	const written = of(midiOf(tex, null));
	return of(midiOf(tex)).map((note, i) => ({ ...note, written: written[i].velocity }));
}

describe('feelDrums', () => {
	it('plays hi-hats softer between the beats: a little on the "and", more elsewhere', () => {
		const hats = hits(sixteenths, HAT);
		expect(hats).toHaveLength(64);
		const gain = (place: number) => {
			const there = hats.filter((hat) => hat.tick % Q === place);
			return there.reduce((sum, hat) => sum + hat.velocity / hat.written, 0) / there.length;
		};
		const decibels = (ratio: number) => 20 * Math.log10(ratio);
		expect(decibels(gain(0))).toBeCloseTo(0, 0);
		expect(decibels(gain(Q / 2))).toBeCloseTo(-1, 0);
		expect(decibels(gain(Q / 4))).toBeCloseTo(-2, 0);
		expect(decibels(gain((3 * Q) / 4))).toBeCloseTo(-2, 0);
	});

	it('finds the "and" of a swung beat and of a beat of three eighths', () => {
		const swung = hits(
			drumTab('\\tf triplet-8th ' + ':8 HiHatClosed HiHatClosed '.repeat(4) + '|'),
			HAT
		);
		expect(swung[1].tick % Q).toBeGreaterThan(Q / 2);
		expect(swung[1].velocity / swung[1].written).toBeCloseTo(10 ** (-1 / 20), 1);

		const compound = hits(drumTab('\\ts 6 8 ' + ':8 HiHatClosed '.repeat(6) + '|'), HAT);
		const ratios = compound.map((hat) => hat.velocity / hat.written);
		// Beats of a dotted quarter: the first and fourth eighths are on them.
		expect(ratios[0]).toBeGreaterThan(0.95);
		expect(ratios[3]).toBeGreaterThan(0.95);
		expect(Math.max(ratios[1], ratios[2], ratios[4], ratios[5])).toBeLessThan(0.95);
	});

	it('moves every hit by a step or two, never to the velocity its drum was last hit with', () => {
		const tex = drumTab(
			':8 KickHit KickHit KickHit KickHit KickHit KickHit KickHit KickHit | '.repeat(4)
		);
		const kicks = hits(tex, played(midiOf(tex, null))[0].key);
		expect(kicks).toHaveLength(32);
		expect(kicks.every((kick) => Math.abs(kick.velocity - kick.written) <= 3)).toBe(true);
		expect(kicks.every((kick, i) => kick.velocity !== kicks[i - 1]?.velocity)).toBe(true);
		expect(new Set(kicks.map((kick) => kick.velocity)).size).toBeGreaterThan(3);

		const hats = hits(sixteenths, HAT);
		expect(hats.every((hat, i) => hat.velocity !== hats[i - 1]?.velocity)).toBe(true);
	});

	it('is the same every time, and leaves the other instruments alone', () => {
		const velocities = () => hits(sixteenths, HAT).map((hat) => hat.velocity);
		expect(velocities()).toEqual(velocities());

		// An organ: nothing else changes its notes' strength (realism.ts).
		const organ = played(
			midiOf(
				'\\tempo 120\n\\track "Organ" { instrument 16 }\n\\staff { score }\n:8 C4 C4 C4 C4 C4 C4 C4 C4 |'
			)
		);
		expect(new Set(organ.map((note) => note.velocity)).size).toBe(1);
	});
});
