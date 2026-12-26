import { describe, expect, it, vi } from 'vitest';
import { GUITAR, SAMPLE_RATE, exporterOf, rendered, side } from '../testing';

// strings.ts: a slide and a vibrato, heard through the whole synthesizer.

vi.setConfig({ testTimeout: 30_000 });

/** The left side of a clean guitar's tab, dry. */
const played = (tab: string) =>
	side(rendered(exporterOf(`\\tempo 120\n${GUITAR.replace('30', '27')}${tab}`, true)), 0);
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

describe('a slid note', () => {
	it('scrapes over a wound string', () => {
		const slid = played(':2 7.5{sl} 8.5 |');
		const held = played(':2 7.5 -.5 |');
		// Alike until the hand moves.
		expect(heard(slid, 0.5, 0.2).decibels).toBeCloseTo(heard(held, 0.5, 0.2).decibels, 1);
		expect(heard(slid, 1.02, 0.05).bright).toBeGreaterThan(heard(held, 1.02, 0.05).bright + 2);
	});

	it('loses some of its sound on the way down', () => {
		const slid = played(':2 9.5{sl} 7.5 |');
		const held = played(':2 9.5 -.5 |');
		expect(heard(slid, 1.3, 0.3).decibels).toBeLessThan(heard(held, 1.3, 0.3).decibels - 1);
	});
});
