import { describe, expect, it, vi } from 'vitest';
import { AGE_CONTROLLER, BANKS, LEGATO_AGE, LEGATO_SKIP, MAX_TAKES } from '../banks';
import { SOUNDS } from '../sound-set';
import { ACOUSTIC_DUO, GUITAR, SAMPLE_RATE, exporterOf, rendered, side } from '../testing';
import { recordedAt } from './hook';

// hook.ts: how it starts single notes (legato, hammered, pulled, soft ones).

// Each test renders the song through the whole synthesizer: under 2 s here,
// but a shared CI runner can take three times as long.
vi.setConfig({ testTimeout: 30_000 });

describe('the legato sounds', () => {
	it('start past the pick, the others at their sample’s start', () => {
		const { synthesizer } = exporterOf(ACOUSTIC_DUO, true);
		const presets = (
			synthesizer as {
				presets: {
					presetNumber: number;
					bank: number;
					regions: { offset: number; sampleRate: number }[];
				}[];
			}
		).presets.filter((preset) => preset.presetNumber === 25);
		const isLegato = (preset: { bank: number }) =>
			preset.bank >= BANKS.legato && preset.bank < BANKS.legato + MAX_TAKES;
		const legato = presets.filter(isLegato);
		// One for each take of the guitar's notes.
		expect(legato).toHaveLength(SOUNDS[25].tails?.length ?? 1);
		for (const region of legato.flatMap((preset) => preset.regions)) {
			expect(region.offset).toBe(Math.round(LEGATO_SKIP * region.sampleRate));
		}
		const others = presets.filter((preset) => !isLegato(preset));
		expect(others.length).toBeGreaterThan(1);
		expect(others.every((preset) => preset.regions.every((region) => region.offset === 0))).toBe(
			true
		);
	});

	it('come in duller than a picked note', () => {
		/** How bright the first 20 ms of every second note are, over two bars of pairs on four strings. */
		const brightness = (first: string) => {
			const pairs = [3, 2, 4, 1].map((string) => `5.${string}${first} 7.${string}`);
			const tab = `\\tempo 120\n${GUITAR.replace('30', '25')}:4 ${pairs.slice(0, 2).join(' ')} | ${pairs.slice(2).join(' ')} |`;
			const audio = side(rendered(exporterOf(tab, true)), 0);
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
});

describe('a hammered or pulled note', () => {
	const acoustic = GUITAR.replace('30', '25');
	/** The left side of a one-guitar tab, dry. */
	const sound = (notes: string) =>
		side(rendered(exporterOf(`\\tempo 120\n${acoustic}${notes}`, true)), 0);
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
		expect(Math.min(...notes.slice(4))).toBeGreaterThan(Math.max(...notes.slice(1, 4)) - 6);
	});

	it('leaves a trill as loud as it was from first to last', () => {
		const audio = sound(':1 5.3{tr 7 16} |');
		const quarters = Array.from({ length: 8 }, (_, i) => level(audio, i / 4, (i + 1) / 4));
		expect(Math.max(...quarters) - Math.min(...quarters)).toBeLessThan(4);
	});

	it('starts its voices further into their samples, and the next note’s where they start', () => {
		const { synthesizer } = exporterOf(ACOUSTIC_DUO, true);
		const synth = synthesizer as {
			presets: { presetNumber: number; bank: number }[];
			_voices: {
				playingPreset: number;
				sourceSamplePosition: number;
				region: { offset: number; sampleRate: number };
			}[];
			_channels: { channelList: { presetIndex: number }[] };
			channelMidiControl: (channel: number, controller: number, value: number) => void;
			channelNoteOn: (channel: number, key: number, velocity: number) => void;
		};
		const preset = synth.presets.findIndex(
			(candidate) => candidate.presetNumber === 25 && candidate.bank === BANKS.legato
		);
		synth._channels.channelList[0].presetIndex = preset;
		const started = (key: number) => {
			const before = new Set(synth._voices.filter((voice) => voice.playingPreset === preset));
			synth.channelNoteOn(0, key, 0.75);
			return synth._voices.filter((voice) => voice.playingPreset === preset && !before.has(voice));
		};
		synth.channelMidiControl(0, AGE_CONTROLLER, 127);
		const aged = started(62);
		expect(aged.length).toBeGreaterThan(0);
		for (const voice of aged) {
			expect(voice.sourceSamplePosition - voice.region.offset).toBe(
				Math.round(LEGATO_AGE * voice.region.sampleRate)
			);
		}
		const fresh = started(64);
		expect(fresh.length).toBeGreaterThan(0);
		for (const voice of fresh) expect(voice.sourceSamplePosition).toBe(voice.region.offset);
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
