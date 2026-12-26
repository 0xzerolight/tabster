// Measures what Tabster's sounds must do, on the files the app serves (the
// SoundFont and every pack) and through the synthesizer the browser plays:
//
//   node scripts/sounds/run.js check                          the app's sounds
//   node scripts/sounds/run.js check <a.sf3>[+<pack.sf3>…]    a candidate's
//
// Each line is one fact with its target; "MISS" marks one that is not met. No
// ear is involved: these are the faults a listener hears as "synthetic" (late
// or identical notes, stops that fade, picked hammer-ons, pitch that moves in
// steps, clipping), in numbers. Where a guitarist's playing was measured
// (`run.js reference` keeps it), its lower quarter, middle and upper quarter
// stand beside Tabster's. Run by hand after a change to the sounds or the
// synthesizer.

import * as alphaTab from '@coderline/alphatab';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BasicSoundBank } from 'spessasynth_core';
import { BEND_CENTRE, SEMITONE } from '../../src/lib/player/bends.ts';
import { Amp, type AmpSettings } from '../../src/lib/player/effects/amp.ts';
import { Biquad } from '../../src/lib/player/effects/filters.ts';
import { SOUND_FILES } from '../../src/lib/player/sound-files.ts';
import type { SoundTable } from '../../src/lib/player/realism.ts';
import { SOUNDFONT, SOUNDS, TRIMS } from '../../src/lib/player/sound-set.ts';
import { livePlayer, pitchesAt, Q, rewrittenMidi, side } from '../../src/lib/player/testing.ts';
import { voicingOf } from '../../src/lib/player/effects/voicings.ts';
import { slideSeconds } from '../../src/lib/player/moves.ts';
import { familyOf, touchOf } from '../../src/lib/player/families.ts';
import {
	attackStart,
	GROOVE,
	loadBank,
	phrase,
	strengths,
	struckLevel,
	type Recipe
} from './build.ts';
import type { Kit } from '../../src/lib/player/banks.ts';
import { pieces, renderAudio, type Audio } from './listen.ts';
import { measured, spread, track, vibratoOf } from './reference.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const SAMPLE_RATE = 44100;
const RECIPE = JSON.parse(
	readFileSync(path.join(import.meta.dirname, 'tabster.json'), 'utf8')
) as Recipe;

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

/** The other instruments with samples of their own: each part of the recipe, by its first program. */
const OTHERS = RECIPE.melodic
	.filter(
		(part) => !part.sound && !part.direct && !PROGRAMS.some(([own]) => own === part.programs[0])
	)
	.map((part) => ({ part, program: part.programs[0], name: part.name.toLowerCase() }));

/** One note of a program, held for twelve seconds, at a dynamic. */
const held = (program: number, dynamic = 'f') => {
	const octave = /C(\d)/.exec(phrase(program))?.[1] ?? '4';
	return `\\tempo 20
\\track "Probe" { instrument ${program} }
\\staff { score }
:1 G${octave}{dy ${dynamic}} |`;
};

/**
 * How far the sharpest 3 ms of a stretch's top end stand out of its middle
 * ones, and how far they are under the whole stretch's power, in decibels: a
 * loop that does not join shows as a click, a few milliseconds far brighter
 * than what is around them, and is heard if it is not far under the note.
 */
function sharpest(audio: Float32Array, from: number, to: number): { over: number; under: number } {
	const powers: number[] = [];
	for (let at = from; at + 0.003 <= to; at += 0.0015) powers.push(topPower(audio, at, at + 0.003));
	const sorted = [...powers].sort((a, b) => a - b);
	const most = sorted[sorted.length - 1];
	return {
		over: decibels(most / Math.max(sorted[Math.floor(sorted.length / 2)], 1e-20)),
		under: decibels(most / power(audio, from, to))
	};
}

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

/** The loudest 20 ms starting within a stretch, as a power. */
function loudest(audio: Float32Array, from: number, to: number): number {
	let most = 0;
	for (let at = from; at <= to; at += 0.005) most = Math.max(most, power(audio, at, at + 0.02));
	return most;
}

/**
 * How far what an amp adds that belongs to no note is under the note and its
 * overtones, in decibels, for one tone of a whole number of hertz: over one
 * second, in which the tone and each overtone fit a whole number of times.
 */
function offPitch(settings: AmpSettings, hertz: number): number {
	const audio = new Float64Array(Math.round(1.2 * SAMPLE_RATE));
	for (let i = 0; i < audio.length; i++) {
		audio[i] = 0.3 * Math.sin((2 * Math.PI * hertz * i) / SAMPLE_RATE);
	}
	new Amp(SAMPLE_RATE, settings).run(audio, audio.length);
	const out = audio.subarray(Math.round(0.2 * SAMPLE_RATE));
	let total = 0;
	for (let i = 0; i < SAMPLE_RATE; i++) total += out[i] ** 2;
	let overtones = 0;
	for (let tone = hertz; tone < SAMPLE_RATE / 2; tone += hertz) {
		let re = 0;
		let im = 0;
		for (let i = 0; i < SAMPLE_RATE; i++) {
			re += out[i] * Math.cos((2 * Math.PI * tone * i) / SAMPLE_RATE);
			im += out[i] * Math.sin((2 * Math.PI * tone * i) / SAMPLE_RATE);
		}
		overtones += (2 * (re * re + im * im)) / SAMPLE_RATE;
	}
	return decibels(Math.max(total - overtones, 1e-20) / overtones);
}

/** Seconds from a tab's start until its one note's pitch first passes a pitch, going either way. */
function reaches(notes: string, pitch: number): number {
	const midi = rewrittenMidi(30, notes);
	const first = pitchesAt(midi, 0)[0];
	for (let tick = 0; tick < 8 * Q; tick++) {
		const now = pitchesAt(midi, tick)[0];
		if (now === undefined) break;
		if (first < pitch ? now >= pitch : now <= pitch) return tick / (2 * Q);
	}
	return NaN;
}

/** The largest step, in cents, between two of a tab's pitch bends that follow each other at different ticks. */
function largestStep(notes: string): number {
	const { NoteBendEvent, PitchBendEvent } = alphaTab.midi;
	const midi = rewrittenMidi(30, notes);
	let largest = 0;
	for (const wheel of [false, true]) {
		const bends = midi.events
			.filter((event) => event instanceof (wheel ? PitchBendEvent : NoteBendEvent))
			.map((event) => {
				const value = (event as alphaTab.midi.NoteBendEvent).value;
				return {
					tick: event.tick,
					cents: wheel ? ((value - 8192) / 512) * 100 : ((value - BEND_CENTRE) / SEMITONE) * 100
				};
			});
		for (let i = 1; i < bends.length; i++) {
			if (bends[i].tick === bends[i - 1].tick) continue;
			largest = Math.max(largest, Math.abs(bends[i].cents - bends[i - 1].cents));
		}
	}
	return largest;
}

/** A guitarist's measured numbers for one kind of playing, as `reference` keeps them: lower quarter / middle / upper quarter. */
async function real(
	technique: Parameters<typeof measured>[0],
	of: (note: NonNullable<Awaited<ReturnType<typeof measured>>>[number]) => number | undefined,
	digits: number,
	kind?: string
): Promise<string> {
	const notes = await measured(technique, false);
	if (!notes) return 'not measured yet';
	return spread(notes.filter((note) => !kind || note.kind === kind).map(of), digits);
}

/** When each sample of a program's own sound, of every take, starts its attack (build.ts `attackStart`), in milliseconds. */
function attacks(bank: BasicSoundBank, sounds: SoundTable, program: number): number[] {
	const banks = sounds[program]?.banks.plain ?? [0];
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

export async function main([candidate]: string[] = []): Promise<void> {
	await BasicSoundBank.ready;
	// The file every song loads first: the guitars and basses are in it.
	const files = candidate
		? candidate.split('+')
		: [SOUNDFONT, ...SOUND_FILES.filter((file) => file !== SOUNDFONT)].map((file) =>
				path.join(ROOT, 'static', file)
			);
	// A candidate's table is beside its first file (build.ts).
	const { sounds, trims } = candidate
		? (JSON.parse(readFileSync(files[0].replace(/\.sf3$/, '.json'), 'utf8')) as {
				sounds: SoundTable;
				trims: Record<number, number>;
			})
		: { sounds: SOUNDS, trims: TRIMS };
	const soundFonts = files.map((file) => {
		const bytes = new Uint8Array(readFileSync(file));
		console.log(`${path.basename(file)}: ${(bytes.length / 1e6).toFixed(1)} MB`);
		return bytes;
	});
	console.log();
	const bank = loadBank(files[0]);
	// The instrument alone: no room, whose tail would cover a stop.
	const play = (alphaTex: string) =>
		mono(renderAudio(alphaTex, soundFonts, sounds, { dry: true, trims }));

	for (const [program, name] of PROGRAMS) {
		const starts = attacks(bank, sounds, program);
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

	// A hammer-on and a pull-off on each of the six strings, a sixteenth, an
	// eighth, a quarter and a half note after the pick (at a quarter of the
	// speed after two and four seconds too, when a string is all but still: in a
	// guitarist's trills, one on so quiet a string comes in 4 dB above it or more
	// in a quarter of them), beside the level their string had sunk to just before, as
	// reference.ts measures a guitarist's. And their top end: once the finger's
	// own noise is past, beside the string's; and beside the same note picked.
	// Not through an amp that clips.
	const UNCLIPPED = PROGRAMS.filter(([program]) => [24, 25, 27].includes(program));
	const OPEN = [64, 59, 55, 50, 45, 40];
	/** The middle of the six strings' values. */
	const middleOf = (values: number[]) => values.toSorted((a, b) => a - b)[values.length >> 1];
	/** A note's top end alone: what is above its fifth overtone. */
	const topEnd = (audio: Float32Array, key: number) => {
		const hertz = 5 * 440 * 2 ** ((key - 69) / 12);
		const top = audio.slice();
		new Biquad().highPass(SAMPLE_RATE, Math.max(600, Math.min(2500, hertz))).run(top, top.length);
		return top;
	};
	const REST: Record<number, string> = { 16: ':16 r r r :4 r', 8: ':8 r :4 r', 4: ':4 r', 2: '' };
	for (const [technique, frets, least] of [
		['hammer-on', [5, 7], -4],
		['pull-off', [7, 5], -6]
	] as const) {
		const theirs = await real(technique, (note) => note.level, 1);
		const pairs = (program: number, length: number, slur: string, tempo = 120) =>
			play(
				guitar(
					program,
					OPEN.map((_, i) => {
						const [a, b] = frets.map((fret) => `${fret}.${i + 1}`);
						return `:${length} ${a}${slur} :2 ${b} ${REST[length]} |`;
					}).join(' '),
					tempo
				)
			);
		for (const [program, name] of UNCLIPPED) {
			for (const [tempo, lengths, when, most] of [
				[120, [16, 8, 4, 2], '', 0],
				[30, [16, 8], ', at 1/4 speed', 0],
				[30, [4, 2], ', after 2 and 4 s', 6]
			] as const) {
				if (tempo < 120 && program !== 27) continue;
				const levels = lengths.map((length) => {
					const audio = pairs(program, length, '{h}', tempo);
					return middleOf(
						OPEN.map((_, i) => {
							const at = ((i + 1 / length) * 240) / tempo;
							return decibels(loudest(audio, at, at + 0.06) / power(audio, at - 0.04, at - 0.005));
						})
					);
				});
				fact(
					`${name}: a ${technique} beside its string${when}`,
					`${levels.map((level) => level.toFixed(1)).join(' / ')} dB`,
					levels.every((level) => level >= least && level <= most),
					`${least} to ${most} (a guitarist's ${theirs})`
				);
			}
			const tops = [16, 4].map((length) => {
				const [slurred, picked] = ['{h}', ''].map((slur) => pairs(program, length, slur));
				return OPEN.map((open, i) => {
					const at = 2 * i + 2 / length;
					const [mine, theirs] = [slurred, picked].map((audio) => {
						// Each string's bar alone: a filter run over all six would ring on.
						const bar = audio.slice(2 * i * SAMPLE_RATE, 2 * (i + 1) * SAMPLE_RATE);
						return { bar, top: topEnd(bar, open + frets[1]) };
					});
					const from = at - 2 * i;
					return {
						rises: decibels(
							power(mine.top, from + 0.02, from + 0.06) / power(mine.top, from - 0.04, from - 0.005)
						),
						duller: decibels(
							power(mine.top, from, from + 0.1) / power(theirs.top, from, from + 0.1)
						)
					};
				});
			});
			const rises = middleOf(tops[1].map((top) => top.rises));
			fact(
				`${name}: its top end, after a quarter`,
				`${rises.toFixed(1)} dB`,
				rises <= 6,
				'at most 6 dB above the string'
			);
			if (technique === 'hammer-on') continue;
			const duller = tops.map((strings) => middleOf(strings.map((top) => top.duller)));
			fact(
				`${name}: its top end beside a pick's`,
				`${duller.map((by) => by.toFixed(1)).join(' / ')} dB`,
				duller.every((by) => by <= -3),
				'under -3 dB'
			);
		}
	}
	for (const [program, name] of UNCLIPPED) {
		// A finger that hammers a string nobody picked.
		const still = (effect: string) =>
			play(guitar(program, OPEN.map((_, i) => `:4 5.${i + 1}${effect} r r r |`).join(' ')));
		const [hammered, picked] = [still('{lht}'), still('')];
		const under = middleOf(
			OPEN.map((_, i) =>
				decibels(
					power(hammered, 2 * i + 0.03, 2 * i + 0.08) / power(picked, 2 * i + 0.03, 2 * i + 0.08)
				)
			)
		);
		fact(
			`${name}: hammered from nowhere`,
			`${under.toFixed(1)} dB`,
			under >= -6 && under <= -3,
			'-6 to -3 dB beside a pick'
		);
		// What a slide has taken of the string is gone for the hammer-on after it,
		// at once and when the string has had time to die away.
		for (const [length, rest, when, limit] of [
			[8, ':4 r', '', 2],
			[4, '', ', held', 4]
		] as const) {
			const slid = play(
				guitar(
					program,
					OPEN.map(
						(_, i) => `:${length} 13.${i + 1}{sl} 5.${i + 1}{h} :2 7.${i + 1} ${rest} |`
					).join(' ')
				)
			);
			const rises = OPEN.map((_, i) => {
				const at = 2 * i + 4 / length;
				return decibels(loudest(slid, at, at + 0.06) / power(slid, at - 0.04, at - 0.005));
			});
			const most = Math.max(...rises);
			fact(
				`${name}: a hammer-on after a long slide${when}`,
				`${most.toFixed(1)} dB`,
				most <= limit,
				`at most ${limit} dB up`
			);
		}
		// A trill in sixteenths, and a run up and down in eighths: once it has sunk
		// as far as it does, each beat of it beside the picked note's loudest 20 ms.
		// Of 151 trills on EG-IPT's electric guitar, the middle one is 13 dB under
		// its pick after half a second and 15 to 17 from then on; those on the
		// wound strings 9 to 15, on the plain ones 16 to 28.
		const run = (string: number) => {
			const notes = [5, 7, 9, 7, 5, 7, 9, 7].map((fret) => `${fret}.${string}{h}`).join(' ');
			return `:8 ${notes} | ${notes} |`;
		};
		for (const [what, tab, seconds, beat] of [
			['a trill', (string: number) => `:1 5.${string}{tr 7 16} |`, 2, 0.25],
			['a run of slurs', run, 4, 0.25]
		] as const) {
			const audio = play(guitar(program, OPEN.map((_, i) => tab(i + 1)).join(' ')));
			const beats = Array.from({ length: (seconds - 1) / beat }, (_, k) =>
				middleOf(
					OPEN.map((_, i) => {
						const at = seconds * i + 1 + k * beat;
						return decibels(
							loudest(audio, at, at + 0.06) / loudest(audio, seconds * i, seconds * i + 0.06)
						);
					})
				)
			);
			const [low, high] = [Math.min(...beats), Math.max(...beats)];
			fact(
				`${name}: ${what} beside its pick`,
				`${low.toFixed(1)} to ${high.toFixed(1)} dB`,
				low >= -20 && high <= -10,
				'-20 to -10 dB after the first second'
			);
		}
	}
	console.log();

	// Palm mutes on three wound strings, held for two seconds, beside the same
	// notes open. The targets are what these measures give for real ones: a tenth
	// to nine tenths of EG-IPT's electric guitar (sinks 0.18 to 0.26 s, top end
	// -5.7 to -3.1 dB, attack -5.4 to -1.2 dB) and of AG-PT-set's seven acoustic
	// ones (0.1 to 1.2 s, -21 to -2.5 dB, -12 to 5 dB); four distorted guitars
	// (0.7 to 1.3 s, -9.4 to -2.3 dB); two notes of a bass (1.2 and 1.4 s, -3 dB).
	const sinking = (audio: Float32Array, at: number) => {
		const floor = loudest(audio, at, at + 0.06) / 100;
		let after = 0.06;
		while (after < 1.9 && power(audio, at + after, at + after + 0.02) > floor) after += 0.005;
		return after;
	};
	for (const [program, name] of PROGRAMS) {
		const bass = program >= 32;
		// What clips evens out how loud a note is.
		const driven = !!voicingOf(program, false).amp?.stages;
		const three = (effect: string) => {
			const [a, b, c] = (bass ? ['3.4', '3.3', '5.2'] : ['3.6', '3.5', '5.4']).map(
				(note) => note + effect
			);
			return play(guitar(program, `:2 ${a} ${b} | ${c} r |`, 60));
		};
		const [muted, open] = [three('{pm}'), three('')];
		const middle = (of: (at: number) => number) => [0, 2, 4].map(of).sort((a, b) => a - b)[1];
		const sinks = middle((at) => sinking(muted, at));
		const longest = bass ? 1.5 : 0.75;
		fact(
			`${name}: a palm mute sinks by 20 dB`,
			`after ${sinks.toFixed(2)} s`,
			sinks >= 0.18 && sinks <= longest,
			`0.18 to ${longest} s`
		);
		const shine = (audio: Float32Array, at: number) =>
			brightPower(audio, at + 0.05, at + 0.08) / power(audio, at + 0.05, at + 0.08);
		const dull = middle((at) => decibels(shine(muted, at) / shine(open, at)));
		// A nylon string has little top end to lose.
		const most = program === 24 ? -1 : bass ? -2 : driven ? -2 : -5;
		fact(
			`${name}: a palm mute's top end`,
			`${dull.toFixed(1)} dB`,
			dull <= most,
			`under ${most} dB beside an open note`
		);
		if (!driven) {
			const softer = middle((at) =>
				decibels(loudest(muted, at, at + 0.06) / loudest(open, at, at + 0.06))
			);
			fact(
				`${name}: a palm mute's attack`,
				`${softer.toFixed(1)} dB`,
				softer <= -0.5 && softer >= -7,
				'-0.5 to -7 dB beside an open note'
			);
		} else {
			// Eighths at 150: the top end 40 ms before the next, beside the attack's.
			const run = play(guitar(program, ':8 ' + '3.6{pm} '.repeat(8) + '|', 150));
			const falls = [1, 2, 3, 4, 5, 6]
				.map((i) => i * 0.2)
				.map((at) =>
					decibels(
						brightPower(run, at + 0.155, at + 0.19) / brightPower(run, at + 0.004, at + 0.05)
					)
				)
				.sort((a, b) => a - b)[3];
			fact(
				`${name}: a run of palm mutes breathes`,
				`${falls.toFixed(1)} dB`,
				falls <= -4 && falls >= -20,
				'-4 to -20 dB in the top end of each'
			);
		}
		if (program === 27) {
			// Two players' (Guitar-TECHS) sink in 0.10 to 0.13 s there.
			const high = ['5.2', '8.1', '12.1'].map((note) =>
				sinking(play(guitar(program, `:2 ${note}{pm} r |`, 60)), 0)
			);
			fact(
				`${name}: high palm mutes sink by 20 dB`,
				`after ${high.map((after) => after.toFixed(3)).join(' / ')} s`,
				high.every((after) => after >= 0.09 && after <= 0.17),
				'0.09 to 0.17 s'
			);
		}
		const differs = apart(
			play(guitar(program, `:4 ${`${bass ? '3.4' : '3.6'}{pm} r `.repeat(2)}|`, 60))
		);
		fact(
			`${name}: a repeated palm mute differs`,
			`${differs.toFixed(1)} dB`,
			differs > -20,
			'over -20 dB'
		);
	}
	console.log();

	// How pitch moves: in steps too small to hear, and when a hand would move it.
	for (const [what, notes] of [
		['a bend', ':4 7.3{be (0 0 15 4)} r r r |'],
		['a bend and release', ':2 7.3{be (0 0 10 4 20 4 30 0)} r |'],
		['a whammy dip', ':2 7.3{tbe (0 0 15 -4 30 0)} r |']
	]) {
		const step = largestStep(notes);
		fact(`${what}: largest step`, `${step.toFixed(1)} cents`, step <= 4, 'at most 4');
	}
	{
		// From a tenth to nine tenths of the way, as reference.ts times a guitarist's.
		const slide = ':2 5.3{sl} 7.3 |';
		const glide = reaches(slide, 61.8) - reaches(slide, 60.2);
		const theirs = await real('slide', (note) => note.done! - note.start!, 3, 'slide-wholetone');
		fact(
			'a whole-tone slide on a half note',
			`${glide.toFixed(3)} s, from ${reaches(slide, 60.2).toFixed(2)} s`,
			glide <= 0.08,
			`at most 0.08 (a guitarist's ${theirs})`
		);
		// From one fret to the next, and across two: it stands on the fret between.
		const step = reaches(':2 5.3{sl} 6.3 |', 60.9) - reaches(':2 5.3{sl} 6.3 |', 60.1);
		fact('a one-fret slide', `${(step * 1000).toFixed(1)} ms`, step <= 0.012, 'at most 12 ms');
		const midi = rewrittenMidi(30, slide);
		const [from, to] = [60.2, 61.8].map((pitch) => Math.round(reaches(slide, pitch) * 2 * Q));
		const way = Array.from({ length: to - from }, (_, i) => pitchesAt(midi, from + i)[0]);
		const standing = way.filter((at) => Math.abs(at - Math.round(at)) <= 0.2).length / way.length;
		fact(
			'a two-fret slide stands on frets',
			`${(standing * 100).toFixed(0)}% of the way`,
			standing >= 0.7,
			'at least 70%'
		);
		const bend = ':2 7.3{b (0 4)} r |';
		const pushed = reaches(bend, 63.8) - reaches(bend, 62.2);
		fact('a whole-tone bend', `${pushed.toFixed(3)} s`, pushed <= 0.25, 'at most 0.25 s');
		// A low string rings on under a dive of two others, on the track's other channel.
		const dive = rewrittenMidi(30, '\\voice :1 5.6 | \\voice :2 (7.4 7.5){tbe (0 0 60 -8)} r |');
		const [rings, , dives] = pitchesAt(dive, Q / 8).map(
			(pitch, i) => pitch - pitchesAt(dive, Math.round(1.9 * Q))[i]
		);
		fact(
			'a ringing string follows the bar',
			`${rings.toFixed(1)} of ${dives.toFixed(1)} semitones`,
			dives > 2 && Math.abs(rings - dives) < 0.05,
			'all of them'
		);
		const shake = reaches(':1 7.3{v} |', 62.25);
		const onset = await real('vibrato', (note) => note.onset, 2, 'vibrato-fast');
		fact(
			'a vibrato is half as deep after',
			`${shake.toFixed(2)} s`,
			shake >= 0.3 && shake <= 0.45,
			`0.3 to 0.45 (a guitarist's ${onset})`
		);
		// A download has no speed: this is the browser's player.
		const { synth, played } = livePlayer();
		synth.loadSoundFont(soundFonts[0], false);
		synth.loadMidiFile(rewrittenMidi(27, ':1 7.3{v} |', { sounds }));
		synth.playbackSpeed = 0.5;
		const slow = vibratoOf(track(side(played(), 0).slice(0, 4 * SAMPLE_RATE), SAMPLE_RATE));
		fact(
			'a vibrato at half speed',
			`${(slow?.rate ?? NaN).toFixed(1)} Hz`,
			!!slow && slow.rate >= 4.5 && slow.rate <= 5.7,
			'4.5 to 5.7 Hz'
		);
	}
	console.log();

	// What a slide does to the string's sound: beside the same note held where it
	// was, on every string. Not through an amp that clips.
	for (const [program, name] of PROGRAMS.filter(
		([program]) => !voicingOf(program, false).amp?.stages
	)) {
		const strings = program >= 32 ? [1, 2, 3, 4] : [1, 2, 3, 4, 5, 6];
		/** Each string slid between two frets at the end of its first second, and held there. */
		const slid = (from: number, to: number) => {
			const [moved, held] = [`{sl} ${to}`, ' -'].map((next) =>
				play(
					guitar(
						program,
						strings.map((string) => `:2 ${from}.${string}${next}.${string} |`).join(' ')
					)
				)
			);
			return strings.map((string, i) => ({ string, at: 2 * i + 1, moved, held }));
		};
		const lost = (from: number, to: number, after: number) =>
			slid(from, to).map(({ at, moved, held }) =>
				decibels(
					power(held, at + after, at + after + 0.1) / power(moved, at + after, at + after + 0.1)
				)
			);
		const down = middleOf(lost(9, 7, 0.03));
		fact(
			`${name}: two frets down lose`,
			`${down.toFixed(1)} dB`,
			down >= 1.5 && down <= 4,
			'1.5 to 4 dB'
		);
		const later = [lost(9, 7, 0.03), lost(9, 7, 0.5)];
		const more = middleOf(later[1].map((loss, i) => loss - later[0][i]));
		fact(
			`${name}: half a second after a slide`,
			`${more.toFixed(1)} dB more`,
			Math.abs(more) <= 2,
			'within 2 dB'
		);
		// The finger's scrape on the wound strings: the top end just after the slide,
		// and an eighth of a second later, beside just before it.
		if (![24, 25, 27].includes(program)) continue;
		/** The mean of what the bands between some `edges` rise by. */
		const scrape = (from: number, to: number, edges = [2000, 6500]) => {
			const wound = slid(from, to).filter(({ string }) => string >= 4);
			const starts = 1 - slideSeconds(Math.abs(to - from));
			return [0.03, 0.13].map((after) =>
				middleOf(
					wound.map(({ at, moved }) => {
						const rises = edges.slice(1).map((high, i) => {
							const bar = moved.slice((at - 1) * SAMPLE_RATE, (at + 1) * SAMPLE_RATE);
							for (let pass = 0; pass < 2; pass++) {
								new Biquad().highPass(SAMPLE_RATE, edges[i]).run(bar, bar.length);
								new Biquad().lowPass(SAMPLE_RATE, high).run(bar, bar.length);
							}
							return decibels(
								power(bar, 1 + after - 0.02, 1 + after + 0.02) /
									power(bar, starts - 0.055, starts - 0.015)
							);
						});
						return rises.reduce((sum, rise) => sum + rise, 0) / rises.length;
					})
				)
			);
		};
		const [up, back] = [scrape(5, 6), scrape(6, 5)];
		const electric = program === 27;
		fact(
			`${name}: scrape of one fret up`,
			`${up.map((by) => by.toFixed(1)).join(' / ')} dB`,
			up[0] <= (electric ? 16 : 12) &&
				up[0] >= (electric ? 7 : -Infinity) &&
				up[1] <= (electric ? 6 : 4),
			electric ? '7 to 16, then at most 6 dB' : 'at most 12, then 4 dB'
		);
		if (!electric) {
			fact(
				`${name}: scrape of one fret down`,
				`${back.map((by) => by.toFixed(1)).join(' / ')} dB`,
				back[0] <= 5 && back[1] <= 4,
				'at most 5, then 4 dB'
			);
		}
		if (program === 24) continue;
		// Across eight frets a guitarist's rises 0 to 13 dB on the way up (23
		// slides) and 4 to 14 on the way down (28), on average over these bands:
		// no more than across one, though the note itself comes out far higher or lower.
		const bands = [2000, 3000, 4500, 6500];
		const long = [scrape(3, 11, bands)[0], scrape(11, 3, bands)[0]];
		fact(
			`${name}: scrape of 8 frets up, down`,
			`${long.map((by) => by.toFixed(1)).join(' / ')} dB`,
			long[0] <= 10 && long[1] >= 0 && long[1] <= 14,
			"at most 10, 0 to 14 dB (a guitarist's 5, 11)"
		);
	}
	console.log();

	// What the distortion's valves add that belongs to no note (aliasing), under a loud high note.
	const distortion = voicingOf(30, false).amp;
	if (distortion) {
		for (const [note, hertz] of [
			['E5', 659],
			['B5', 988],
			['E6', 1319]
		] as const) {
			const under = offPitch(distortion, hertz);
			fact(
				`distortion: off pitch at ${note}`,
				`${under.toFixed(1)} dB`,
				under <= -50,
				'under -50 dB'
			);
		}
		// And how long they hold a single note: how far it sinks under its level
		// 50 to 300 ms in. More gain holds it longer, and palm mutes with it.
		const frets = [5, 6, 7, 8, 9, 10, 11, 12];
		for (const [what, notes, until, most] of [
			[
				'frets 5 to 12',
				[1, 2, 3, 4, 5, 6].flatMap((string) => frets.map((fret) => `${fret}.${string}`)),
				3.5,
				4
			],
			['fret 20', ['20.1'], 2, 6]
		] as const) {
			const lost = notes.map((note) => {
				const audio = play(guitar(30, `:1 ${note} |`, 60));
				return {
					note,
					by: decibels(power(audio, 0.05, 0.3) / power(audio, until - 0.1, until + 0.1))
				};
			});
			const worst = lost.reduce((a, b) => (b.by > a.by ? b : a));
			fact(
				`distortion: a held note sinks, ${what}`,
				`${worst.by.toFixed(1)} dB by ${until} s (${worst.note})`,
				worst.by <= most,
				`at most ${most} dB`
			);
		}
		console.log();
	}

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
		const level = renderAudio(phrase(program), soundFonts, null, { dry: true, trims }).loudness;
		fact(
			`${name}: loudness`,
			`${level.toFixed(1)} LUFS`,
			Math.abs(level - RECIPE.loudness) <= 1,
			`${RECIPE.loudness} ±1`
		);
	}
	for (const { program, name } of OTHERS) {
		const level = renderAudio(phrase(program), soundFonts, null, { dry: true, trims }).loudness;
		fact(
			`${name}: loudness`,
			`${level.toFixed(1)} LUFS`,
			Math.abs(level - RECIPE.loudness) <= 1,
			`${RECIPE.loudness} ±1`
		);
	}
	const kit = renderAudio(GROOVE, soundFonts, null, { dry: true, trims }).loudness;
	fact(
		'kit: loudness',
		`${kit.toFixed(1)} LUFS`,
		Math.abs(kit - RECIPE.loudness) <= 1,
		`${RECIPE.loudness} ±1`
	);
	// Each other kit as a drum track told to play it does (realism.ts): about as
	// loud as the standard kit played the same way, and not the standard kit. It
	// may be a little quieter: a drier cymbal is held to the standard one's peak
	// (the build's `level`), which leaves it under that one's loudness.
	const told = (tab: string, sound: Kit) =>
		renderAudio(tab, soundFonts, {}, { dry: true, trims, trackSounds: { 0: sound } });
	/** Four hits of one key of a kit, at a dynamic. */
	const struck = (key: number, dynamic: string, sound: Kit) =>
		told(
			`\\tempo 100
\\track "Probe" { instrument percussion }
\\staff { score }
\\clef neutral
\\articulation (Probe ${key})
:4 Probe {dy ${dynamic}} Probe Probe Probe |`,
			sound
		);
	const usual = told(GROOVE, 'standard');
	for (const { kit: sound, name, drums } of RECIPE.kits ?? []) {
		const audio = told(GROOVE, sound);
		const level = audio.loudness - usual.loudness;
		fact(
			`${name} kit: loudness against the standard kit`,
			`${level >= 0 ? '+' : ''}${level.toFixed(1)} dB`,
			level >= -2 && level <= 1,
			'-2 to +1 dB'
		);
		const [mine, other] = [mono(audio), mono(usual)];
		const own = mine.some((sample, i) => Math.abs(sample - (other[i] ?? 0)) > 0.01);
		fact(`${name} kit: its own drums`, own ? 'yes' : 'no', own, 'yes');
		// No key's hardest hit stands higher than the standard kit's same key's:
		// nothing more for the limiter to hold down.
		const keys = Object.keys(drums.keys).map(Number);
		const over = keys.map((key) => ({
			key,
			by: decibels((told(strengths(key), sound).peak / told(strengths(key), 'standard').peak) ** 2)
		}));
		const highest = over.reduce((a, b) => (b.by > a.by ? b : a));
		fact(
			`${name} kit: peaks against the standard kit`,
			`${highest.by >= 0 ? '+' : ''}${highest.by.toFixed(1)} dB (key ${highest.key})`,
			highest.by <= 1,
			'under +1 dB'
		);
		// A harder hit is louder, and by no leap: the strengths of a key are level with each other.
		const steps = [35, 38, 42, 46, 45, 48, 51, 57]
			.filter((key) => keys.includes(key))
			.flatMap((key) => {
				const levels = ['p', 'mp', 'mf', 'f', 'ff'].map(
					(dynamic) => struck(key, dynamic, sound).loudness
				);
				return levels.slice(1).map((level, i) => ({ key, by: level - levels[i] }));
			});
		const least = steps.reduce((a, b) => (b.by < a.by ? b : a));
		const most = steps.reduce((a, b) => (b.by > a.by ? b : a));
		fact(
			`${name} kit: from one dynamic to the next`,
			`${least.by.toFixed(1)} dB (key ${least.key}) to +${most.by.toFixed(1)} dB (key ${most.key})`,
			least.by >= -1 && most.by <= 7,
			'-1 to +7 dB'
		);
	}
	console.log();

	// A note held for twelve seconds: one that loops is still there at the end
	// (a struck one dies away), and no loop is heard to join.
	for (const { program, name } of OTHERS.filter(
		({ part }) => part.loops || part.held !== undefined
	)) {
		const audio = play(held(program));
		if (touchOf(familyOf(program)) !== 'struck') {
			const left = decibels(power(audio, 10.5, 11.5) / power(audio, 1, 2));
			fact(`${name}: held for 11 s`, `${left.toFixed(1)} dB`, left >= -12, 'over -12 dB');
		}
		const click = sharpest(audio, 1, 6);
		fact(
			`${name}: sharpest 3 ms`,
			`${click.over.toFixed(1)} dB over, ${click.under.toFixed(1)} dB`,
			click.over <= 20 || click.under <= -55,
			'at most 20 over, or under -55 dB'
		);
	}
	console.log();

	// The same note at each dynamic from ppp to fff, as written (the player's
	// hand varies each note's strength): alphaTab plays a note as loud as its
	// velocity, so each step is the velocities' where the layers are level.
	const velocities = [15, 31, 47, 63, 79, 95, 111, 127];
	for (const { program, name, part } of OTHERS.filter(({ part }) => part.layers > 1)) {
		// A note that is held is as loud as it holds, whatever it starts like; one
		// that is struck as its loudest moment (the build levels them so).
		const levels = ['ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff'].map((dynamic) => {
			const audio = mono(renderAudio(held(program, dynamic), soundFonts, null, { dry: true }));
			return part.held === undefined
				? 2 * decibels(struckLevel(audio, SAMPLE_RATE))
				: decibels(power(audio, part.held, part.held + 8));
		});
		const off = levels
			.slice(1)
			.map((level, i) => level - levels[i] - 20 * Math.log10(velocities[i + 1] / velocities[i]));
		fact(
			`${name}: dynamics off velocity`,
			off.map((step) => step.toFixed(1)).join(' '),
			off.every((step) => Math.abs(step) <= 2),
			'each within 2 dB'
		);
	}
	console.log();

	for (const piece of pieces()) {
		const audio = renderAudio(readFileSync(piece.file, 'utf8'), soundFonts, sounds, { trims });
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
	const speed = renderAudio(four, soundFonts, sounds, { trims }).speed;
	fact('four distorted guitars', `${speed.toFixed(0)}x real time`, speed >= 20, 'at least 20x');

	console.log(`\n${misses} missed`);
}
