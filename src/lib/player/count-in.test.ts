import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it, vi } from 'vitest';
import { installCountIn } from './count-in';
import { SOUNDFONT, SOUNDS } from './sound-set';
import { songMidi } from './synth-export';
import { GUITAR, livePlayer, peak, song, soundFile } from './testing';

installCountIn(alphaTab);

// Each test plays through the whole synthesizer: under 2 s here, but a shared
// CI runner can take three times as long.
vi.setConfig({ testTimeout: 30_000 });

/** A player with bars of rests at each of these tempos, ready to play. */
function playerOf(...tempos: number[]) {
	const bars = tempos.map((tempo) => `\\tempo ${tempo} :1 r |`).join(' ');
	const { score, settings } = song(`${GUITAR}${bars}`);
	const live = livePlayer();
	live.synth.loadSoundFont(soundFile(SOUNDFONT), false);
	live.synth.loadMidiFile(songMidi(score, settings, SOUNDS).midi);
	return live;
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
});
