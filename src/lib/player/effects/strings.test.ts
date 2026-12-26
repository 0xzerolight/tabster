import { describe, expect, it, vi } from 'vitest';
import { GUITAR, SAMPLE_RATE, exporterOf, rendered, side } from '../testing';
import { Biquad } from './filters';

// strings.ts: a slide and a vibrato, heard through the whole synthesizer.

vi.setConfig({ testTimeout: 30_000 });

/** The left side of a tab, dry: a clean guitar's unless it says another track. */
const played = (tab: string, track = GUITAR.replace('30', '27')) =>
	side(rendered(exporterOf(`\\tempo 120\n${track}${tab}`, true)), 0);
/** How much sounds, and how bright it is, over so many seconds. */
const heard = (audio: Float32Array, from: number, seconds: number) => {
	const start = Math.round(from * SAMPLE_RATE);
	let [level, edge] = [0, 0];
	for (let i = start; i < start + seconds * SAMPLE_RATE; i++) {
		level += audio[i] ** 2;
		edge += (audio[i] - audio[i - 1]) ** 2;
	}
	return { decibels: 10 * Math.log10(level), bright: 10 * Math.log10(edge / level) };
};

/** How much of a sound is above 3 kHz, over 40 ms from a moment on, in decibels. */
const topEnd = (audio: Float32Array, from: number) => {
	const start = Math.round((from - 0.02) * SAMPLE_RATE);
	const part = audio.slice(start, start + Math.round(0.06 * SAMPLE_RATE));
	for (let i = 0; i < 2; i++) new Biquad().highPass(SAMPLE_RATE, 3000).run(part, part.length);
	let sum = 0;
	for (const value of part.subarray(Math.round(0.02 * SAMPLE_RATE))) sum += value ** 2;
	return 10 * Math.log10(sum);
};

describe('a slid note', () => {
	it('scrapes over a wound string', () => {
		const slid = played(':2 7.5{sl} 8.5 |');
		const held = played(':2 7.5 -.5 |');
		// Alike until the hand moves.
		expect(heard(slid, 0.5, 0.2).decibels).toBeCloseTo(heard(held, 0.5, 0.2).decibels, 1);
		expect(heard(slid, 1.02, 0.05).bright).toBeGreaterThan(heard(held, 1.02, 0.05).bright + 2);
	});

	it('scrapes over the frets of a long slide no louder than over one, nor fades out on the way down', () => {
		/** What a slide to the second half of a bar adds to its top end, just after. */
		const wakes = (slide: string) => {
			const audio = played(slide);
			return (
				topEnd(audio, 1.01) -
				// The quarter of a second before the hand moves.
				topEnd(audio, 0.8)
			);
		};
		for (const string of [4, 5, 6]) {
			const one = wakes(`:2 3.${string}{sl} 4.${string} |`);
			expect(wakes(`:2 3.${string}{sl} 11.${string} |`), `string ${string}`).toBeLessThan(one + 3);
			expect(wakes(`:2 11.${string}{sl} 3.${string} |`), `string ${string}`).toBeGreaterThan(
				one - 25
			);
		}
	});

	it('loses some of its sound on the way down', () => {
		const slid = played(':2 9.5{sl} 7.5 |');
		const held = played(':2 9.5 -.5 |');
		expect(heard(slid, 1.3, 0.3).decibels).toBeLessThan(heard(held, 1.3, 0.3).decibels - 1);
	});

	it('keeps both strings of a pair their own', () => {
		/** How far the second overtone of a note stands above its first, half a second after the slide. */
		const balance = (audio: Float32Array, key: number) => {
			const from = Math.round(1.5 * SAMPLE_RATE);
			const frames = Math.round(0.2 * SAMPLE_RATE);
			const [first, second] = [1, 2].map((overtone) => {
				const turn = (2 * Math.PI * overtone * 440 * 2 ** ((key - 69) / 12)) / SAMPLE_RATE;
				let [re, im] = [0, 0];
				for (let i = 0; i < frames; i++) {
					// Faded in and out, so that one overtone does not count as another.
					const value = audio[from + i] * (1 - Math.cos((2 * Math.PI * i) / frames));
					re += value * Math.cos(turn * i);
					im += value * Math.sin(turn * i);
				}
				return 10 * Math.log10(re * re + im * im);
			});
			return second - first;
		};
		const TWELVE = GUITAR.replace('"Guitar"', '"Twelve-string guitar"').replace('30', '25');
		const MANDOLIN = `\\track "Mandolin" { instrument 25 }
\\staff { tabs }
\\tuning (E5 A4 D4 G3)
`;
		for (const [track, strings] of [
			[TWELVE, { 4: 50, 5: 45, 6: 40 }],
			[MANDOLIN, { 4: 55 }]
		] as const) {
			for (const [string, open] of Object.entries(strings)) {
				const slid = played(`:2 3.${string}{sl} 5.${string} |`, track);
				const held = played(`:2 3.${string} -.${string} |`, track);
				const apart = balance(slid, open + 5) - balance(held, open + 3);
				expect(Math.abs(apart), `string ${string}`).toBeLessThan(6);
			}
		}
	});
});
