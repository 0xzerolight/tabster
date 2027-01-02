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
import { effectsOf, installEffects, silentOutput, type Effects } from './hook';
import { CEILING } from './limiter';
import { Reverb } from './reverb';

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

	it('are wiped once for a seek, however many blocks it takes, and sound the same after it', () => {
		// A guitar through its amp and an electric piano through its chorus, in the room and the hall.
		const { score, settings } = song(`\\tempo 120
\\track "Piano" { instrument 4 }
\\staff { score }
:1 (C4 E4 G4 C5) | (C4 E4 G4 C5) | (C4 E4 G4 C5) | (C4 E4 G4 C5) |
\\track "Harp" { instrument 46 }
\\staff { score }
:1 C3 | G2 | C3 | G2 |
${GUITAR}:2 5.3 7.3 | 5.3 7.3 | 5.3 7.3 | 5.3 7.3 |`);
		const wipes = vi.spyOn(Reverb.prototype, 'clear');
		/** What plays for a while, then after a seek ahead and one back; `always` wipes for every block of a seek. */
		const seeking = (always: boolean) => {
			const { synth, played } = livePlayer();
			for (const [index, file] of soundFilesFor(new Set([4, 30, 46]), new Set()).entries())
				synth.loadSoundFont(soundFile(file), index > 0);
			synth.loadMidiFile(songMidi(score, settings, SOUNDS).midi);
			const { synthesizer } = synth as unknown as { synthesizer: Parameters<Effects['mix']>[0] };
			const effects = effectsOf(synthesizer);
			if (always) {
				const wipe = effects.clear.bind(effects);
				effects.clear = () => {
					// Something has sounded since the last wipe: silence.
					effects.mix(synthesizer, new Float32Array(2 * 64), 0, 64);
					wipe();
				};
			}
			return [undefined, 3 * 3840, 2 * 3840].map((tick) => {
				wipes.mockClear();
				if (tick !== undefined) {
					synth.pause();
					synth.tickPosition = tick;
				}
				const count = wipes.mock.calls.length;
				return { count, audio: played(20) };
			});
		};
		const once = seeking(false);
		const every = seeking(true);
		wipes.mockRestore();
		// The room and the hall, each once.
		expect(once.slice(1).map(({ count }) => count)).toEqual([2, 2]);
		for (const { count } of every.slice(1)) expect(count).toBeGreaterThan(20);
		for (const [index, { audio }] of once.entries()) {
			expect(peak(audio)).toBeGreaterThan(0.05);
			expect(audio).toEqual(every[index].audio);
		}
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
		// To the last of the room's echo, after the song's last bar.
		expect(live).toEqual(exported);
	});

	it('die away at the end of a song before it is over, the same on every play', () => {
		// The strings' hall is heard for longer than the room.
		const { score, settings } = song(`\\tempo 120
\\track "Strings" { instrument 49 }
\\staff { score }
:1 (C4 E4 G4 C5) |`);
		const { synth, played, heard } = livePlayer();
		for (const [index, file] of soundFilesFor(new Set([49]), new Set()).entries())
			synth.loadSoundFont(soundFile(file), index > 0);
		synth.loadMidiFile(songMidi(score, settings, SOUNDS).midi);
		const finished = vi.fn();
		synth.finished.on(finished);
		const places: [time: number, tick: number][] = [];
		synth.positionChanged.on(({ currentTime, currentTick, isSeek }) => {
			if (!isSeek) places.push([Math.round(currentTime), currentTick]);
		});

		const bar = 2 * 2 * SAMPLE_RATE;
		const audio = played();
		expect(audio.length).toBeGreaterThan(bar + 2 * 1.5 * SAMPLE_RATE);
		const levels = [0, 0.5, 1].map((second) => {
			const from = bar + 2 * second * SAMPLE_RATE;
			return peak(audio.subarray(from, from + SAMPLE_RATE / 5));
		});
		expect(levels[0]).toBeGreaterThan(0.01);
		expect(levels[1]).toBeLessThan(levels[0]);
		expect(levels[2]).toBeLessThan(levels[1]);
		expect(peak(audio.subarray(audio.length - 2048))).toBeLessThan(1e-3);

		// Its last bar heard, the song waits at its end for the echo.
		heard(audio.subarray(0, bar + 2 * 4410));
		expect(places.at(-1)).toEqual([2000, 3840]);
		expect(finished).not.toHaveBeenCalled();
		heard(audio.subarray(0, audio.length - bar - 2 * 4410 - 2));
		expect(finished).not.toHaveBeenCalled();
		expect(places.at(-1)).toEqual([2000, 3840]);
		heard(audio.subarray(0, 2));
		expect(finished).toHaveBeenCalledOnce();
		expect(synth.state).toBe(alphaTab.synth.PlayerState.Paused);
		expect(synth.tickPosition).toBeLessThanOrEqual(1);
		expect(farthest(played(), audio)).toBeLessThan(1e-6);
	});

	it('keep a loop and selected bars in time: neither waits for the echo', () => {
		const { score, settings } = song(DUO);
		const { midi } = songMidi(score, settings, SOUNDS);
		const bar = 2 * 2 * SAMPLE_RATE;
		for (const work of [
			(synth: alphaTab.synth.AlphaSynth) => (synth.isLooping = true),
			(synth: alphaTab.synth.AlphaSynth) => {
				const range = new alphaTab.synth.PlaybackRange();
				range.startTick = 0;
				range.endTick = 3840;
				synth.playbackRange = range;
			}
		]) {
			const { synth, played, heard } = livePlayer();
			synth.loadSoundFont(soundFile(SOUNDFONT), false);
			synth.loadMidiFile(midi);
			work(synth);
			const finished = vi.fn();
			synth.finished.on(finished);
			const audio = played();
			// To the block the bar ends in, and the one in which alphaTab ends its voices.
			expect(audio.length).toBeLessThan(bar + 3 * 128);
			heard(audio);
			expect(finished).toHaveBeenCalledOnce();
			expect(synth.tickPosition).toBeLessThanOrEqual(1);
		}
	});

	it('leave nothing to go on with when the song is paused in its echo', () => {
		const { score, settings } = song(DUO);
		const { synth, played, heard } = livePlayer();
		synth.loadSoundFont(soundFile(SOUNDFONT), false);
		synth.loadMidiFile(songMidi(score, settings, SOUNDS).midi);
		const finished = vi.fn();
		synth.finished.on(finished);
		const audio = played();
		heard(audio.subarray(0, 2 * 1.5 * SAMPLE_RATE));
		synth.pause();
		expect(synth.tickPosition).toBeGreaterThan(2800);
		expect(synth.play()).toBe(true);
		heard(audio.subarray(0, 2 * SAMPLE_RATE));
		synth.pause();
		expect(synth.tickPosition).toBeLessThanOrEqual(1);
		// Stopped, not over: a playlist does not go on.
		expect(finished).not.toHaveBeenCalled();
		const again = played();
		expect(again.length).toBe(audio.length);
		// But for what a voice alphaTab uses again keeps of its filter.
		expect(farthest(again, audio)).toBeLessThan(1e-5);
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

	it('let a new speed or place during the count-in reach the song, counted in anew', () => {
		const bars = '5.3 5.3 5.3 5.3 |'.repeat(4);
		const { score, settings } = song(ACOUSTIC_DUO.replace('5.5) r |', `5.5) r | ${bars}`));
		const { midi } = songMidi(score, settings, SOUNDS);
		type Synth = alphaTab.synth.AlphaSynth;
		const count = 4 * 0.5;
		const bar = 3840;
		for (const [from, act, speed, tick] of [
			[0, (synth: Synth) => (synth.playbackSpeed = 0.99), 0.99, 0],
			[2 * bar, (synth: Synth) => (synth.playbackSpeed = 0.6), 0.6, 2 * bar],
			[2 * bar, (synth: Synth) => (synth.playbackSpeed = 1.25), 1.25, 2 * bar],
			[2 * bar, (synth: Synth) => (synth.tickPosition = 0), 1, 0],
			[0, (synth: Synth) => (synth.tickPosition = bar), 1, bar]
		] as const) {
			const { synth, listened } = livePlayer();
			synth.loadSoundFont(soundFile(SOUNDFONT), false);
			synth.loadMidiFile(midi);
			synth.tickPosition = from;
			synth.countInVolume = 1;
			synth.play();
			const places: number[] = [];
			listened(1);
			act(synth);
			synth.positionChanged.on(({ currentTick }) => places.push(currentTick));
			// Told once at once, for whoever comes late.
			places.length = 0;
			expect(peak(listened(count / speed - 0.1))).toBeGreaterThan(0.05);
			expect(places).toEqual([]);
			listened(0.2);
			// The song starts where the cursor is, at the speed there is now.
			expect(Math.abs(places[0] - tick)).toBeLessThanOrEqual(1);
			places.length = 0;
			listened(0.5);
			expect(places.length).toBeGreaterThan(5);
			expect(places[places.length - 1] - places[0]).toBeGreaterThan(960 * speed * 0.8);
			expect(places[places.length - 1] - places[0]).toBeLessThan(960 * speed * 1.2);
		}
	});

	it('leave a stopped song where it was sent, whatever the output says it had played', () => {
		const { score, settings } = song(ACOUSTIC_DUO);
		const { midi } = songMidi(score, settings, SOUNDS);
		const { synth, listened, heard } = livePlayer();
		synth.loadSoundFont(soundFile(SOUNDFONT), false);
		synth.loadMidiFile(midi);
		// What the output played just before is reported late: 512 frames, 12 ms.
		const late = new Float32Array(2 * 512);
		synth.play();
		listened(0.5);
		synth.pause();
		const paused = synth.timePosition;
		heard(late);
		expect(synth.timePosition).toBeGreaterThan(paused);
		synth.tickPosition = 960;
		heard(late);
		expect(synth.timePosition).toBeCloseTo(500);
		// Played on from there, it moves.
		synth.play();
		listened(0.5);
		expect(synth.timePosition).toBeGreaterThan(900);
	});

	it('are put in once, however often they are installed', () => {
		const before = rendered(exporterOf(DUO));
		installEffects(alphaTab);
		installEffects(alphaTab);
		expect(rendered(exporterOf(DUO))).toEqual(before);
	});
});
