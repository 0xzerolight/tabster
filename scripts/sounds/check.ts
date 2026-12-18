// Measures what Tabster's sounds must do, on the SoundFont the app serves and
// through the synthesizer the browser plays:
//
//   node scripts/sounds/run.js check
//
// Each line is one fact with its target; "MISS" marks one that is not met. No
// ear is involved: these are the faults a listener hears as "synthetic" (late
// or identical notes, stops that fade, picked hammer-ons, clipping), in
// numbers. Run by hand after a change to the sounds or the synthesizer.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BasicSoundBank } from 'spessasynth_core';
import { SOUNDFONT, SOUNDS } from '../../src/lib/player/sound-set.ts';
import { voicingOf } from '../../src/lib/player/effects/voicings.ts';
import { attackStart, GROOVE, loadBank, phrase } from './build.ts';
import { pieces, renderAudio, type Audio } from './listen.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SAMPLE_RATE = 44100;
const RECIPE = JSON.parse(readFileSync(path.join(import.meta.dirname, 'tabster.json'), 'utf8')) as {
	loudness: number;
};

/** The guitars and basses with samples of their own, by program. */
const PROGRAMS: [number, string][] = [
	[24, 'nylon'],
	[25, 'steel'],
	[26, 'jazz'],
	[27, 'clean'],
	[29, 'overdrive'],
	[30, 'distortion'],
	[33, 'finger bass'],
	[34, 'pick bass']
];

let misses = 0;

function fact(what: string, value: string, met: boolean, target: string): void {
	if (!met) misses++;
	console.log(`${met ? 'ok  ' : 'MISS'} ${what.padEnd(34)} ${value.padEnd(26)} target ${target}`);
}

const decibels = (ratio: number) => 10 * Math.log10(ratio);

/** A rendering's two channels as one. */
function mono(audio: Audio): Float32Array {
	const length = audio.chunks.reduce((sum, chunk) => sum + chunk.length, 0) / 2;
	const out = new Float32Array(length);
	let at = 0;
	for (const chunk of audio.chunks) {
		for (let i = 0; i + 1 < chunk.length; i += 2) out[at++] = (chunk[i] + chunk[i + 1]) / 2;
	}
	return out;
}

/** The mean power of a stretch of audio, given in seconds. */
function power(audio: Float32Array, from: number, to: number): number {
	const start = Math.round(from * SAMPLE_RATE);
	const end = Math.min(audio.length, Math.round(to * SAMPLE_RATE));
	let sum = 0;
	for (let i = start; i < end; i++) sum += audio[i] * audio[i];
	return sum / Math.max(1, end - start);
}

/** The same, of the audio's changes from sample to sample: what is bright in it, like a pick's click. */
function brightPower(audio: Float32Array, from: number, to: number): number {
	const start = Math.max(1, Math.round(from * SAMPLE_RATE));
	const end = Math.min(audio.length, Math.round(to * SAMPLE_RATE));
	let sum = 0;
	for (let i = start; i < end; i++) sum += (audio[i] - audio[i - 1]) ** 2;
	return sum / Math.max(1, end - start);
}

/** The power of the top end only: of what changes fastest from frame to frame. */
function topPower(audio: Float32Array, from: number, to: number): number {
	const start = Math.max(3, Math.round(from * SAMPLE_RATE));
	const end = Math.min(audio.length, Math.round(to * SAMPLE_RATE));
	let sum = 0;
	for (let i = start; i < end; i++)
		sum += (audio[i] - 3 * audio[i - 1] + 3 * audio[i - 2] - audio[i - 3]) ** 2;
	return sum / Math.max(1, end - start);
}

const guitar = (program: number, notes: string, tempo = 120) => {
	const bass = program >= 32 && program <= 39;
	return `\\tempo ${tempo}
\\track "Probe" { instrument ${program} }
\\staff { tabs }
\\tuning ${bass ? '(G2 D2 A1 E1)' : '(E4 B3 G3 D3 A2 E2)'}
${notes}`;
};

const drums = (notes: string, tempo = 120) => `\\tempo ${tempo}
\\track "Probe" { instrument percussion }
\\staff { score }
\\clef neutral
\\articulation defaults
${notes}`;

/**
 * How far a sound two seconds into a rendering is from a copy of the one at
 * its start, in decibels, at the shift that fits best (the synthesizer starts
 * notes on its blocks of 64 samples).
 */
function apart(audio: Float32Array): number {
	const second = Math.round(2 * SAMPLE_RATE);
	const length = Math.round(0.2 * SAMPLE_RATE);
	let signal = 0;
	for (let i = 0; i < length; i++) signal += audio[i] ** 2;
	let closest = Infinity;
	for (let shift = -128; shift <= 128; shift++) {
		let difference = 0;
		for (let i = 0; i < length; i++) difference += (audio[second + shift + i] - audio[i]) ** 2;
		closest = Math.min(closest, difference);
	}
	return decibels(closest / signal);
}

/** When each sample of a program's own sound, of every take, starts its attack (build.ts `attackStart`), in milliseconds. */
function attacks(bank: BasicSoundBank, program: number): number[] {
	const banks = SOUNDS[program]?.banks.plain ?? [0];
	const presets = bank.presets.filter(
		(preset) => !preset.isGMGSDrum && preset.program === program && banks.includes(preset.bankMSB)
	);
	if (presets.length === 0) throw new Error(`no preset for program ${program}`);
	const samples = new Set(
		presets.flatMap((preset) =>
			preset.zones.flatMap((zone) => zone.instrument.zones.map((inner) => inner.sample))
		)
	);
	return [...samples]
		.map((sample) => {
			const start = attackStart(sample.getAudioData(), sample.sampleRate);
			return (start / sample.sampleRate) * 1000;
		})
		.sort((a, b) => a - b);
}

export async function main(): Promise<void> {
	await BasicSoundBank.ready;
	const file = path.join(ROOT, 'static', SOUNDFONT);
	const soundFont = new Uint8Array(readFileSync(file));
	const bank = loadBank(file);
	// The instrument alone: no room, whose tail would cover a stop.
	const play = (alphaTex: string) =>
		mono(renderAudio(alphaTex, [soundFont], SOUNDS, { dry: true }));
	console.log(`${SOUNDFONT}: ${(soundFont.length / 1e6).toFixed(1)} MB\n`);

	for (const [program, name] of PROGRAMS) {
		const starts = attacks(bank, program);
		const middle = starts[Math.floor(starts.length / 2)];
		const near = starts.filter((start) => Math.abs(start - middle) <= 1).length;
		// A few attacks come in two steps, and the codec decides which one counts.
		fact(
			`${name}: attacks start`,
			`${near} of ${starts.length} at ${middle.toFixed(1)} ms ±1 (${starts[0].toFixed(1)} to ${starts[starts.length - 1].toFixed(1)})`,
			near >= starts.length * 0.98,
			'98% within 2 ms'
		);
	}
	console.log();

	// A quarter note at 120 is cut after 0.5 s.
	for (const [program, name] of PROGRAMS) {
		const audio = play(guitar(program, ':4 5.3 r r r |'));
		const left = decibels(power(audio, 0.57, 0.59) / power(audio, 0.46, 0.5));
		fact(`${name}: 80 ms after a stop`, `${left.toFixed(1)} dB`, left <= -40, 'under -40 dB');
	}
	console.log();

	// The same note twice, two seconds apart.
	for (const [program, name] of PROGRAMS) {
		const differs = apart(play(guitar(program, ':4 5.3 r 5.3 r |', 60)));
		fact(
			`${name}: a repeated note differs`,
			`${differs.toFixed(1)} dB`,
			differs > -20,
			'over -20 dB'
		);
	}
	for (const [piece, name] of [
		['KickHit', 'kick'],
		['SnareHit', 'snare'],
		['HiHatClosed', 'hi-hat']
	]) {
		const differs = apart(play(drums(`:4 ${piece} r ${piece} r |`, 60)));
		fact(
			`${name}: a repeated hit differs`,
			`${differs.toFixed(1)} dB`,
			differs > -20,
			'over -20 dB'
		);
	}
	console.log();

	// The second note of a pair, hammered on and picked: the 20 ms from where a
	// picked note's attack starts (samples keep 4 ms before it; a hammered-on
	// one starts past them). Not through an amp that clips: it evens out how
	// hard and how bright a note comes in, as a real one does.
	for (const [program, name] of PROGRAMS.filter(
		([program]) => program < 32 && !voicingOf(program, false).amp?.stages
	)) {
		const picked = play(guitar(program, ':4 5.3 7.3 r r |'));
		const hammered = play(guitar(program, ':4 5.3{h} 7.3 r r |'));
		const softer = decibels(
			brightPower(hammered, 0.505, 0.525) / brightPower(picked, 0.505, 0.525)
		);
		fact(`${name}: a hammer-on's attack`, `${softer.toFixed(1)} dB`, softer <= -3, 'under -3 dB');
	}
	console.log();

	// A note played piano against the same note forte: how much less of it is top end.
	for (const [program, name] of PROGRAMS.filter(([program]) => voicingOf(program, false).duller)) {
		const share = (dynamic: string) => {
			const audio = play(guitar(program, `:2 5.3{dy ${dynamic}} r |`));
			return topPower(audio, 0.01, 0.3) / power(audio, 0.01, 0.3);
		};
		const duller = decibels(share('p') / share('f'));
		fact(`${name}: a soft note's top end`, `${duller.toFixed(1)} dB`, duller <= -3, 'under -3 dB');
	}
	console.log();

	for (const [program, name] of PROGRAMS) {
		const level = renderAudio(phrase(program), [soundFont], null, { dry: true }).loudness;
		fact(
			`${name}: loudness`,
			`${level.toFixed(1)} LUFS`,
			Math.abs(level - RECIPE.loudness) <= 1,
			`${RECIPE.loudness} ±1`
		);
	}
	const kit = renderAudio(GROOVE, [soundFont], null, { dry: true }).loudness;
	fact(
		'kit: loudness',
		`${kit.toFixed(1)} LUFS`,
		Math.abs(kit - RECIPE.loudness) <= 1,
		`${RECIPE.loudness} ±1`
	);
	console.log();

	for (const piece of pieces()) {
		const audio = renderAudio(readFileSync(piece.file, 'utf8'), [soundFont], SOUNDS);
		fact(
			`${piece.name}: peak`,
			`${audio.peak.toFixed(2)}, ${(audio.decoded / 1e6).toFixed(0)} MB, ${audio.speed.toFixed(0)}x`,
			audio.peak <= 1,
			'at most 1.00'
		);
	}
	console.log();

	const chords =
		':8 (0.6 2.5 2.4) (0.6 2.5 2.4) (3.6 5.5 5.4) (3.6 5.5 5.4) (5.6 7.5 7.4) (5.6 7.5 7.4) (3.6 5.5 5.4) (3.6 5.5 5.4) | '.repeat(
			8
		);
	const four = Array.from({ length: 4 }, (_, i) =>
		guitar(30, chords)
			.replace('"Probe"', `"Guitar ${i + 1}"`)
			.replace(/^\\tempo.*\n/, i === 0 ? '$&' : '')
	).join('\n');
	const speed = renderAudio(four, [soundFont], SOUNDS).speed;
	fact('four distorted guitars', `${speed.toFixed(0)}x real time`, speed >= 20, 'at least 20x');

	console.log(`\n${misses} missed`);
}
