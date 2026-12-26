import { describe, expect, it, vi } from 'vitest';
import { CONTROLLERS, SLUR_FROM } from '../banks';
import { ACOUSTIC_DUO, GUITAR, SAMPLE_RATE, exporterOf, rendered, side } from '../testing';
import { recordedAt } from './hook';

// hook.ts: how it starts single notes (hammered, pulled, soft ones).

// Each test renders the song through the whole synthesizer: under 2 s here,
// but a shared CI runner can take three times as long.
vi.setConfig({ testTimeout: 30_000 });

describe('a hammered or pulled note', () => {
	const acoustic = GUITAR.replace('30', '25');
	/** The left side of a one-guitar tab, dry. */
	const sound = (notes: string, track = acoustic) =>
		side(rendered(exporterOf(`\\tempo 120\n${track}${notes}`, true)), 0);
	/** The level of a stretch of it, in decibels. */
	const level = (audio: Float32Array, from: number, to: number) => {
		let sum = 0;
		const [first, last] = [Math.round(from * SAMPLE_RATE), Math.round(to * SAMPLE_RATE)];
		for (let i = first; i < last; i++) sum += audio[i] ** 2;
		return 10 * Math.log10(sum / (last - first));
	};

	it('comes in at the level its string has sunk to, not at a fresh note’s', () => {
		// A hammer-on half a second after the pick, and the string's level just before it.
		const audio = sound(':4 5.3{h} :2 7.3 r |');
		const before = level(audio, 0.46, 0.495);
		const hammered = level(audio, 0.52, 0.56);
		expect(hammered - before).toBeLessThan(2);
		expect(hammered - before).toBeGreaterThan(-6);
		// Picked instead, the second note is well above it.
		const picked = sound(':4 5.3 :2 7.3 r |');
		expect(level(picked, 0.52, 0.56) - level(picked, 0.46, 0.495)).toBeGreaterThan(5);
	});

	it('is softer the longer its string has rung', () => {
		const soon = sound(':16 5.3{h} :2 7.3 r r |');
		const late = sound(':4 5.3{h} :2 7.3 r |');
		expect(level(late, 0.52, 0.72)).toBeLessThan(level(soon, 0.145, 0.345) - 3);
	});

	it('sounds in every note of a long run, which does not fade away', () => {
		const run = ':8 5.3{h} 7.3{h} 9.3{h} 7.3{h} 5.3{h} 7.3{h} 9.3{h} 7.3 |';
		const audio = sound(run);
		const notes = Array.from({ length: 8 }, (_, i) => level(audio, i / 4 + 0.03, i / 4 + 0.23));
		for (const note of notes.slice(1)) expect(note).toBeGreaterThan(notes[0] - 16);
		// It has sunk by the fifth note as far as it does.
		expect(Math.min(...notes.slice(6))).toBeGreaterThan(Math.min(...notes.slice(4, 6)) - 2);
	});

	it('lets a trill sink as its string does, and no further than a guitarist’s', () => {
		const audio = sound(':1 5.3{tr 7 16} |');
		const eighths = Array.from({ length: 8 }, (_, i) => level(audio, i / 4, (i + 1) / 4));
		expect(eighths[7]).toBeLessThan(eighths[0] - 3);
		expect(eighths[7]).toBeGreaterThan(eighths[0] - 12);
		expect(Math.abs(eighths[7] - eighths[5])).toBeLessThan(2);
	});

	it('comes in duller than a picked note', () => {
		/** How bright the first 20 ms of every second note are, over two bars of pairs on four strings. */
		const brightness = (first: string) => {
			const pairs = [3, 2, 4, 1].map((string) => `5.${string}${first} 7.${string}`);
			const audio = sound(`:4 ${pairs.slice(0, 2).join(' ')} | ${pairs.slice(2).join(' ')} |`);
			let sum = 0;
			for (let pair = 0; pair < 4; pair++) {
				const from = Math.round((pair + 0.505) * SAMPLE_RATE);
				for (let i = from; i < from + 0.02 * SAMPLE_RATE; i++)
					sum += (audio[i] - audio[i - 1]) ** 2;
			}
			return sum;
		};
		expect(brightness('{h}')).toBeLessThan(brightness('') / 2);
	});

	it('comes in as softly as a slide has left its string', () => {
		for (const string of [2, 4, 6]) {
			const audio = sound(`:8 13.${string}{sl} 5.${string}{h} :2 7.${string} :4 r |`);
			expect(level(audio, 0.51, 0.55) - level(audio, 0.46, 0.495)).toBeLessThan(2);
		}
	});

	it('does not jump out of its line after a note that has nearly died away', () => {
		// Four seconds after the pick, on a clean guitar's second and third strings.
		const clean = GUITAR.replace('30', '27');
		for (const string of [2, 3]) {
			for (const [from, to] of [
				[5, 7],
				[7, 5]
			]) {
				const audio = sound(
					`:1 ${from}.${string} | -.${string}{h} | :2 ${to}.${string} r |`,
					clean
				);
				const rises = level(audio, 4.02, 4.06) - level(audio, 3.96, 3.995);
				expect(rises).toBeLessThan(8);
			}
		}
	});

	it('is no louder than a pick where its sample is a short one', () => {
		// General MIDI's muted guitar: late in its sample there is only a tail, which is not turned up.
		const muted = GUITAR.replace('30', '28');
		for (const length of [8, 4, 2]) {
			const at = 2 / length;
			const [hammered, picked] = ['{h}', ''].map((slur) =>
				sound(`:${length} 5.4${slur} 7.4 | r |`, muted)
			);
			expect(level(hammered, at, at + 0.2)).toBeLessThan(level(picked, at, at + 0.2));
			expect(level(hammered, at, at + 0.2)).toBeGreaterThan(level(picked, at, at + 0.2) - 16);
		}
	});

	it('leaves no gap and no click where it takes over', () => {
		// A pull-off and a hammer-on: around the join, no 2 ms far under or over the string's own.
		for (const pair of [':8 7.3{h} :2 5.3 r r |', ':8 5.3{h} :2 7.3 r r |']) {
			const audio = sound(pair);
			const parts = Array.from({ length: 12 }, (_, i) =>
				level(audio, 0.23 + i * 0.005, 0.24 + i * 0.005)
			);
			expect(Math.max(...parts) - Math.min(...parts)).toBeLessThan(9);
		}
	});

	it('takes over from its string’s voice, as far into its sample', () => {
		const { synthesizer } = exporterOf(ACOUSTIC_DUO, true);
		interface Voice {
			playingPreset: number;
			playingKey: number;
			sourceSamplePosition: number;
			region: { offset: number; sampleRate: number };
		}
		const synth = synthesizer as {
			presets: { presetNumber: number; bank: number }[];
			_voices: Voice[];
			_channels: { channelList: { presetIndex: number }[] };
			channelMidiControl: (channel: number, controller: number, value: number) => void;
			channelNoteOn: (channel: number, key: number, velocity: number) => void;
		};
		const preset = synth.presets.findIndex(
			(candidate) => candidate.presetNumber === 25 && candidate.bank === 0
		);
		synth._channels.channelList[0].presetIndex = preset;
		const playing = (key: number) =>
			synth._voices.filter((voice) => voice.playingPreset === preset && voice.playingKey === key);
		const seconds = (voice: Voice) => voice.sourceSamplePosition / voice.region.sampleRate;

		synth.channelNoteOn(0, 60, 0.75);
		const [old] = playing(60);
		old.sourceSamplePosition = 0.2 * old.region.sampleRate;
		synth.channelMidiControl(0, CONTROLLERS.hammer, SLUR_FROM - 2);
		synth.channelNoteOn(0, 62, 0.75);
		const [joined] = playing(62);
		// At the moment of the wave that joins best: within a period of it.
		expect(seconds(joined)).toBeGreaterThanOrEqual(0.2);
		expect(seconds(joined)).toBeLessThan(0.2 + 1 / 290);

		// Said once: the next note is picked.
		synth.channelNoteOn(0, 64, 0.75);
		expect(seconds(playing(64)[0])).toBe(0);
	});
});

describe('a softer note of an acoustic guitar', () => {
	/** How much of a note's first 0.3 s is in its top end (what changes fastest from frame to frame). */
	const brightness = (program: number, dynamic: string) => {
		const tab = `\\tempo 120\n${GUITAR.replace('30', String(program))}:2 5.3{dy ${dynamic}} r |`;
		const audio = side(rendered(exporterOf(tab, true)), 0);
		let top = 0;
		let all = 0;
		for (let i = Math.round(0.01 * SAMPLE_RATE); i < 0.3 * SAMPLE_RATE; i++) {
			top += (audio[i] - 3 * audio[i - 1] + 3 * audio[i - 2] - audio[i - 3]) ** 2;
			all += audio[i] ** 2;
		}
		return top / all;
	};

	it('is duller, not only quieter', () => {
		for (const program of [24, 25]) {
			const forte = brightness(program, 'f');
			expect(brightness(program, 'mp')).toBeLessThan(forte * 0.8);
			expect(brightness(program, 'pp')).toBeLessThan(brightness(program, 'mp') * 0.8);
		}
	});

	it('is as bright as the sample at forte and above', () => {
		expect(brightness(24, 'fff')).toBeCloseTo(brightness(24, 'f'), 6);
	});
	it('counts each layer of samples as recorded at the loudest dynamic within it, forte at most', () => {
		// Two layers split at 72: mezzo-piano and forte.
		expect([71, 127].map(recordedAt)).toEqual([63, 95]);
		// Four, split at 40, 72 and 104.
		expect([39, 71, 103, 127].map(recordedAt)).toEqual([31, 63, 95, 95]);
		expect(recordedAt(10)).toBe(15);
	});
});
