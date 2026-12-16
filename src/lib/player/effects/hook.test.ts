import * as alphaTab from '@coderline/alphatab';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SOUNDFONT, VARIANTS } from '../sound-set';
import { songExporter, songMidi, type SongExporter } from '../synth-export';
import { effectsOf, installEffects, silentOutput } from './hook';
import { CEILING } from './limiter';

// The effects inside alphaTab's synthesizer, with Tabster's SoundFont: these
// play through every internal of alphaTab's that hook.ts wraps.

const SAMPLE_RATE = 44100;
const soundFont = new Uint8Array(
	readFileSync(new URL(`../../../../static${SOUNDFONT}`, import.meta.url))
);
const mix = {
	sampleRate: SAMPLE_RATE,
	masterVolume: 1,
	trackVolume: new Map<number, number>(),
	trackPitch: new Map<number, number>()
};

const GUITAR = `\\track "Guitar" { instrument 30 }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
`;
const BASS = `\\track "Bass" { instrument 33 }
\\staff { tabs }
\\tuning (G2 D2 A1 E1)
`;
/** A bar of a guitar over a bass, a bent note among the guitar's. */
const DUO = `\\tempo 120
${GUITAR}:4 (0.6 2.5 2.4) 5.3{b (0 4)} (3.6 5.5) r |
${BASS}:4 0.4 0.4 3.4 r |`;

function song(alphaTex: string) {
	const settings = new alphaTab.Settings();
	return { settings, score: alphaTab.importer.ScoreLoader.loadAlphaTex(alphaTex, settings) };
}

function exporterOf(alphaTex: string, dry = false, volume = 1): SongExporter {
	const { score, settings } = song(alphaTex);
	return songExporter(
		score,
		settings,
		[soundFont],
		{ ...mix, masterVolume: volume },
		VARIANTS,
		dry
	);
}

function join(chunks: Float32Array[]): Float32Array {
	const out = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
	let at = 0;
	for (const chunk of chunks) {
		out.set(chunk, at);
		at += chunk.length;
	}
	return out;
}

function rendered(exporter: SongExporter): Float32Array {
	const chunks: Float32Array[] = [];
	for (let chunk = exporter.render(500); chunk; chunk = exporter.render(500)) {
		chunks.push(chunk.samples);
	}
	return join(chunks);
}

const peak = (audio: Float32Array) =>
	audio.reduce((max, value) => Math.max(max, Math.abs(value)), 0);

function farthest(a: Float32Array, b: Float32Array): number {
	let most = 0;
	for (let i = 0; i < Math.min(a.length, b.length); i++)
		most = Math.max(most, Math.abs(a[i] - b[i]));
	return most;
}

describe('the synthesizer’s effects', () => {
	it('gather each track’s voices without changing the sound', () => {
		const plain = exporterOf(DUO, true);
		effectsOf(plain.synthesizer).enabled = false;
		const untouched = rendered(plain);
		const gathered = rendered(exporterOf(DUO, true));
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
			const { midi, generator } = songMidi(score, settings, VARIANTS);
			const options = new alphaTab.synth.AudioExportOptions();
			options.sampleRate = SAMPLE_RATE;
			options.metronomeVolume = 1;
			options.soundFonts = [soundFont];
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
		const { midi } = songMidi(score, settings, VARIANTS);
		const chunks: Float32Array[] = [];
		let ready = () => {};
		let request = () => {};
		const none = { on: () => () => {}, off: () => {} };
		const output = {
			...silentOutput(SAMPLE_RATE),
			ready: { ...none, on: (handler: () => void) => ((ready = handler), () => {}) },
			sampleRequest: { ...none, on: (handler: () => void) => ((request = handler), () => {}) },
			addSamples: (samples: Float32Array) => chunks.push(samples)
		} as unknown as alphaTab.synth.ISynthOutput;
		const synth = new alphaTab.synth.AlphaSynth(output, 500);
		ready();
		synth.loadSoundFont(soundFont, false);
		synth.loadMidiFile(midi);
		expect(synth.play()).toBe(true);
		// As the player's worker does: a request for each buffer the output has room for.
		do request();
		while (chunks[chunks.length - 1].length > 0);

		const live = join(chunks);
		const exported = rendered(exporterOf(DUO));
		expect(live.length).toBeGreaterThan(SAMPLE_RATE);
		expect(peak(live)).toBeGreaterThan(0.05);
		expect(live).toEqual(exported.subarray(0, live.length));
	});

	it('are put in once, however often they are installed', () => {
		const before = rendered(exporterOf(DUO));
		installEffects(alphaTab);
		installEffects(alphaTab);
		expect(rendered(exporterOf(DUO))).toEqual(before);
	});
});
