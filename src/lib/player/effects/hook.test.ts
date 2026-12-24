import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it, vi } from 'vitest';
import { soundFilesFor } from '../sound-files';
import { SOUNDFONT, SOUNDS } from '../sound-set';
import { songMidi } from '../synth-export';
import {
	ACOUSTIC_DUO,
	DUO,
	GUITAR,
	SAMPLE_RATE,
	exporterOf,
	farthest,
	join,
	livePlayer,
	peak,
	rendered,
	song,
	soundFile
} from '../testing';
import { effectsOf, installEffects, silentOutput } from './hook';
import { CEILING } from './limiter';

// The effects inside alphaTab's synthesizer, with Tabster's SoundFont: these
// and the hook-*.test.ts beside them (apart, so that they run side by side)
// play through every internal of alphaTab's that hook.ts wraps.

// Each test renders the song through the whole synthesizer: under 2 s here,
// but a shared CI runner can take three times as long.
vi.setConfig({ testTimeout: 30_000 });

describe('the synthesizer’s effects', () => {
	it('gather each track’s voices without changing the sound', () => {
		const plain = exporterOf(ACOUSTIC_DUO, true);
		effectsOf(plain.synthesizer).enabled = false;
		const untouched = rendered(plain);
		const gathered = rendered(exporterOf(ACOUSTIC_DUO, true));
		expect(peak(untouched)).toBeGreaterThan(0.05);
		expect(gathered.length).toBe(untouched.length);
		expect(farthest(gathered, untouched)).toBeLessThan(1e-6);
	});

	it('put the song in a room that rings on after its last note', () => {
		const dry = rendered(exporterOf(DUO, true));
		const wet = rendered(exporterOf(DUO));
		expect(wet.length).toBeGreaterThan(dry.length + SAMPLE_RATE);
		const tail = wet.subarray(dry.length + 4096, dry.length + SAMPLE_RATE);
		expect(peak(tail)).toBeGreaterThan(1e-5);
		expect(peak(wet.subarray(wet.length - 2048))).toBeLessThan(peak(tail) / 10);
	});

	it('keep a tab that is too loud under full scale', () => {
		expect(peak(rendered(exporterOf(DUO, true, 6)))).toBeGreaterThan(1);
		expect(peak(rendered(exporterOf(DUO, false, 6)))).toBeLessThanOrEqual(CEILING + 1e-6);
	});

	it('leave the metronome out of the room', () => {
		const clicks = (room: boolean) => {
			const { score, settings } = song(`\\tempo 120\n${GUITAR}:1 r | :1 r |`);
			const { midi, generator } = songMidi(score, settings, SOUNDS);
			const options = new alphaTab.synth.AudioExportOptions();
			options.sampleRate = SAMPLE_RATE;
			options.metronomeVolume = 1;
			options.soundFonts = [soundFile(SOUNDFONT)];
			const exporter = new alphaTab.synth.AlphaSynth(silentOutput(SAMPLE_RATE), 500).exportAudio(
				options,
				midi,
				generator.syncPoints,
				generator.transpositionPitches
			);
			const effects = effectsOf((exporter as unknown as { _synth: unknown })._synth);
			effects.room = room;
			effects.limiter = false;
			const chunks: Float32Array[] = [];
			for (let chunk = exporter.render(500); chunk; chunk = exporter.render(500)) {
				chunks.push(chunk.samples);
			}
			return join(chunks);
		};
		const dry = clicks(false);
		expect(peak(dry)).toBeGreaterThan(0.01);
		expect(clicks(true)).toEqual(dry);
	});

	it('fall silent when alphaTab seeks', () => {
		const exporter = exporterOf(DUO);
		exporter.render(400);
		const synthesizer = exporter.synthesizer as {
			synthesizeSilent(frames: number): void;
			synthesize(buffer: Float32Array, offset: number, frames: number): unknown;
		};
		synthesizer.synthesizeSilent(64);
		const after = new Float32Array(2 * 64 * 50);
		for (let at = 0; at < after.length; at += 128) synthesizer.synthesize(after, at, 64);
		expect(peak(after)).toBe(0);
	});

	it('sound the same in the player’s synthesizer as in an export', () => {
		const { score, settings } = song(DUO);
		const { midi } = songMidi(score, settings, SOUNDS);
		const { synth, played } = livePlayer();
		synth.loadSoundFont(soundFile(SOUNDFONT), false);
		synth.loadMidiFile(midi);

		const live = played();
		const exported = rendered(exporterOf(DUO));
		expect(live.length).toBeGreaterThan(SAMPLE_RATE);
		expect(peak(live)).toBeGreaterThan(0.05);
		expect(live).toEqual(exported.subarray(0, live.length));
	});

	it('start anew on the next play, whether the song was stopped or played to its end', () => {
		// Strings in the hall, and a guitar through its amp whose whammy bar dives
		// and stays down; both rest in the first bar and sound to the very end.
		const { score, settings } = song(`\\tempo 120
\\track "Strings" { instrument 49 }
\\staff { score }
:1 r | (C4 E4 G4 C5) | (C4 E4 G4 C5) |
${GUITAR}:1 r | 5.3{tbe (0 0 60 -12)} | :2 5.3{v} 5.3{b (0 4)} |`);
		const { midi } = songMidi(score, settings, SOUNDS);
		const { synth, played, heard } = livePlayer();
		const files = soundFilesFor(new Set([30, 49]), new Set());
		files.forEach((file, index) => synth.loadSoundFont(soundFile(file), index > 0));
		synth.loadMidiFile(midi);

		const first = played();
		const rest = 2 * 2 * SAMPLE_RATE;
		expect(peak(first.subarray(0, rest))).toBe(0);
		expect(peak(first)).toBeGreaterThan(0.05);
		heard(first);
		expect(synth.state).toBe(alphaTab.synth.PlayerState.Paused);
		const second = played();
		expect(second.length).toBe(first.length);
		// But for what a voice alphaTab uses again keeps of its filter.
		expect(farthest(second, first)).toBeLessThan(1e-6);

		heard(second);
		// Stopped in the dive.
		expect(peak(played(65))).toBeGreaterThan(0.05);
		synth.stop();
		expect(farthest(played(), first)).toBeLessThan(1e-6);
	});

	it('are put in once, however often they are installed', () => {
		const before = rendered(exporterOf(DUO));
		installEffects(alphaTab);
		installEffects(alphaTab);
		expect(rendered(exporterOf(DUO))).toEqual(before);
	});
});
