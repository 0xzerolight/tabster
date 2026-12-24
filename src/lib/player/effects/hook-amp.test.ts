import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it, vi } from 'vitest';
import { SOUNDFONT, SOUNDS, TRIMS } from '../sound-set';
import { songExporter, songMidi } from '../synth-export';
import {
	MIX,
	SAMPLE_RATE,
	exporterOf,
	farthest,
	peak,
	rendered,
	side,
	song,
	soundFile
} from '../testing';
import { Amp } from './amp';
import { effectsOf } from './hook';
import { voicingOf } from './voicings';

// hook.ts: the amp an electric guitar's track plays through.

// Each test renders the song through the whole synthesizer: under 2 s here,
// but a shared CI runner can take three times as long.
vi.setConfig({ testTimeout: 30_000 });

/** A distorted guitar alone, playing `notes`. */
const driven = (notes: string, properties = '') => `\\tempo 120
\\track "Guitar" { instrument 30 ${properties} }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
${notes}`;
/** A3 and the E4 above it: a fifth, whose difference tone is the A an octave below (110 Hz). */
const ROOT = '2.3';
const FIFTH = '0.1';
const GROWL = 110;

/** The level of one frequency in the left side, from 0.15 s to 0.9 s, in decibels. */
function levelAt(audio: Float32Array, hertz: number): number {
	const left = side(audio, 0);
	const from = Math.round(0.15 * SAMPLE_RATE);
	const to = Math.min(left.length, Math.round(0.9 * SAMPLE_RATE));
	let re = 0;
	let im = 0;
	for (let i = from; i < to; i++) {
		re += left[i] * Math.cos((2 * Math.PI * hertz * i) / SAMPLE_RATE);
		im += left[i] * Math.sin((2 * Math.PI * hertz * i) / SAMPLE_RATE);
	}
	return 20 * Math.log10((2 * Math.hypot(re, im)) / (to - from) + 1e-12);
}

/** alphaTab's synthesizer, as far as the mixer reaches into it. */
interface Synth {
	masterVolume: number;
	channelSetMute(channel: number, mute: boolean): void;
	channelSetSolo(channel: number, solo: boolean): void;
	channelSetMixVolume(channel: number, volume: number): void;
}

describe('an electric guitar’s amp', () => {
	const chord = rendered(exporterOf(driven(`:2 (${ROOT} ${FIFTH}) r |`), true));
	/** The same two notes from two guitars, each through an amp of its own. */
	const apart = rendered(
		exporterOf(
			`${driven(`:2 ${ROOT} r |`)}\n${driven(`:2 ${FIFTH} r |`).replace('\\tempo 120\n', '')}`,
			true
		)
	);

	it('distorts a track’s notes together, as one guitar’s', () => {
		expect(peak(chord)).toBeGreaterThan(0.05);
		expect(levelAt(chord, GROWL)).toBeGreaterThan(levelAt(apart, GROWL) + 10);
	});

	it('takes a bent note with the notes held beside it, though alphaTab plays it on another channel', () => {
		const tab = driven(`:2 (${ROOT} ${FIFTH}{b (0 0)}) r |`);
		const { score, settings } = song(tab);
		const channels = new Set<number>();
		for (const event of songMidi(score, settings, SOUNDS).midi.tracks[0].events) {
			if (event instanceof alphaTab.midi.NoteOnEvent) channels.add(event.channel);
		}
		expect(channels.size).toBe(2);
		const bent = rendered(exporterOf(tab, true));
		expect(levelAt(bent, GROWL)).toBeGreaterThan(levelAt(apart, GROWL) + 10);
	});

	it('comes before the volumes: turning a track or the song down changes nothing but the level', () => {
		const tab = driven(`:2 (${ROOT} ${FIFTH}) r |`);
		const quiet = (trackVolume: number, masterVolume: number) => {
			const { score, settings } = song(tab);
			return rendered(
				songExporter(
					score,
					settings,
					[soundFile(SOUNDFONT)],
					{ ...MIX, masterVolume, trackVolume: new Map([[0, trackVolume]]) },
					SOUNDS,
					{ dry: true }
				)
			);
		};
		const full = quiet(1, 1);
		const scaled = (audio: Float32Array, by: number) => audio.map((value) => value * by);
		expect(farthest(scaled(quiet(0.25, 1), 4), full)).toBeLessThan(peak(full) * 1e-3);
		expect(farthest(scaled(quiet(1, 0.5), 2), full)).toBeLessThan(peak(full) * 1e-3);
		expect(full).toEqual(chord);
	});

	it('comes before the track’s place between the speakers', () => {
		const left = rendered(exporterOf(driven(`:2 (${ROOT} ${FIFTH}) r |`, 'balance 0'), true));
		expect(peak(side(left, 1))).toBeLessThan(peak(side(left, 0)) * 1e-3);
		const centred = side(chord, 0).map((value) => value * Math.SQRT2);
		expect(farthest(side(left, 0), centred)).toBeLessThan(peak(centred) * 1e-3);
	});

	it('is silent for a muted track', () => {
		const exporter = exporterOf(driven(`:2 (${ROOT} ${FIFTH}) r |`), true);
		const synthesizer = exporter.synthesizer as {
			channelSetMute(channel: number, mute: boolean): void;
		};
		for (let channel = 0; channel < 16; channel++) synthesizer.channelSetMute(channel, true);
		expect(peak(rendered(exporter))).toBe(0);
	});

	it('rests while its track cannot be heard, and starts from rest when it is again', () => {
		const held = driven(`:1 (${ROOT} ${FIFTH}) |`);
		const run = vi.spyOn(Amp.prototype, 'run');
		/** The song's first quarter second heard, the next without its track, the next heard again: each with how often the amp ran. */
		const parts = (off: (synth: Synth) => void, on: (synth: Synth) => void) => {
			const exporter = exporterOf(held, true);
			const synth = exporter.synthesizer as Synth;
			const part = (milliseconds: number) => {
				run.mockClear();
				const audio = exporter.render(milliseconds)!.samples;
				return { audio, runs: run.mock.calls.length };
			};
			const first = part(250);
			off(synth);
			const without = part(250);
			on(synth);
			return { first, without, again: part(250) };
		};
		const ways: Record<string, (synth: Synth, off: boolean) => void> = {
			muted: (synth, off) => synth.channelSetMute(0, off),
			'beside a solo': (synth, off) => synth.channelSetSolo(5, off),
			'turned down': (synth, off) => synth.channelSetMixVolume(0, off ? 0 : 1),
			'with the song turned down': (synth, off) => (synth.masterVolume = off ? 0 : 1)
		};
		for (const [name, turn] of Object.entries(ways)) {
			const off = (synth: Synth) => turn(synth, true);
			const on = (synth: Synth) => turn(synth, false);
			const { first, without, again } = parts(off, on);
			expect(first.runs, name).toBeGreaterThan(0);
			expect(without.runs, name).toBe(0);
			expect(peak(without.audio), name).toBe(0);
			expect(peak(again.audio), name).toBeGreaterThan(0.05);
			// As from an amp that never heard the first quarter second.
			expect(again.audio, name).toEqual(
				parts((synth) => (off(synth), effectsOf(synth).clear()), on).again.audio
			);
		}
		run.mockRestore();
	});

	it('gives way to another amp set for its program, on the sound bench', () => {
		const through = (program: number) => {
			const { score, settings } = song(driven(`:2 (${ROOT} ${FIFTH}) r |`));
			const amp = voicingOf(program, false).amp!;
			return rendered(
				songExporter(score, settings, [soundFile(SOUNDFONT)], MIX, SOUNDS, {
					dry: true,
					amps: { 30: amp }
				})
			);
		};
		expect(farthest(through(30), chord)).toBe(0);
		expect(farthest(through(27), chord)).toBeGreaterThan(peak(chord) / 10);
	});

	it('is levelled after it, by the SoundFont’s trim for its program', () => {
		const { score, settings } = song(driven(`:2 (${ROOT} ${FIFTH}) r |`));
		const louder = rendered(
			songExporter(score, settings, [soundFile(SOUNDFONT)], MIX, SOUNDS, {
				dry: true,
				trims: { 30: (TRIMS[30] ?? 0) + 6.0206 }
			})
		);
		const doubled = chord.map((value) => value * 2);
		expect(farthest(louder, doubled)).toBeLessThan(peak(doubled) * 1e-3);
	});
});
