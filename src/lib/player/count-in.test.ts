import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it, vi } from 'vitest';
import { installCountIn } from './count-in';
import { SOUNDFONT, SOUNDS } from './sound-set';
import { songMidi } from './synth-export';
import { GUITAR, livePlayer, peak, SAMPLE_RATE, song, soundFile } from './testing';

installCountIn(alphaTab);

// Each test plays through the whole synthesizer: under 2 s here, but a shared
// CI runner can take three times as long.
vi.setConfig({ testTimeout: 30_000 });

const BAR = 3840;

/** A player with bars of rests at each of these tempos, ready to play. */
function playerOf(...tempos: number[]) {
	const bars = tempos.map((tempo) => `\\tempo ${tempo} :1 r |`).join(' ');
	const { score, settings } = song(`${GUITAR}${bars}`);
	const live = livePlayer();
	live.synth.loadSoundFont(soundFile(SOUNDFONT), false);
	live.synth.loadMidiFile(songMidi(score, settings, SOUNDS).midi);
	return live;
}

/** When each click starts, in seconds. */
function clicks(audio: Float32Array): number[] {
	const step = 2 * Math.round(SAMPLE_RATE / 500);
	const starts: number[] = [];
	for (let at = 0; at < audio.length; at += step) {
		const time = at / 2 / SAMPLE_RATE;
		if (peak(audio.subarray(at, at + step)) < 0.05) continue;
		if (time - (starts.at(-1) ?? -1) > 0.15) starts.push(time);
	}
	return starts;
}

describe('the count-in', () => {
	it('clicks on when the metronome is set, and as loud as it is told from then on', () => {
		const { synth, listened } = playerOf(120, 120);
		synth.countInVolume = 1;
		synth.play();
		synth.metronomeVolume = 0;
		const first = peak(listened(0.9));
		expect(first).toBeGreaterThan(0.05);
		synth.countInVolume = 0.5;
		synth.metronomeVolume = 0;
		// The third click is on its way already.
		listened(0.5);
		const fourth = peak(listened(0.55));
		expect(fourth).toBeGreaterThan(first * 0.3);
		expect(fourth).toBeLessThan(first * 0.7);
		// The metronome is off all the same.
		listened(0.2);
		expect(peak(listened(0.8))).toBeLessThan(0.01);
	});

	it('turned off gives way to the song at once', () => {
		const { synth, listened } = playerOf(60, 60);
		synth.countInVolume = 1;
		synth.play();
		listened(1.2);
		expect(synth.tickPosition).toBeLessThan(BAR / 2);
		const ticks: number[] = [];
		synth.positionChanged.on(({ currentTick, isSeek }) => {
			if (!isSeek) ticks.push(currentTick);
		});
		synth.countInVolume = 0;
		listened(0.5);
		// Half a second into the song, a beat being one.
		expect(ticks.at(-1)).toBeGreaterThan(400);
		expect(ticks.at(-1)).toBeLessThan(560);
		expect(peak(listened(3))).toBeLessThan(0.01);
	});

	it('clicks at the tempo of the bar it leads to, at every speed', () => {
		// At 70% the third bar's time comes out a hair before its tempo change.
		for (const speed of [1, 0.7]) {
			const { synth, listened } = playerOf(60, 120, 90);
			synth.playbackSpeed = speed;
			synth.countInVolume = 1;
			synth.metronomeVolume = 1;
			for (const [bar, tempo] of [
				[1, 120],
				[0, 60],
				[2, 90]
			]) {
				synth.tickPosition = bar * BAR;
				synth.play();
				const beat = 60 / tempo / speed;
				const starts = clicks(listened(beat * 5.5));
				synth.pause();
				synth.tickPosition = 0;
				expect(starts).toHaveLength(6);
				for (const [index, start] of starts.slice(1).entries()) {
					expect(Math.abs(start - starts[index] - beat)).toBeLessThan(0.03);
				}
			}
		}
	});
});
