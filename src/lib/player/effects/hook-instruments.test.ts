import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it, vi } from 'vitest';
import { channelsOf } from '../banks';
import { SOUND_FILES, soundFilesFor } from '../sound-files';
import { PACKS, SOUNDFONT, SOUNDS } from '../sound-set';
import { songExporter, songMidi } from '../synth-export';
import {
	ACOUSTIC_DUO,
	MIX,
	SAMPLE_RATE,
	farthest,
	livePlayer,
	peak,
	rendered,
	side,
	song,
	soundFile
} from '../testing';

// hook.ts: the instruments beyond guitars, and the synthesizer going back.

// Each test renders the song through the whole synthesizer: under 2 s here,
// but a shared CI runner can take three times as long.
vi.setConfig({ testTimeout: 30_000 });

describe('the instruments beyond guitars', () => {
	const everySound = SOUND_FILES.map(soundFile);
	const keys = (program: number, notes: string) =>
		`\\tempo 120\n\\track "Keys" { instrument ${program} }\n\\staff { score }\n${notes}`;
	const exporter = (tab: string, dry = false) => {
		const { score, settings } = song(tab);
		return songExporter(score, settings, everySound, MIX, SOUNDS, { dry });
	};
	/** How far apart the two sides of a chord of a program are at most, beside its peak. */
	const apart = (program: number) => {
		const audio = rendered(exporter(keys(program, ':1 (C4 E4 G4) |'), true));
		expect(peak(audio)).toBeGreaterThan(0.01);
		return farthest(side(audio, 0), side(audio, 1)) / peak(audio);
	};

	it('sweep the chorus of an electric piano, synthesizer strings and a pad', () => {
		for (const program of [4, 50, 89]) expect(apart(program)).toBeGreaterThan(0.05);
		// A guitar in the middle of the MIX is the same on both sides, and so is
		// an organ: its speaker turns in its samples.
		for (const program of [25, 16, 18]) expect(apart(program)).toBeLessThan(0.001);
	});

	it('sound on every key, also beyond the notes that were recorded', () => {
		const { synthesizer } = exporter(keys(73, ':1 C3 |'), true);
		const { presets } = synthesizer as {
			presets: {
				name: string;
				bank: number;
				regions: { loKey: number; hiKey: number; loVel: number; hiVel: number }[];
			}[];
		};
		const silent = presets.flatMap(({ name, bank, regions }) => {
			// A drum kit's keys are its drums: it has none for some.
			if (bank === 128) return [];
			const answered = new Set<number>();
			for (const { loKey, hiKey, loVel, hiVel } of regions) {
				for (let key = loKey; key <= hiKey; key++)
					for (let velocity = Math.max(1, loVel); velocity <= hiVel; velocity++)
						answered.add(key * 128 + velocity);
			}
			return answered.size === 128 * 127 ? [] : [`${bank} ${name}`];
		});
		expect(presets.length).toBeGreaterThan(128);
		expect(silent).toEqual([]);
		// A flute's lowest recording is a B3, a glockenspiel's a C5.
		for (const [program, note] of [
			[73, 'C3'],
			[9, 'C4'],
			[33, 'C6']
		] as const) {
			expect(peak(rendered(exporter(keys(program, `:1 ${note} |`), true)))).toBeGreaterThan(0.01);
		}
	});

	it('send strings to a hall, which rings on longer than the room', () => {
		const tail = (tab: string) =>
			(rendered(exporter(tab)).length - rendered(exporter(tab, true)).length) / 2 / SAMPLE_RATE;
		expect(tail(ACOUSTIC_DUO)).toBeCloseTo(1, 1);
		expect(tail(keys(48, ':1 (C4 E4 G4) |'))).toBeGreaterThan(1.8);
	});

	it('sound the same after every seek: a sweep and a turning speaker start anew', () => {
		for (const program of [18, 4]) {
			const playing = exporter(keys(program, ':1 (C4 E4 G4) | (C4 E4 G4) |'), true);
			playing.render(700);
			const synthesizer = playing.synthesizer as {
				synthesizeSilent(frames: number): void;
				synthesize(buffer: Float32Array, offset: number, frames: number): unknown;
				channelNoteOn(channel: number, key: number, velocity: number): void;
			};
			const passage = () => {
				// A seek, then a note from there.
				synthesizer.synthesizeSilent(64);
				synthesizer.channelNoteOn(0, 60, 0.75);
				const audio = new Float32Array(2 * 64 * 300);
				for (let at = 0; at < audio.length; at += 128) synthesizer.synthesize(audio, at, 64);
				return audio;
			};
			const first = passage();
			expect(peak(first)).toBeGreaterThan(0.01);
			expect(passage()).toEqual(first);
		}
	});

	it('start anew when alphaTab goes back to the start too, where it makes no silent pass', () => {
		for (const program of [4, 48]) {
			const { synthesizer } = exporter(keys(program, ':1 r |')) as unknown as {
				synthesizer: {
					_voices: { playingPreset: number }[];
					resetSoft(): void;
					channelSetPresetNumber(channel: number, program: number): boolean;
					channelNoteOn(channel: number, key: number, velocity: number): void;
					channelNoteOff(channel: number, key: number): void;
					synthesize(buffer: Float32Array, offset: number, frames: number): unknown;
				};
			};
			const play = (blocks: number) => {
				const audio = new Float32Array(2 * 64 * blocks);
				for (let at = 0; at < audio.length; at += 128) synthesizer.synthesize(audio, at, 64);
				return audio;
			};
			const passage = () => {
				// What alphaTab does to go back: every voice ended, every channel as new.
				synthesizer.resetSoft();
				synthesizer.channelSetPresetNumber(0, program);
				synthesizer.channelNoteOn(0, 60, 0.75);
				return play(300);
			};
			const first = passage();
			expect(peak(first)).toBeGreaterThan(0.01);
			// The note dies away; its room and its sweep are where it left them.
			synthesizer.channelNoteOff(0, 60);
			for (let i = 0; synthesizer._voices.some((voice) => voice.playingPreset !== -1); i++) {
				expect(i).toBeLessThan(100);
				play(100);
			}
			// But for what a voice alphaTab uses again keeps of its filter.
			expect(farthest(passage(), first)).toBeLessThan(1e-6);
		}
	});

	it('play an instrument whose sounds the synthesizer got after it was told the program', () => {
		const { score, settings } = song(keys(0, ':1 (C4 E4 G4) | (C4 E4 G4) | (C4 E4 G4) |'));
		const { midi } = songMidi(score, settings, SOUNDS);
		const { synth, played } = livePlayer();
		synth.loadMidiFile(midi);
		// Bars to play (a remembered loop) take the synthesizer to the first of
		// them, past the song's program changes, while its sounds are on their way.
		const range = new alphaTab.synth.PlaybackRange();
		range.startTick = 3840;
		range.endTick = 2 * 3840;
		synth.playbackRange = range;
		const files = soundFilesFor(new Set([0]), new Set());
		expect(files.length).toBe(2);
		for (const [index, file] of files.entries()) {
			synth.loadSoundFont(everySound[SOUND_FILES.indexOf(file)], index > 0);
		}
		expect(peak(played())).toBeGreaterThan(0.05);
	});
});

describe('two drum tracks', () => {
	const drums = (name: string, notes: string) => `\\track "${name}" { instrument percussion }
\\staff { score }
\\clef neutral
\\articulation defaults
${notes} |`;
	const KIT = drums('Drums', ':4 KickHit r SnareHit r');
	const SHAKEN = drums('Percussion', ':4 r HiHatClosed r HiHatClosed');
	const BOTH = `\\tempo 120\n${KIT}\n${SHAKEN}`;
	/** Each alone, the other's part empty. */
	const kitAlone = `\\tempo 120\n${KIT}\n${drums('Percussion', ':1 r')}`;
	const shakenAlone = `\\tempo 120\n${drums('Drums', ':1 r')}\n${SHAKEN}`;

	const files = [SOUNDFONT, ...PACKS.filter((pack) => pack.kits).map((pack) => pack.file)];
	const download = (tab: string, volumes: number[] = [1, 1], trackSounds = {}) => {
		const { score, settings } = song(tab);
		const trackVolume = new Map(volumes.entries());
		return rendered(
			songExporter(score, settings, files.map(soundFile), { ...MIX, trackVolume }, SOUNDS, {
				trackSounds
			})
		);
	};
	/** What the player plays once the mixer has been worked. */
	const player = (work: (synth: alphaTab.synth.AlphaSynth, channels: Set<number>[]) => void) => {
		const { score, settings } = song(BOTH);
		const { synth, played } = livePlayer();
		synth.loadSoundFont(soundFile(SOUNDFONT), false);
		synth.loadMidiFile(songMidi(score, settings, SOUNDS).midi);
		work(synth, score.tracks.map(channelsOf));
		return played();
	};

	it('have each its own volume, mute and solo, in the player and in a download', () => {
		const both = download(BOTH);
		const kit = download(kitAlone);
		const shaken = download(shakenAlone);
		for (const audio of [kit, shaken]) expect(peak(audio)).toBeGreaterThan(0.01);
		expect(farthest(both, kit)).toBeGreaterThan(0.01);

		expect(farthest(download(BOTH, [1, 0]), kit)).toBeLessThan(1e-6);
		expect(farthest(download(BOTH, [0, 1]), shaken)).toBeLessThan(1e-6);
		const quiet = download(BOTH, [0.25, 1]);

		const mute = (track: number) =>
			player((synth, channels) => {
				for (const channel of channels[track]) synth.setChannelMute(channel, true);
			});
		expect(farthest(mute(0), shaken)).toBeLessThan(1e-6);
		expect(farthest(mute(1), kit)).toBeLessThan(1e-6);
		const solo = player((synth, channels) => {
			for (const channel of channels[0]) synth.setChannelSolo(channel, true);
		});
		expect(farthest(solo, kit)).toBeLessThan(1e-6);
		const turnedDown = player((synth, channels) => {
			for (const channel of channels[0]) synth.setChannelVolume(channel, 0.25);
		});
		expect(farthest(turnedDown, quiet)).toBeLessThan(1e-6);
		expect(farthest(quiet, shaken)).toBeGreaterThan(0.005);
		expect(farthest(quiet, both)).toBeGreaterThan(0.005);
	});

	it('play each its own kit', () => {
		const brushed = download(BOTH, [1, 1], { 0: 'brush' });
		expect(farthest(brushed, download(BOTH))).toBeGreaterThan(0.01);
		// The one not told keeps the standard kit.
		expect(farthest(download(BOTH, [0, 1], { 0: 'brush' }), download(shakenAlone))).toBeLessThan(
			1e-6
		);
	});
});
