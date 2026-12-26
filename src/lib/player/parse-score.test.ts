import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it, vi } from 'vitest';
import { utf16 } from '#lib/server/testing.js';
import { DRUM_CHANNEL } from './banks';
import { parseScore } from './player.svelte';
import { songExporter } from './synth-export';
import { SOUNDFONT, SOUNDS } from './sound-set';
import {
	drumTab,
	farthest,
	GUITAR,
	midiOfScore,
	MIX,
	peak,
	played,
	rendered,
	soundFile
} from './testing';

// Rendering a song takes a shared CI runner some seconds.
vi.setConfig({ testTimeout: 30_000 });

describe('parseScore in the page', () => {
	it.each(['LE', 'BE'] as const)('reads alphaTex saved as UTF-16 %s', (order) => {
		const bytes = utf16('\\title "Café"\n3.3.4 5.3 7.3 8.3', order);
		const score = parseScore(bytes, 'alphatex', new alphaTab.Settings());
		expect(score.title).toBe('Café');
		expect(score.tracks[0].staves[0].bars[0].voices[0].beats).toHaveLength(4);
	});
});

describe('the fifth of six guitars', () => {
	const settings = new alphaTab.Settings();
	const clean = GUITAR.replace('30', '27');
	const bars = [':1 r |', ':1 r |', ':1 r |', ':1 r |', ':2 7.3{b (0 4)} 5.3 |', ':1 r |'];
	const tab = `\\tempo 120\n${bars.map((bar) => clean + bar).join('\n')}`;
	const score = parseScore(new TextEncoder().encode(tab), 'alphatex', settings);

	it('has channels of its own, as every melodic track, and never the drums’', () => {
		const channels = score.tracks.flatMap(({ playbackInfo }) => [
			playbackInfo.primaryChannel,
			playbackInfo.secondaryChannel
		]);
		expect(channels).not.toContain(DRUM_CHANNEL);
		expect(new Set(channels).size).toBe(12);
		expect(played(midiOfScore(score)).map((note) => note.channel)).not.toContain(DRUM_CHANNEL);
	});

	it('plays its bent notes on the guitar, not the drums', () => {
		const sound = () =>
			rendered(songExporter(score, settings, [soundFile(SOUNDFONT)], MIX, SOUNDS, { dry: true }));
		const audio = sound();
		expect(peak(audio)).toBeGreaterThan(0.01);
		// As on any other channel.
		score.tracks[4].playbackInfo.secondaryChannel = 40;
		expect(farthest(audio, sound())).toBe(0);
	});

	it('leaves a drum track where alphaTab plays drums', () => {
		const drums = drumTab(':1 KickHit |');
		const parsedDrums = parseScore(new TextEncoder().encode(drums), 'alphatex', settings);
		expect(parsedDrums.tracks[0].playbackInfo.primaryChannel).toBe(DRUM_CHANNEL);
	});
});
