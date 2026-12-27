import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it, vi } from 'vitest';
import { installClicks } from './clicks';
import { installCountIn } from './count-in';
import { EVERY_SONG } from './sound-files';
import { SOUNDS } from './sound-set';
import { songMidi } from './synth-export';
import { GUITAR, livePlayer, peak, SAMPLE_RATE, song, soundFile } from './testing';

installCountIn(alphaTab);
installClicks(alphaTab);

// Each test plays through the whole synthesizer: under 2 s here, but a shared
// CI runner can take three times as long.
vi.setConfig({ testTimeout: 30_000 });

/** A player with these bars, a guitar's, ready to play at 120 beats a minute. */
function playerOf(bars: string) {
	const { score, settings } = song(`\\tempo 120\n${GUITAR}${bars}`);
	const live = livePlayer();
	for (const [index, file] of EVERY_SONG.entries())
		live.synth.loadSoundFont(soundFile(file), index > 0);
	live.synth.loadMidiFile(songMidi(score, settings, SOUNDS).midi);
	return live;
}

/** How strong a frequency is in a click. */
function strength(click: Float32Array, frequency: number): number {
	let [re, im] = [0, 0];
	for (let i = 0; i < click.length; i += 2) {
		const angle = (Math.PI * i * frequency) / SAMPLE_RATE;
		re += click[i] * Math.cos(angle);
		im += click[i] * Math.sin(angle);
	}
	return Math.hypot(re, im);
}

/** Beats of a length in seconds, as heard: a bar's first (`X`), another (`x`) or none (`-`). */
function beats(audio: Float32Array, length: number): string {
	const size = 2 * Math.round(length * SAMPLE_RATE);
	return Array.from({ length: Math.round(audio.length / size) }, (_, beat) => {
		const click = audio.subarray(beat * size, (beat + 1) * size);
		if (peak(click) < 0.02) return '-';
		// The wood block's own tone, up by what each of the two is tuned.
		return strength(click, 1113) > strength(click, 834) ? 'X' : 'x';
	}).join('');
}

describe('the clicks', () => {
	it('tell the first beat of each bar, counted in and in the song', () => {
		const { synth, listened } = playerOf(':1 r | r | \\ts (3 4) :4 r r r |');
		synth.countInVolume = 1;
		synth.metronomeVolume = 1;
		synth.play();
		expect(beats(listened(7.5), 0.5)).toBe('XxxxXxxxXxxxXxx');
	});

	it('count eighths in 6/8, and a bar begun late from its beat', () => {
		const { synth, listened } = playerOf('\\ts (6 8) :4 r r r | r r r |');
		synth.metronomeVolume = 1;
		synth.play();
		expect(beats(listened(3), 0.25)).toBe('XxxxxxXxxxxx');
		synth.pause();
		synth.tickPosition = 960;
		synth.play();
		expect(beats(listened(1.5), 0.25)).toBe('xxxxXx');
	});

	it('are a little stronger on the first beat, in the middle, and over before the next at any tempo', () => {
		const { synth, listened } = playerOf(':1 r | r |');
		synth.metronomeVolume = 1;
		synth.play();
		const audio = listened(1);
		const beat = SAMPLE_RATE;
		const [first, second] = [audio.subarray(0, beat), audio.subarray(beat, 2 * beat)];
		expect(peak(first)).toBeGreaterThan(peak(second) * 1.1);
		expect(peak(first)).toBeLessThan(peak(second) * 2);
		expect(first.filter((_, i) => i % 2 === 0)).toEqual(first.filter((_, i) => i % 2 === 1));
		// A tenth of a second: sixteenths at 150 beats a minute.
		expect(peak(second.subarray(2 * Math.round(0.1 * SAMPLE_RATE)))).toBeLessThan(0.001);
	});
});
