// Builds Tabster's SoundFont from the banks in sources.json, following a
// recipe (tabster.json is the app's): a General MIDI base bank whose guitars,
// basses and drum kit are replaced by multisampled ones, trimmed to fit a
// browser's memory and written as SF3: one file every song loads, and a pack
// for each group of programs only some songs play (the recipe's `packs`).
//
//   node scripts/sounds/run.js build                       the app's sounds
//   node scripts/sounds/run.js build <recipe.json> <out.sf3>   a candidate
//
// The app's sounds go to static/sounds/ (the SoundFont and its packs, each
// named after its content, with the credits and licences their banks ask for)
// and src/lib/player/sound-set.ts (their URLs). The same recipe and tools give
// the same bytes, so a rebuild only changes a file when its sounds change. A
// candidate's packs are written beside it, as <out>-<pack>.sf3.
//
// Run by hand, never by the build: it downloads to .sounds-cache/ and needs
// 7z, tar and ffmpeg (with libvorbis) on the PATH.
//
// alphaTab decodes every sample a song's programs use into Float32, so what a
// tab costs in memory is the samples of its programs; trimming here (few
// velocity layers, mono, short tails) is what keeps that small.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { format, resolveConfig } from 'prettier';
import { BANKS, MAX_TAKES } from '../../src/lib/player/banks.ts';
import { SOFT_LAYER, voicingOf } from '../../src/lib/player/effects/voicings.ts';
import type { RenderOptions } from '../../src/lib/player/synth-export.ts';
import { renderAudio } from './listen.ts';
import { loadSfz, type Sfz } from './sfz.ts';
import {
	audioToWav,
	BasicInstrument,
	BasicPreset,
	BasicSample,
	BasicSoundBank,
	Modulator,
	ModulatorControllerSources,
	ModulatorCurveTypes,
	ModulatorTransformTypes,
	SampleTypes,
	SoundBankLoader,
	GeneratorLimits,
	type BasicInstrumentZone,
	type ModulatorSource,
	type BasicZone,
	type GeneratorType
} from 'spessasynth_core';

const run = promisify(execFile);

const ROOT = path.resolve(import.meta.dirname, '../..');
export const CACHE = path.join(ROOT, '.sounds-cache');

export interface Source {
	name: string;
	author: string;
	licence: string;
	licenceUrl: string;
	homepage: string;
	url: string;
	/** Absent for a `local` source. */
	sha256?: string;
	/**
	 * A folder of the cache that a script fills with what it takes of the
	 * download, which is too large to fetch whole (egipt.ts): the source's
	 * files are looked up there.
	 */
	local?: string;
	/**
	 * The SoundFont inside the downloaded archive; absent when the download is
	 * the SoundFont, or when the source is an SFZ instrument, whose parts say
	 * which of its maps they play (`MelodicPart.sfz`).
	 */
	file?: string;
	/** A licence text inside the archive that must go with the sounds. */
	licenceFile?: string;
	/** What else the credits must say about the bank (copyright, licence terms). */
	notice?: string;
}

export const SOURCES = JSON.parse(
	readFileSync(path.join(import.meta.dirname, 'sources.json'), 'utf8')
) as Record<string, Source>;

/** A multisampled instrument standing in for the base bank's General MIDI programs. */
export interface MelodicPart {
	source: string;
	/** The General MIDI programs it plays (0-based). */
	programs: number[];
	/** The preset name (at most 20 characters). */
	name: string;
	/** The keys it must reach: its lowest and highest samples are stretched this far. */
	keys: [number, number];
	/** Seconds a sample may last; longer ones are cut with a short fade. */
	tail: number;
	/**
	 * Seconds each further take of a note may last, where the source recorded
	 * every note several times. Each take goes to a bank of its own (BANKS), so
	 * that a repeated note need not be the same recording (performance.ts).
	 */
	takes?: number[];
	/** Velocity layers kept, spread from the softest to the loudest. */
	layers: number;
	/**
	 * The lowest velocity of each layer above the softest; needed for more than
	 * two layers, the recipe's `loudFrom` for two. Each should fall between two
	 * of alphaTab's dynamics (15, 31, 47 … 127), so that a note's layer follows
	 * its written dynamic.
	 */
	starts?: number[];
	/** Seconds a note takes to die away once it ends. */
	release: number;
	/**
	 * The source is a guitar's own signal, which the player puts through an
	 * amp (src/lib/player/effects/): each of its programs must have one there.
	 * It is levelled after the amp (`level`), and its soft layer goes in lower
	 * than its loud one (effects/voicings.ts `SOFT_LAYER`).
	 */
	direct?: boolean;
	/** Plays this technique's sound (the recipe's `variants`) as its own, like General MIDI's muted guitar. */
	technique?: 'palmMute';
	/**
	 * Its further takes are not recordings of their own: each key plays the
	 * sample of the key above, then that of the key below, at its own pitch.
	 * For a source that recorded every note once, a semitone apart. Takes as
	 * long as the first share its samples and cost no memory.
	 */
	borrowed?: boolean;
	/** The maps it plays of a source that is an SFZ instrument. */
	sfz?: Sfz;
	/**
	 * It is not its programs' own sound but their sound for this technique,
	 * recorded as such (a bass's ghost notes, a guitar's muted strings): it
	 * goes to the technique's banks, in place of the sound the recipe's
	 * `variants` would make of the programs' own samples. It has at most as
	 * many takes as each program, and is levelled with it.
	 */
	sound?: 'dead' | 'palmMute';
	/** Decibels louder than recorded. */
	gain?: number;
}

/** A source drum key played at a General MIDI key. */
export interface DrumKey {
	from: number;
	/** Semitones up (or down) from the recorded pitch. */
	tune?: number;
	/** Overrides the part's tail for this key. */
	tail?: number;
	/** Where it sits between the speakers, from -100 (left) to 100 (right), as the drummer hears the kit. */
	pan?: number;
}

/** A multisampled kit standing in for the base bank's standard kit (128:0), key by key. */
export interface DrumPart {
	source: string;
	tail: number;
	/** Strengths kept of each key, spread from the softest to the loudest. */
	layers: number;
	keys: Record<string, DrumKey>;
	/** Keys that cut each other off, like a hi-hat's closed, pedal and open sounds. */
	chokes: number[][];
}

/**
 * A playing technique's sound: the program's own samples, the pick's attack
 * bright, then muffled and dying away fast. (A zone's own lower cutoff stays.)
 */
export interface Muting {
	/** The low-pass filter's cutoff in hertz at the pick. */
	open: number;
	/** Seconds the filter takes to close, for a forte note (louder ones close faster). */
	close: number;
	/** The cutoff in hertz once closed. */
	cutoff: number;
	/** Seconds at full level first, so the pick's attack sounds before the string is choked. */
	hold: number;
	/** Seconds the sound then takes to die away (to -80 dB) while the note is held. */
	decay: number;
	/** Seconds it takes once the note ends. */
	release: number;
	/** Decibels louder than the program's own sound. */
	gain: number;
}

/** Harmonics: the program's own sound, filtered down to little more than the note's fundamental. */
export interface Harmonic {
	/** The low-pass filter's cutoff, in multiples of the note's frequency. */
	ratio: number;
	/** Decibels louder than the program's own sound. */
	gain: number;
	/** Programs whose harmonics play their own sound unfiltered, like a distorted guitar's squeal. */
	plain: number[];
}

/**
 * Notes the fretting hand sounds (hammered on, pulled off, tapped): the
 * program's own samples from past the pick's attack (banks.ts `LEGATO_SKIP`),
 * which the synthesizer skips, coming in softly.
 */
export interface Legato {
	/** Seconds the note takes to come in. */
	attack: number;
	/** The low-pass filter's cutoff in hertz: a string not picked is a little duller. */
	cutoff: number;
	/** Decibels louder than the program's own sound (alphaTab already plays these notes a dynamic softer). */
	gain: number;
}

/** Technique sounds for some programs, in banks of their own (BANKS) that realism.ts switches to. */
export interface Variants {
	programs: number[];
	palmMute: Muting;
	dead: Muting;
	harmonic: Harmonic;
	legato: Legato;
}

export type Technique = Exclude<keyof typeof BANKS, 'plain'>;

function bankOf(kind: keyof typeof BANKS, take: number): number {
	return kind === 'plain' && take === 0 ? 0 : BANKS[kind] + take;
}

/** A program's sounds beyond General MIDI's one: what realism.ts needs to know of them (its `ProgramSounds`). */
export interface ProgramSounds {
	/** Seconds each take of a note lasts at most, the first being bank 0's; absent for a single take. */
	tails?: number[];
	/** The bank of each take, of the plain sound and of each technique sound. */
	banks: Partial<Record<keyof typeof BANKS, number[]>>;
	/** The lowest velocity of each layer of samples above its softest, when it has several. */
	layers?: number[];
}

export interface Recipe {
	base: string;
	melodic: MelodicPart[];
	drums?: DrumPart;
	/** Vorbis quality (ffmpeg's -q:a, 0 to 10). */
	quality: number;
	/** The loudness, in LUFS, every program and the standard kit are levelled to (see `level`). */
	loudness: number;
	/**
	 * The velocity from which an instrument of two layers plays its louder
	 * one: between alphaTab's mezzo-piano (63) and mezzo-forte (79), so that a
	 * note's layer follows its written dynamic.
	 */
	loudFrom: number;
	variants?: Variants;
	/**
	 * Files beside the SoundFont every song loads, by name: the programs each
	 * holds, with every sound of theirs, which the player loads only for a song
	 * that plays one (src/lib/player/sound-files.ts). A program is in one file.
	 */
	packs?: Record<string, { programs: number[] }>;
}

/** What a pack holds (sound-files.ts `SoundPack`, whose `file` is its URL). */
export interface Pack {
	programs: number[];
}

const G = {
	pan: 17 as GeneratorType,
	keyRange: 43 as GeneratorType,
	velRange: 44 as GeneratorType,
	velocity: 47 as GeneratorType,
	instrument: 41 as GeneratorType,
	sampleID: 53 as GeneratorType,
	sampleModes: 54 as GeneratorType,
	exclusiveClass: 57 as GeneratorType,
	initialAttenuation: 48 as GeneratorType,
	overridingRootKey: 58 as GeneratorType,
	coarseTune: 51 as GeneratorType,
	initialFilterFc: 8 as GeneratorType,
	modEnvToPitch: 7 as GeneratorType,
	modEnvToFilterFc: 11 as GeneratorType,
	delayModEnv: 25 as GeneratorType,
	attackModEnv: 26 as GeneratorType,
	holdModEnv: 27 as GeneratorType,
	decayModEnv: 28 as GeneratorType,
	sustainModEnv: 29 as GeneratorType,
	keynumToModEnvHold: 31 as GeneratorType,
	keynumToModEnvDecay: 32 as GeneratorType,
	attackVolEnv: 34 as GeneratorType,
	holdVolEnv: 35 as GeneratorType,
	decayVolEnv: 36 as GeneratorType,
	sustainVolEnv: 37 as GeneratorType,
	releaseVolEnv: 38 as GeneratorType,
	keynumToVolEnvHold: 39 as GeneratorType,
	keynumToVolEnvDecay: 40 as GeneratorType
};

/** Generators that address sample data, which trimming and mixing to mono make wrong. */
const SAMPLE_ADDRESSING = new Set([0, 1, 2, 3, 4, 12, 45, 50]);
/** Generators a rebuilt zone sets itself. */
const REBUILT = new Set([G.pan, G.keyRange, G.velRange, G.velocity, G.instrument, G.sampleID]);

// --- Sources -----------------------------------------------------------------

/** Downloads whose SHA-256 this run has checked: some are large, and several parts read them. */
const checked = new Set<string>();

/**
 * Downloads (once, checked against its SHA-256) and unpacks a source; returns
 * the path of a file inside it, its SoundFont unless told otherwise.
 */
export async function sourceFile(id: string, inside = SOURCES[id]?.file): Promise<string> {
	const source = SOURCES[id];
	if (!source) throw new Error(`Unknown source "${id}"`);
	if (source.local) {
		const file = path.join(CACHE, source.local, inside ?? '');
		if (!inside || !existsSync(file))
			throw new Error(`${file} is not there: ${source.name} is fetched by a script of its own`);
		return file;
	}
	const downloads = path.join(CACHE, 'downloads');
	mkdirSync(downloads, { recursive: true });
	const download = path.join(
		downloads,
		decodeURIComponent(path.basename(new URL(source.url).pathname))
	);
	if (!existsSync(download)) {
		console.log(`Downloading ${source.name}`);
		const response = await fetch(source.url);
		if (!response.ok) throw new Error(`${source.url}: HTTP ${response.status}`);
		writeFileSync(download, new Uint8Array(await response.arrayBuffer()));
	}
	if (!checked.has(download)) {
		const hash = createHash('sha256').update(readFileSync(download)).digest('hex');
		if (hash !== source.sha256)
			throw new Error(`${download}: SHA-256 ${hash}, expected ${source.sha256}`);
		checked.add(download);
	}
	if (!inside) return download;

	const unpacked = path.join(
		CACHE,
		'unpacked',
		path.basename(download).replace(/\.(7z|zip|tar\.xz)$/, '')
	);
	const file = path.join(unpacked, inside);
	if (!existsSync(file)) {
		mkdirSync(unpacked, { recursive: true });
		if (/\.(7z|zip)$/.test(download)) await run('7z', ['x', '-y', `-o${unpacked}`, download]);
		else await run('tar', ['-xJf', download, '-C', unpacked]);
		if (!existsSync(file)) throw new Error(`${inside} is not in ${download}`);
	}
	return file;
}

export function loadBank(file: string): BasicSoundBank {
	const bytes = readFileSync(file);
	return SoundBankLoader.fromArrayBuffer(
		bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
	);
}

// --- Modulators --------------------------------------------------------------

/** The velocity of a note without dynamics in alphaTab (forte). */
const VELOCITY = 95;

/** Generators alphaTab plays that a modulator may move: LFOs, envelopes, filter, pan and tuning. */
const MODULATED = new Set<number>([
	5, 6, 7, 8, 9, 10, 11, 13, 17, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37,
	38, 39, 40, 51, 52
]);

/** A source's output for a note about to play (SoundFont 2.04, 8.2): only its velocity and key are known. */
function sourceValue(source: ModulatorSource, key: number): number | null {
	if (source.isCC) return null;
	let x: number;
	switch (source.index) {
		case ModulatorControllerSources.noController:
			return 1;
		case ModulatorControllerSources.noteOnVelocity:
			x = VELOCITY / 127;
			break;
		case ModulatorControllerSources.noteOnKeyNum:
			x = key / 127;
			break;
		default:
			return null;
	}
	if (source.isNegative) x = 1 - x;
	const curve = (v: number) => {
		switch (source.curveType) {
			case ModulatorCurveTypes.concave:
				return v >= 1 ? 1 : Math.min(1, (-40 / 96) * Math.log10(1 - v));
			case ModulatorCurveTypes.convex:
				return v <= 0 ? 0 : Math.max(0, 1 + (40 / 96) * Math.log10(v));
			case ModulatorCurveTypes.switch:
				return v >= 0.5 ? 1 : 0;
			default:
				return v;
		}
	};
	if (!source.isBipolar) return curve(x);
	if (source.curveType === ModulatorCurveTypes.switch) return x >= 0.5 ? 1 : -1;
	return x >= 0.5 ? curve(2 * x - 1) : -curve(1 - 2 * x);
}

/** What a modulator adds to its generator for a note of this key, or null when it is not known before the note plays. */
function modulation(modulator: Modulator, key: number): number | null {
	if (!MODULATED.has(modulator.destination)) return null;
	const primary = sourceValue(modulator.primarySource, key);
	const secondary = sourceValue(modulator.secondarySource, key);
	if (primary === null || secondary === null) return null;
	const value = modulator.transformAmount * primary * secondary;
	return modulator.transformType === ModulatorTransformTypes.absolute ? Math.abs(value) : value;
}

/**
 * Adds what a zone's velocity and key modulators (with those of its global
 * zone it does not replace) would add, at alphaTab's default velocity and the
 * zone's middle key, to its generators. Preset generators are offsets (0
 * when unset); an instrument zone's unset ones take their SoundFont default.
 */
function bakeZone(zone: BasicZone, global: BasicZone, preset: boolean): void {
	const key = Math.round((Math.max(0, zone.keyRange.min) + zone.keyRange.max) / 2);
	const own = zone.modulators;
	const inherited = global.modulators.filter(
		(modulator) => !own.some((mine) => Modulator.isIdentical(mine, modulator, false))
	);
	const sums = new Map<GeneratorType, number>();
	for (const modulator of [...own, ...inherited]) {
		const value = modulation(modulator, key);
		if (value !== null)
			sums.set(modulator.destination, (sums.get(modulator.destination) ?? 0) + value);
	}
	for (const [type, value] of sums) {
		const current = zone.getGenerator(type, global.getGenerator(type, preset ? 0 : null));
		if (current === null) zone.addToGenerator(type, Math.round(value));
		else zone.setGenerator(type, current + Math.round(value));
	}
}

/**
 * Turns every modulator alphaTab would miss but could have applied when the
 * note starts into generators, which it plays. alphaTab applies no SoundFont
 * modulators, and banks rely on them: MuseScore General's piano opens its
 * 300 Hz low-pass with velocity, so without them it plays muffled. A note
 * then sounds as it would at forte, whatever its dynamics.
 */
function bakeModulators(bank: BasicSoundBank): BasicSoundBank {
	const zones: [BasicZone[], BasicZone, boolean][] = [
		...bank.presets.map(
			(preset) => [preset.zones, preset.globalZone, true] as [BasicZone[], BasicZone, boolean]
		),
		...bank.instruments.map(
			(instrument) =>
				[instrument.zones, instrument.globalZone, false] as [BasicZone[], BasicZone, boolean]
		)
	];
	for (const [locals, global, preset] of zones) {
		for (const zone of locals) bakeZone(zone, global, preset);
		for (const zone of [...locals, global]) {
			for (const modulator of [...zone.modulators]) {
				if (modulation(modulator, 60) !== null) zone.deleteModulator(modulator);
			}
		}
	}
	return bank;
}

/** The sources opened so far, by what was asked of them. */
const opened = new Map<string, Promise<BasicSoundBank>>();

/**
 * A source's bank, downloaded if need be, with its modulators baked in; of an
 * SFZ instrument, the maps `sfz` names. Parts that ask for the same get the
 * same bank, so a sample several of them play is stored once (`SampleMaker`).
 */
function openSource(id: string, sfz?: Sfz): Promise<BasicSoundBank> {
	const key = JSON.stringify([id, sfz]);
	const bank = opened.get(key) ?? readSource(id, sfz);
	opened.set(key, bank);
	return bank;
}

async function readSource(id: string, sfz?: Sfz): Promise<BasicSoundBank> {
	if (!sfz) return bakeModulators(loadBank(await sourceFile(id)));
	const first = sfz.maps[0].file;
	const root = (await sourceFile(id, first)).slice(0, -first.length);
	return loadSfz(root, sfz);
}

// --- Trimming ----------------------------------------------------------------

/** A sample a key range plays (a stereo pair counts once), with the velocities it answers. */
interface Voice {
	/** A zone playing it, its left half for a stereo pair. */
	zone: BasicInstrumentZone;
	min: number;
	max: number;
	/** The mean velocity it answers. */
	center: number;
}

/** A sample kept, with the velocities it answers. */
interface Layer {
	zone: BasicInstrumentZone;
	min: number;
	max: number;
}

/** The sample a zone plays, its left half standing for a stereo pair. */
function voiceOf(zone: BasicInstrumentZone): BasicSample {
	const sample = zone.sample;
	return sample.sampleType === SampleTypes.rightSample && sample.linkedSample
		? sample.linkedSample
		: sample;
}

function voicesOf(zones: BasicInstrumentZone[]): Voice[] {
	const voices = new Map<BasicSample, Voice & { weight: number }>();
	for (const zone of zones) {
		const sample = voiceOf(zone);
		const min = Math.max(0, zone.velRange.min);
		const max = zone.velRange.max;
		const width = max - min + 1;
		const voice = voices.get(sample) ?? { zone, min, max, center: 0, weight: 0 };
		if (zone.sample === sample) voice.zone = zone;
		voice.min = Math.min(voice.min, min);
		voice.max = Math.max(voice.max, max);
		voice.center =
			(voice.center * voice.weight + ((min + max) / 2) * width) / (voice.weight + width);
		voice.weight += width;
		voices.set(sample, voice);
	}
	return [...voices.values()].sort((a, b) => a.center - b.center);
}

/** `count` of some voices (sorted by strength), spread from the softest to the loudest. */
function spread<V extends { center: number }>(voices: V[], count: number): V[] {
	const low = voices[0].center;
	const high = voices[voices.length - 1].center;
	const kept: V[] = [];
	for (let i = 0; i < Math.min(count, voices.length); i++) {
		const target = count === 1 ? high : low + ((high - low) * i) / (count - 1);
		const nearest = voices
			.filter((voice) => !kept.includes(voice))
			.reduce((best, voice) =>
				Math.abs(voice.center - target) < Math.abs(best.center - target) ? voice : best
			);
		kept.push(nearest);
	}
	return kept.sort((a, b) => a.center - b.center);
}

/**
 * Keeps `count` velocity layers of a key range's samples, spread from the
 * softest to the loudest, and shares the velocities out between them. Samples
 * that answer the same stretch of velocities turn about are takes of one
 * layer (the same note recorded again): the layer plays its `take`-th, by
 * name. The layers start at `starts` (each one's lowest velocity, above the
 * softest) when as many are kept as that says; else a boundary stays where
 * the source put it.
 */
function keepLayers(voices: Voice[], count: number, take: number, starts: number[]): Layer[] {
	const groups: Voice[][] = [];
	for (const voice of voices) {
		const group = groups[groups.length - 1];
		if (group?.some((other) => voice.min <= other.max && other.min <= voice.max)) group.push(voice);
		else groups.push([voice]);
	}
	const layers = groups.map((group) => {
		const takes = [...group].sort((a, b) =>
			voiceOf(a.zone).name.localeCompare(voiceOf(b.zone).name, 'en', { numeric: true })
		);
		return {
			zone: takes[take % takes.length].zone,
			min: Math.min(...group.map((voice) => voice.min)),
			max: Math.max(...group.map((voice) => voice.max)),
			center: group.reduce((sum, voice) => sum + voice.center, 0) / group.length
		};
	});
	const kept = spread(layers, count);
	/** The highest velocity of the `i`-th layer kept, which has one above it. */
	const boundary = (i: number) => {
		if (kept.length === starts.length + 1) return starts[i] - 1;
		const [a, b] = [kept[i], kept[i + 1]];
		return a.max < b.min ? a.max : Math.floor((a.center + b.center) / 2);
	};
	return kept.map((layer, i) => ({
		zone: layer.zone,
		min: i > 0 ? boundary(i - 1) + 1 : 0,
		max: i + 1 < kept.length ? boundary(i) : 127
	}));
}

/** The lowest velocity of each of a part's layers above its softest (`MelodicPart.starts`). */
function startsOf(part: MelodicPart, loudFrom: number): number[] {
	if (part.starts) {
		if (part.starts.length !== part.layers - 1)
			throw new Error(`${part.name} has ${part.layers} layers and ${part.starts.length} starts`);
		return part.starts;
	}
	if (part.layers > 2) throw new Error(`${part.name} has ${part.layers} layers and no starts`);
	return part.layers === 2 ? [loudFrom] : [];
}

/**
 * Keeps `count` strengths of a drum's samples, spread from the softest to the
 * loudest. Each velocity plays the kept sample nearest in strength to the one
 * the source plays there: a kit that gives neighbouring velocities different
 * samples (MuldjordKit does, so that no two hits are the same) keeps doing so.
 */
function keepStrengths(zones: BasicInstrumentZone[], count: number): Layer[] {
	const voices = voicesOf(zones);
	const kept = spread(voices, count);
	const nearest = (voice: Voice) =>
		kept.reduce((best, other) =>
			Math.abs(other.center - voice.center) < Math.abs(best.center - voice.center) ? other : best
		);
	const bySample = new Map(voices.map((voice) => [voiceOf(voice.zone), voice]));
	const at = new Array<Voice | undefined>(128);
	for (const zone of zones) {
		const voice = nearest(bySample.get(voiceOf(zone))!);
		for (let velocity = Math.max(0, zone.velRange.min); velocity <= zone.velRange.max; velocity++)
			at[velocity] = voice;
	}
	const layers: Layer[] = [];
	for (let velocity = 0; velocity < 128; velocity++) {
		// A velocity the source leaves out plays what the one below does.
		const voice = at[velocity] ?? (velocity > 0 ? at[velocity - 1] : kept[0])!;
		at[velocity] = voice;
		const last = layers[layers.length - 1];
		if (last?.zone === voice.zone) last.max = velocity;
		else layers.push({ zone: voice.zone, min: velocity, max: velocity });
	}
	return layers;
}

/** Seconds every sample has before its attack, and how many of them fade in. */
const LEAD_IN = 0.004;
const FADE_IN = 0.002;

/**
 * Where a sample's attack starts, in frames: where its level (over the 2 ms
 * before) last rises past a tenth of the loudest it gets in its first half
 * second, on its way to half of that. A note is heard to start about there,
 * not at the first trace of sound: a low string takes several milliseconds to
 * get going after the pick lets go, and the pick touching it is a sound too,
 * but not the note.
 */
export function attackStart(audio: Float32Array, sampleRate: number): number {
	const span = Math.min(audio.length, Math.round(0.5 * sampleRate));
	const window = Math.round(0.002 * sampleRate);
	/** The power of the window that ends after each frame. */
	const powers = new Float64Array(span);
	let power = 0;
	let loudest = 0;
	for (let i = 0; i < span; i++) {
		power += audio[i] ** 2;
		if (i >= window) power -= audio[i - window] ** 2;
		powers[i] = power;
		loudest = Math.max(loudest, power);
	}
	if (loudest === 0) return 0;
	let at = powers.findIndex((value) => value >= loudest / 4);
	while (at > 0 && powers[at - 1] >= loudest / 100) at--;
	return at + 1;
}

/**
 * Mono copies of the samples kept, each with its attack at the same point and
 * cut to its tail: one per source sample and tail. Sources leave up to 50 ms
 * before an attack, each sample its own, which would play every note late by
 * a different amount.
 */
class SampleMaker {
	#made = new Map<string, BasicSample>();
	#bank: BasicSoundBank;
	constructor(bank: BasicSoundBank) {
		this.#bank = bank;
	}

	make(source: BasicSample, tail: number): BasicSample {
		const key = `${this.#id(source)}:${tail}`;
		const made = this.#made.get(key);
		if (made) return made;
		const rate = source.sampleRate;
		let audio = source.getAudioData();
		const partner = source.linkedSample;
		if (partner && partner.sampleLength === source.sampleLength) {
			const other = partner.getAudioData();
			audio = audio.map((value, i) => (value + other[i]) / 2);
		}
		const start = attackStart(audio, rate) - Math.round(LEAD_IN * rate);
		if (start > 0) {
			audio = audio.slice(start);
			const fade = Math.round(FADE_IN * rate);
			for (let i = 0; i < fade; i++) audio[i] *= i / fade;
		} else if (start < 0) {
			const padded = new Float32Array(audio.length - start);
			padded.set(audio, -start);
			audio = padded;
		}
		const limit = Math.round(tail * rate);
		let loopStart = Math.max(0, source.loopStart - start);
		let loopEnd = Math.max(0, source.loopEnd - start);
		if (audio.length > limit) {
			audio = fadeOut(audio.slice(0, limit), Math.round(0.25 * rate));
			loopStart = Math.min(loopStart, limit - 1);
			loopEnd = Math.min(loopEnd, limit - 1);
		}
		const sample = new BasicSample(
			source.name.replace(/_[LR]$/, '').slice(0, 20),
			rate,
			source.originalKey,
			source.pitchCorrection,
			SampleTypes.monoSample,
			loopStart,
			loopEnd
		);
		sample.setAudioData(audio, rate);
		this.#bank.addSamples(sample);
		this.#made.set(key, sample);
		return sample;
	}

	#ids = new Map<BasicSample, number>();
	#id(sample: BasicSample): number {
		if (!this.#ids.has(sample)) this.#ids.set(sample, this.#ids.size);
		return this.#ids.get(sample)!;
	}
}

function fadeOut(audio: Float32Array, length: number): Float32Array {
	const start = Math.max(0, audio.length - length);
	for (let i = start; i < audio.length; i++)
		audio[i] *= (audio.length - i) / (audio.length - start);
	return audio;
}

/** Copies a zone's generators, except what addresses the old sample or what the new zone sets. */
function copyGenerators(from: BasicZone, to: BasicZone): void {
	for (const generator of from.generators) {
		if (SAMPLE_ADDRESSING.has(generator.type) || REBUILT.has(generator.type)) continue;
		to.setGenerator(generator.type, generator.value);
	}
}

/**
 * Moves the generators every zone of an instrument sets alike into its global
 * zone, which says the same in fewer of them: a SoundFont holds 65535 in all,
 * and the takes and technique sounds copy each instrument many times.
 */
function hoist(instrument: BasicInstrument): void {
	const [first, ...rest] = instrument.zones;
	if (!first) return;
	for (const { type, value } of [...first.generators]) {
		if (REBUILT.has(type) && type !== G.pan) continue;
		if (rest.some((zone) => zone.getGenerator(type, null) !== value)) continue;
		for (const zone of instrument.zones) zone.setGenerator(type, null);
		instrument.globalZone.setGenerator(type, value, false);
	}
}

/** The instrument zones a source preset plays, each with its key range narrowed by the preset zone's. */
function sourceZones(bank: BasicSoundBank): { zones: BasicInstrumentZone[]; global: BasicZone } {
	const preset = bank.presets[0];
	if (bank.presets.length !== 1 || preset.zones.length !== 1) {
		throw new Error(
			`expected one preset with one instrument, found ${bank.presets.length} presets`
		);
	}
	const instrument = preset.zones[0].instrument;
	return { zones: instrument.zones, global: instrument.globalZone };
}

/** Where a kept sample plays in the rebuilt instrument. */
interface Place {
	min: number;
	max: number;
	root?: number;
	tune?: number;
}

/** Rebuilds a source bank's instrument into `bank`: layers kept, mono, attacks aligned, tails cut. */
function trimmedInstrument(
	bank: BasicSoundBank,
	maker: SampleMaker,
	name: string,
	source: { zones: BasicInstrumentZone[]; global: BasicZone },
	layersOf: (zones: BasicInstrumentZone[]) => Layer[],
	tail: (key: number) => number,
	place: (zone: BasicInstrumentZone) => Place[]
): BasicInstrument {
	const instrument = new BasicInstrument();
	instrument.name = name.slice(0, 20);
	copyGenerators(source.global, instrument.globalZone);
	const byKeys = new Map<string, BasicInstrumentZone[]>();
	for (const zone of source.zones) {
		const key = `${zone.keyRange.min}-${zone.keyRange.max}`;
		byKeys.set(key, [...(byKeys.get(key) ?? []), zone]);
	}
	for (const zones of byKeys.values()) {
		for (const layer of layersOf(zones)) {
			for (const target of place(layer.zone)) {
				const sample = maker.make(voiceOf(layer.zone), tail(target.min));
				const zone = instrument.createZone(sample);
				copyGenerators(layer.zone, zone);
				zone.keyRange = { min: target.min, max: target.max };
				zone.velRange = { min: layer.min, max: layer.max };
				if (target.root !== undefined) zone.setGenerator(G.overridingRootKey, target.root);
				if (target.tune) zone.setGenerator(G.coarseTune, target.tune);
			}
		}
	}
	bank.addInstruments(instrument);
	return instrument;
}

// --- Building ----------------------------------------------------------------

function addPreset(
	bank: BasicSoundBank,
	instrument: BasicInstrument,
	name: string,
	program: number,
	bankMSB: number,
	drum = false
): BasicPreset {
	const preset = new BasicPreset(bank);
	preset.name = name.slice(0, 20);
	preset.program = program;
	preset.bankMSB = bankMSB;
	preset.bankLSB = 0;
	preset.isGMGSDrum = drum;
	preset.createZone(instrument);
	bank.addPresets(preset);
	return preset;
}

/**
 * A part's instrument, once per take: the first in bank 0 under each of its
 * programs, each further one in a bank of its own; in the banks of its
 * technique, when it is the programs' sound for one.
 */
function melodicPart(
	bank: BasicSoundBank,
	maker: SampleMaker,
	part: MelodicPart,
	from: BasicSoundBank,
	loudFrom: number,
	muting?: Muting
) {
	const source = sourceZones(from);
	const starts = startsOf(part, loudFrom);
	const tails = [part.tail, ...(part.takes ?? [])];
	if (tails.length > MAX_TAKES) throw new Error(`${part.name} has more than ${MAX_TAKES} takes`);
	if (part.borrowed && tails.length > 3)
		throw new Error(`${part.name} borrows more than two takes: a key has two beside it`);
	/** The key ranges the source has samples for, lowest first. */
	const ranges = [
		...new Map(
			source.zones.map((zone) => [`${zone.keyRange.min}-${zone.keyRange.max}`, zone.keyRange])
		).values()
	].sort((a, b) => a.min - b.min);
	/** The range whose samples a range plays in a borrowed take: the one above, then the one below; at either end, the second on the other side. */
	const lender = (range: number, take: number) => {
		const step = take === 1 ? 1 : -1;
		return ranges[range + step] ? range + step : range - 2 * step;
	};
	tails.forEach((tail, take) => {
		const lent = part.borrowed && take > 0;
		const instrument = trimmedInstrument(
			bank,
			maker,
			take === 0 ? part.name : `${part.name.slice(0, 17)} t${take + 1}`,
			source,
			(zones) => keepLayers(voicesOf(zones), part.layers, part.borrowed ? 0 : take, starts),
			() => tail,
			(zone) => {
				if (!lent) return [{ min: zone.keyRange.min, max: zone.keyRange.max }];
				const own = ranges.findIndex((range) => range.min === zone.keyRange.min);
				const root = zone.getGenerator(G.overridingRootKey, -1);
				return ranges
					.filter((_, range) => lender(range, take) === own)
					.map((range) => ({
						min: range.min,
						max: range.max,
						root: root >= 0 ? root : voiceOf(zone).originalKey
					}));
			}
		);
		// The lowest and highest samples stretch to the keys the instrument must reach.
		const lowest = Math.min(...instrument.zones.map((zone) => zone.keyRange.min));
		const highest = Math.max(...instrument.zones.map((zone) => zone.keyRange.max));
		for (const zone of instrument.zones) {
			if (zone.keyRange.min === lowest)
				zone.keyRange = { min: Math.min(lowest, part.keys[0]), max: zone.keyRange.max };
			if (zone.keyRange.max === highest)
				zone.keyRange = { min: zone.keyRange.min, max: Math.max(highest, part.keys[1]) };
			zone.setGenerator(G.releaseVolEnv, null);
			// Every layer is stored at full level: an amp must get those under the loudest lower.
			if (part.direct && starts.length > 0 && zone.velRange.max < starts[starts.length - 1])
				zone.setGenerator(G.initialAttenuation, Math.round(-SOFT_LAYER * 10 * 0.4), false);
			if (part.gain)
				zone.setGenerator(
					G.initialAttenuation,
					zone.getGenerator(G.initialAttenuation, 0) + Math.round(-part.gain * 10 * 0.4),
					false
				);
		}
		instrument.globalZone.setGenerator(G.releaseVolEnv, timecents(part.release));
		hoist(instrument);
		const presets = part.programs.map((program) =>
			addPreset(bank, instrument, part.name, program, bankOf(part.sound ?? 'plain', take))
		);
		if (!muting) return;
		const muted = mutedInstrument(bank, presets[0], presets[0].zones[0], muting, 'pm');
		for (const preset of presets) {
			bank.deletePreset(preset);
			addPreset(bank, muted, part.name, preset.program, preset.bankMSB);
		}
	});
}

/**
 * The base bank's standard kit merged with the part's keys, which replace the
 * kit's own. Each key is an instrument of its own, so that what the key sets
 * (its pitch, its place between the speakers, what it chokes) is said once and
 * not by each of its strengths. Returns the new kit's zones that play the
 * part's keys.
 */
function drumPart(
	bank: BasicSoundBank,
	maker: SampleMaker,
	part: DrumPart,
	from: BasicSoundBank
): BasicZone[] {
	const standard = bank.presets.find((preset) => preset.isGMGSDrum && preset.program === 0);
	if (!standard) throw new Error('the base bank has no standard kit (128:0)');
	const source = sourceZones(from);

	const preset = new BasicPreset(bank);
	preset.name = 'Standard';
	preset.program = 0;
	preset.bankMSB = 0;
	preset.bankLSB = 0;
	preset.isGMGSDrum = true;
	copyGenerators(standard.globalZone, preset.globalZone);
	const own: BasicZone[] = [];
	for (const [name, drum] of Object.entries(part.keys)) {
		const key = Number(name);
		const instrument = trimmedInstrument(
			bank,
			maker,
			`Tabster Kit ${key}`,
			{
				zones: source.zones.filter((zone) => zone.keyRange.min === drum.from),
				global: source.global
			},
			(zones) => keepStrengths(zones, part.layers),
			() => drum.tail ?? part.tail,
			() => [{ min: key, max: key, root: key - (drum.tune ?? 0) }]
		);
		if (instrument.zones.length === 0) throw new Error(`${part.source} has no key ${drum.from}`);
		const choke = part.chokes.findIndex((keys) => keys.includes(key));
		for (const zone of instrument.zones) {
			// The preset's zone says which key plays it.
			zone.keyRange = { min: -1, max: 127 };
			zone.setGenerator(G.pan, (drum.pan ?? 0) * 5);
			if (choke >= 0) zone.setGenerator(G.exclusiveClass, 100 + choke);
		}
		hoist(instrument);
		const zone = preset.createZone(instrument);
		zone.keyRange = { min: key, max: key };
		own.push(zone);
	}

	const replaced = new Set(Object.keys(part.keys).map(Number));
	// The base kit's zones play every other key.
	for (const zone of standard.zones) {
		for (const range of rangesWithout(zone.keyRange, replaced)) {
			const copy = preset.createZone(zone.instrument);
			copyGenerators(zone, copy);
			copy.keyRange = range;
			copy.velRange = { ...zone.velRange };
		}
	}
	bank.addPresets(preset);
	bank.deletePreset(standard);
	return own;
}

/** A key range split around the keys left out. */
function rangesWithout(range: { min: number; max: number }, out: Set<number>) {
	const ranges: { min: number; max: number }[] = [];
	let start: number | null = null;
	for (let key = Math.max(0, range.min); key <= range.max + 1; key++) {
		const inside = key <= range.max && !out.has(key);
		if (inside && start === null) start = key;
		if (!inside && start !== null) {
			ranges.push({ min: start, max: key - 1 });
			start = null;
		}
	}
	return ranges;
}

/** Whether a preset zone, through its instrument, plays a key. */
function plays(preset: BasicPreset, key: number): boolean {
	return preset.zones.some(
		(zone) =>
			zone.keyRange.min <= key &&
			key <= zone.keyRange.max &&
			zone.instrument.zones.some((inner) => inner.keyRange.min <= key && key <= inner.keyRange.max)
	);
}

/**
 * Every sample encoded as Ogg Vorbis with ffmpeg (several at a time), those of
 * SF3 banks again: alphaTab's Vorbis decoder turns some of their streams into
 * NaN, but plays ffmpeg's.
 */
async function compress(bank: BasicSoundBank, quality: number): Promise<void> {
	const work = path.join(CACHE, 'tmp');
	rmSync(work, { recursive: true, force: true });
	mkdirSync(work, { recursive: true });
	const pending = bank.samples;
	let next = 0;
	const worker = async () => {
		while (next < pending.length) {
			const index = next++;
			const sample = pending[index];
			const audio = sample.getAudioData();
			const wav = path.join(work, `${index}.wav`);
			const ogg = path.join(work, `${index}.ogg`);
			writeFileSync(wav, new Uint8Array(audioToWav([audio], sample.sampleRate)));
			await run('ffmpeg', [
				'-v',
				'error',
				'-y',
				'-i',
				wav,
				'-c:a',
				'libvorbis',
				'-q:a',
				String(quality),
				// Fixed stream serial numbers and tags, for the same bytes every time.
				'-fflags',
				'+bitexact',
				'-flags:a',
				'+bitexact',
				ogg
			]);
			sample.setRawData(new Uint8Array(readFileSync(ogg)), audio.length);
		}
	};
	await Promise.all(Array.from({ length: 8 }, worker));
	rmSync(work, { recursive: true, force: true });
}

// --- Levelling ---------------------------------------------------------------

/** The phrase a melodic program is measured with: single notes, then a chord, at its family's pitch. */
export function phrase(program: number): string {
	const bass = program >= 32 && program <= 39;
	const guitar = program >= 24 && program <= 31;
	const tuning = bass ? '(G2 D2 A1 E1)' : guitar ? '(E4 B3 G3 D3 A2 E2)' : '(E5 B4 G4 D4 A3 E3)';
	const notes = bass
		? ':4 0.4 2.3 2.2 2.1 | :4 5.4 7.3 (0.4 2.3) r |'
		: ':4 0.6 2.5 2.4 2.3 | :4 5.2 7.1 (0.6 2.5 2.4 1.3 0.2 0.1) r |';
	return `\\tempo 100\n\\track "Probe" { instrument ${program} }\n\\staff { tabs }\n\\tuning ${tuning}\n${notes}`;
}

/** The groove the standard kit is measured with: kick, snare and hi-hat, then crash, ride and toms. */
export const GROOVE = `\\tempo 100
\\track "Probe" { instrument percussion }
\\staff { score }
\\clef neutral
\\articulation defaults
:8 (KickHit HiHatClosed) HiHatClosed (SnareHit HiHatClosed) HiHatClosed (KickHit HiHatClosed) HiHatClosed (SnareHit HiHatClosed) HiHatClosed |
:4 (KickHit CrashMediumHit) RideMiddle HighTomHit LowTomHit |`;

/** How loud alphaTab plays an alphaTex probe with a SoundFont, in LUFS: through the amps of voicings.ts, or `amps` in place of some. */
export function measure(
	soundFont: Uint8Array,
	alphaTex: string,
	what: string,
	amps?: RenderOptions['amps']
): number {
	// The sound alone: a room would add to it, and a limiter hold it down. A
	// program with an amp as the amp puts it out, not yet turned up or down.
	const audio = renderAudio(alphaTex, [soundFont], null, { dry: true, trims: {}, amps });
	if (!Number.isFinite(audio.loudness))
		throw new Error(`${what} renders as ${audio.loudness} LUFS`);
	return audio.loudness;
}

/** Turns preset zones down (or up) by some decibels, on top of what they inherit from the preset's global zone. */
function attenuate(preset: BasicPreset, zones: BasicZone[], decibels: number): void {
	for (const zone of zones) {
		const current = zone.getGenerator(
			G.initialAttenuation,
			preset.globalZone.getGenerator(G.initialAttenuation, 0)
		);
		// spessasynth keeps attenuation as an EMU synthesizer plays it, 0.4 of
		// the file's centibels, which alphaTab plays as written. Unvalidated: a
		// negative attenuation is a boost, which alphaTab plays.
		zone.setGenerator(G.initialAttenuation, current + Math.round(decibels * 10 * 0.4), false);
	}
}

/**
 * Levels every melodic preset and the standard kit to the same loudness, as
 * alphaTab plays them: banks set their presets' levels for synthesizers that
 * apply SoundFont modulators and EMU's attenuation scale, which alphaTab does
 * not, so the same bank plays some programs 15 dB quieter than others there.
 * The kit's own keys keep the base kit's level against the replaced ones
 * (`baseKit`, the groove on the base kit before it was replaced). The sound
 * effects (programs 120 to 127) stay as the base bank has them: a phrase of
 * notes says nothing about how loud a helicopter is. Runs before the technique
 * sounds are added: only bank 0 and the banks of takes are there.
 *
 * A program the player puts through an amp is levelled after it: turning its
 * samples down would clean its sound up and hardly quieten it. Returns the
 * decibels each of those is to be turned up there.
 */
function level(
	bank: BasicSoundBank,
	target: number,
	kitZones: BasicZone[],
	baseKit?: number
): Record<number, number> {
	const soundFont = new Uint8Array(
		bank.writeSF3({ software: 'Tabster', writeExtendedLimits: false })
	);
	const trims: Record<number, number> = {};
	for (const preset of bank.presets) {
		if (preset.isGMGSDrum) {
			const kit = measure(soundFont, GROOVE, 'The standard kit');
			const replaced = preset.zones.filter((zone) => kitZones.includes(zone));
			const kept = preset.zones.filter((zone) => !kitZones.includes(zone));
			attenuate(preset, replaced, kit - target);
			attenuate(preset, kept, (baseKit ?? kit) - target);
			console.log(
				`  kit: ${kit.toFixed(1)} LUFS${baseKit === undefined ? '' : `, base kit ${baseKit.toFixed(1)}`}`
			);
		} else if (preset.bankMSB === 0 && preset.program < 120) {
			const program = measure(soundFont, phrase(preset.program), `Program ${preset.program}`);
			if (voicingOf(preset.program, false).amp) {
				trims[preset.program] = Math.round((target - program) * 10) / 10;
			} else {
				// Its further takes with it: the same instrument, played again.
				for (const take of bank.presets) {
					if (!take.isGMGSDrum && take.program === preset.program)
						attenuate(take, take.zones, program - target);
				}
			}
			console.log(
				`  ${String(preset.program).padStart(3)} ${preset.name.padEnd(20)} ${program.toFixed(1)} LUFS`
			);
		}
	}
	return trims;
}

export async function build(recipe: Recipe): Promise<{
	bank: BasicSoundBank;
	sounds: Record<number, ProgramSounds>;
	trims: Record<number, number>;
}> {
	await BasicSoundBank.ready;
	// The player's amps and the recipe must agree on which programs are a guitar's own signal.
	const own = recipe.melodic.filter((part) => !part.sound);
	const direct = new Set(own.filter((part) => part.direct).flatMap((part) => part.programs));
	for (let program = 0; program < 128; program++) {
		if (direct.has(program) !== (voicingOf(program, false).amp !== undefined))
			throw new Error(
				`program ${program} is ${direct.has(program) ? '' : 'not '}direct in the recipe, which the player's voicings.ts does not match`
			);
	}
	const packed = Object.entries(recipe.packs ?? {}).flatMap(([name, pack]) => {
		if (!/^[a-z]+$/.test(name) || name === CORE)
			throw new Error(`"${name}" cannot name a pack: lower-case letters, and not "${CORE}"`);
		return pack.programs;
	});
	const twice = packed.find((program, i) => packed.indexOf(program) !== i);
	if (twice !== undefined) throw new Error(`program ${twice} is in two packs`);
	// Not shared: the build turns it into its own.
	const bank = await readSource(recipe.base);
	const replaced = new Set(own.flatMap((part) => part.programs));
	for (const part of recipe.melodic) {
		if (!part.sound) continue;
		const takes = 1 + (part.takes?.length ?? 0);
		for (const program of part.programs) {
			const mine = own.find((other) => other.programs.includes(program));
			if (!mine || 1 + (mine.takes?.length ?? 0) < takes)
				throw new Error(
					`${part.name} is a sound of program ${program}, which has no part of as many takes`
				);
		}
	}
	// Only the General MIDI presets stay: alphaTab decodes every bank's preset of
	// a program a song uses, and every kit's samples of the keys it plays.
	for (const preset of [...bank.presets]) {
		const extra = preset.isGMGSDrum
			? preset.program !== 0
			: preset.bankMSB !== 0 || preset.bankLSB !== 0 || replaced.has(preset.program);
		if (extra) bank.deletePreset(preset);
	}
	const baseKit = recipe.drums
		? measure(new Uint8Array(bank.writeSF2({ writeExtendedLimits: false })), GROOVE, 'The base kit')
		: undefined;

	const maker = new SampleMaker(bank);
	for (const part of recipe.melodic) {
		console.log(`${part.name} from ${part.source}`);
		if (part.technique && !recipe.variants)
			throw new Error(`${part.name} plays a technique's sound, and the recipe has none`);
		melodicPart(
			bank,
			maker,
			part,
			await openSource(part.source, part.sfz),
			recipe.loudFrom,
			part.technique && recipe.variants?.[part.technique]
		);
	}
	let kitZones: BasicZone[] = [];
	if (recipe.drums) {
		console.log(`Drums from ${recipe.drums.source}`);
		kitZones = drumPart(bank, maker, recipe.drums, await openSource(recipe.drums.source));
	}
	const kit = bank.presets.find((preset) => preset.isGMGSDrum && preset.program === 0);
	// alphaTab's metronome and count-in click on key 33 of the standard kit.
	if (!kit || !plays(kit, 33)) throw new Error('the standard kit has no key 33 for the metronome');

	bank.removeUnusedElements();
	bank.flush();
	console.log(`Compressing ${bank.samples.length} samples`);
	await compress(bank, recipe.quality);
	console.log(`Levelling to ${recipe.loudness} LUFS`);
	const trims = level(bank, recipe.loudness, kitZones, baseKit);
	const sounds: Record<number, ProgramSounds> = {};
	for (const part of own) {
		const tails = [part.tail, ...(part.takes ?? [])];
		const starts = startsOf(part, recipe.loudFrom);
		for (const program of part.programs) {
			sounds[program] = {
				...(part.takes ? { tails } : {}),
				banks: { plain: tails.map((_, take) => bankOf('plain', take)) },
				...(starts.length > 0 ? { layers: starts } : {})
			};
		}
	}
	for (const part of recipe.melodic) {
		const sound = part.sound;
		if (!sound) continue;
		for (const program of part.programs) {
			const preset = (bankMSB: number) =>
				bank.presets.find(
					(other) => !other.isGMGSDrum && other.program === program && other.bankMSB === bankMSB
				)!;
			const keys = Array.from({ length: 128 }, (_, key) => key);
			checkKeys(
				preset(bankOf(sound, 0)),
				keys.filter((key) => plays(preset(0), key))
			);
			sounds[program].banks[sound] = [part.tail, ...(part.takes ?? [])].map((_, take) =>
				bankOf(sound, take)
			);
		}
	}
	if (recipe.variants) addVariants(bank, recipe.variants, sounds);
	return { bank, sounds, trims };
}

/** The name of the file every song loads, where a pack has its own. */
const CORE = 'tabster';

/** One of the files a built SoundFont is written as: a pack, or (null) the one every song loads. */
interface SoundFile {
	pack: string | null;
	bytes: Uint8Array;
}

/**
 * The files a built bank is written as: one for each of the recipe's packs,
 * with every preset of its programs and only what those play, and the bank
 * without them. Fails past what the format's 16-bit indices hold.
 */
function filesOf(bank: BasicSoundBank, recipe: Recipe): SoundFile[] {
	const write = (file: BasicSoundBank) => {
		file.removeUnusedElements();
		file.flush();
		file.soundBankInfo.name = 'Tabster';
		// A fixed date, for the same bytes every time.
		file.soundBankInfo.creationDate = new Date(0);
		return new Uint8Array(file.writeSF3({ software: 'Tabster', writeExtendedLimits: false }));
	};
	const packs = Object.entries(recipe.packs ?? {}).map(([pack, { programs }]) => {
		const file = BasicSoundBank.copyFrom(bank);
		for (const preset of [...file.presets]) {
			if (preset.isGMGSDrum || !programs.includes(preset.program)) file.deletePreset(preset);
		}
		const missing = programs.find(
			(program) => !file.presets.some((preset) => preset.program === program)
		);
		if (missing !== undefined) throw new Error(`the pack "${pack}" has no program ${missing}`);
		return { pack, bytes: write(file) };
	});
	const packed = new Set(Object.values(recipe.packs ?? {}).flatMap((pack) => pack.programs));
	for (const preset of [...bank.presets]) {
		if (!preset.isGMGSDrum && packed.has(preset.program)) bank.deletePreset(preset);
	}
	return [{ pack: null, bytes: write(bank) }, ...packs];
}

// --- Technique sounds --------------------------------------------------------

const cents = (hertz: number) => Math.round(1200 * Math.log2(hertz / 8.176));
const timecents = (seconds: number) => Math.round(1200 * Math.log2(seconds));
const frequency = (key: number) => 440 * 2 ** ((key - 69) / 12);

/** The velocity alphaTab plays a forte note at, the most common. */
const FORTE = 95;

type PresetZone = BasicPreset['zones'][number];

/** Generators that shape the filter and the envelopes, which a variant sets itself. */
const SHAPING = [8, 11, ...Array.from({ length: 16 }, (_, i) => 25 + i)] as GeneratorType[];
/** Generators that shape the filter, which a harmonic sets itself. */
const FILTERING = [G.initialFilterFc, G.modEnvToFilterFc];

/** A zone's copy in another instrument or preset: every generator but the ones linking it to its sample or instrument, and those left out. */
function copyZone(from: BasicZone, to: BasicZone, leaveOut: readonly GeneratorType[] = []): void {
	for (const generator of from.generators) {
		if (generator.type === G.instrument || generator.type === G.sampleID) continue;
		if (leaveOut.includes(generator.type)) continue;
		to.setGenerator(generator.type, generator.value, false);
	}
	if (from.hasKeyRange) to.keyRange = { ...from.keyRange };
	if (from.hasVelRange) to.velRange = { ...from.velRange };
}

/**
 * An instrument zone's copy for a variant of one preset zone: the preset's
 * offsets of some generators (a synthesizer adds them to the instrument's)
 * moved into it, as the variant preset leaves them out. Some presets rely on
 * theirs, like Synth Bass 1, whose instrument waits 0.1 s before it sounds.
 */
function movedZone(
	to: BasicInstrument,
	preset: BasicPreset,
	presetZone: PresetZone,
	zone: BasicInstrumentZone,
	moved: readonly GeneratorType[]
): BasicInstrumentZone {
	const copy = to.createZone(zone.sample);
	copyZone(zone, copy);
	const global = presetZone.instrument.globalZone;
	for (const type of moved) {
		const own = zone.getGenerator(type, global.getGenerator(type, GeneratorLimits[type].def));
		const offset = presetZone.getGenerator(type, preset.globalZone.getGenerator(type, 0));
		copy.setGenerator(type, own + offset, false);
	}
	return copy;
}

/**
 * A preset zone's instrument copied to play its samples muffled and short;
 * the samples are shared, so it costs no memory. The filter closes with the
 * modulation envelope's attack: alphaTab's synthesizer moves an envelope only
 * while it rises, so a falling one (its decay) would hold, then drop at once.
 */
function mutedInstrument(
	bank: BasicSoundBank,
	preset: BasicPreset,
	presetZone: PresetZone,
	muting: Muting,
	label: string
): BasicInstrument {
	const instrument = presetZone.instrument;
	const muted = new BasicInstrument();
	muted.name = `${instrument.name.slice(0, 15)} ${label}`;
	copyZone(instrument.globalZone, muted.globalZone);
	// alphaTab scales a modulation attack by velocity, (145 - velocity) / 144.
	const attack = muting.close / ((145 - FORTE) / 144);
	for (const zone of instrument.zones) {
		const copy = movedZone(muted, preset, presetZone, zone, SHAPING);
		const own = copy.getGenerator(G.initialFilterFc, 13500);
		const open = Math.min(own, cents(muting.open));
		copy.setGenerator(G.initialFilterFc, open);
		copy.setGenerator(G.modEnvToFilterFc, Math.min(own, cents(muting.cutoff)) - open);
		copy.setGenerator(G.modEnvToPitch, 0);
		copy.setGenerator(G.delayModEnv, -12000);
		copy.setGenerator(G.attackModEnv, timecents(attack));
		copy.setGenerator(G.holdModEnv, -12000);
		copy.setGenerator(G.decayModEnv, -12000);
		// Held closed: no fall from the top of the envelope.
		copy.setGenerator(G.sustainModEnv, 0);
		copy.setGenerator(G.keynumToModEnvHold, 0);
		copy.setGenerator(G.keynumToModEnvDecay, 0);
		copy.setGenerator(G.holdVolEnv, timecents(muting.hold));
		copy.setGenerator(G.keynumToVolEnvHold, 0);
		copy.setGenerator(G.keynumToVolEnvDecay, 0);
		copy.setGenerator(G.decayVolEnv, timecents(muting.decay));
		// Down to silence: the decay does not stop at a sustain level.
		copy.setGenerator(G.sustainVolEnv, 1000);
		// Never ringing on longer than the open note does.
		copy.setGenerator(
			G.releaseVolEnv,
			Math.min(copy.getGenerator(G.releaseVolEnv, 12000), timecents(muting.release))
		);
	}
	hoist(muted);
	bank.addInstruments(muted);
	return muted;
}

/** Generators a legato sound sets itself. */
const COMING_IN = [G.attackVolEnv, G.initialFilterFc];

/** A preset zone's instrument copied to come in softly and a little duller; the samples are shared. */
function legatoInstrument(
	bank: BasicSoundBank,
	preset: BasicPreset,
	presetZone: PresetZone,
	legato: Legato
): BasicInstrument {
	const instrument = presetZone.instrument;
	const slurred = new BasicInstrument();
	slurred.name = `${instrument.name.slice(0, 15)} leg`;
	copyZone(instrument.globalZone, slurred.globalZone, COMING_IN);
	for (const zone of instrument.zones) {
		const copy = movedZone(slurred, preset, presetZone, zone, COMING_IN);
		copy.setGenerator(G.attackVolEnv, timecents(legato.attack));
		copy.setGenerator(
			G.initialFilterFc,
			Math.min(copy.getGenerator(G.initialFilterFc, 13500), cents(legato.cutoff))
		);
	}
	hoist(slurred);
	bank.addInstruments(slurred);
	return slurred;
}

/**
 * A preset zone's instrument copied for harmonics: a zone per key, each
 * filtered at a multiple of its key's frequency (no generator follows the key,
 * and alphaTab ignores modulators), the highest reaching the top key, where
 * harmonics go.
 */
function harmonicInstrument(
	bank: BasicSoundBank,
	preset: BasicPreset,
	presetZone: PresetZone,
	harmonic: Harmonic
): BasicInstrument {
	const instrument = presetZone.instrument;
	const ringing = new BasicInstrument();
	ringing.name = `${instrument.name.slice(0, 15)} harm`;
	copyZone(instrument.globalZone, ringing.globalZone, FILTERING);
	const top = Math.max(...instrument.zones.map((zone) => zone.keyRange.max));
	for (const zone of instrument.zones) {
		const max = zone.keyRange.max === top ? 127 : zone.keyRange.max;
		for (let key = Math.max(0, zone.keyRange.min); key <= max; key++) {
			const copy = movedZone(ringing, preset, presetZone, zone, FILTERING);
			copy.keyRange = { min: key, max: key };
			const own = copy.getGenerator(G.initialFilterFc, 13500);
			copy.setGenerator(G.initialFilterFc, Math.min(own, cents(harmonic.ratio * frequency(key))));
			copy.setGenerator(G.modEnvToFilterFc, 0);
		}
	}
	hoist(ringing);
	bank.addInstruments(ringing);
	return ringing;
}

/** A preset's copy in another bank: other instruments, its generators but those its instruments took, some decibels louder. */
function variantPreset(
	bank: BasicSoundBank,
	from: BasicPreset,
	technique: Technique,
	bankMSB: number,
	moved: readonly GeneratorType[],
	gain: number,
	instrumentFor: (zone: PresetZone) => BasicInstrument
): BasicPreset {
	const preset = new BasicPreset(bank);
	preset.name = `${from.name.slice(0, 13)} ${technique}`.slice(0, 20);
	preset.program = from.program;
	preset.bankMSB = bankMSB;
	preset.bankLSB = 0;
	copyZone(from.globalZone, preset.globalZone, moved);
	for (const zone of from.zones) copyZone(zone, preset.createZone(instrumentFor(zone)), moved);
	attenuate(preset, preset.zones, -gain);
	bank.addPresets(preset);
	return preset;
}

/** Fails the build unless a variant plays every key it must. */
function checkKeys(preset: BasicPreset, keys: number[]): void {
	const missing = keys.find((key) => !plays(preset, key));
	if (missing !== undefined) throw new Error(`${preset.name} does not play key ${missing}`);
}

/**
 * Adds the technique sounds, each program's own samples (no free bank has
 * real ones): palm-muted and dead notes muffled and short and legato notes
 * without the pick, for each take; harmonics filtered down to their fundamental, the first take only (they are
 * rare, and a zone a key costs many generators). Variants copy their
 * program's levelled attenuation. Adds the banks each program has to `sounds`.
 */
function addVariants(
	bank: BasicSoundBank,
	variants: Variants,
	sounds: Record<number, ProgramSounds>
): void {
	/** The takes of each program: its preset in bank 0, then those in the banks of takes. */
	const takesOf = (program: number) =>
		Array.from({ length: MAX_TAKES }, (_, take) =>
			bank.presets.find(
				(preset) =>
					!preset.isGMGSDrum &&
					preset.program === program &&
					preset.bankMSB === bankOf('plain', take)
			)
		).filter((preset) => preset !== undefined);
	/** Presets that play the same instrument the same way share its variants. */
	const made = new Map<string, BasicInstrument>();
	const shared = (
		kind: string,
		preset: BasicPreset,
		zone: PresetZone,
		moved: readonly GeneratorType[],
		make: () => BasicInstrument
	) => {
		const offsets = moved.map((type) =>
			zone.getGenerator(type, preset.globalZone.getGenerator(type, 0))
		);
		const key = `${kind}:${bank.instruments.indexOf(zone.instrument)}:${offsets.join()}`;
		if (!made.has(key)) made.set(key, make());
		return made.get(key)!;
	};

	for (const program of variants.programs) {
		const takes = takesOf(program);
		if (takes.length === 0) continue;
		const keys = Array.from({ length: 128 }, (_, key) => key).filter((key) => plays(takes[0], key));
		const banks = (sounds[program] ??= { banks: { plain: [0] } }).banks;
		for (const technique of ['palmMute', 'dead'] as const) {
			// A part of the recipe is this sound already.
			if (banks[technique]) continue;
			const muting = variants[technique];
			const label = technique === 'dead' ? 'dead' : 'pm';
			banks[technique] = takes.map((preset, take) => {
				const muted = variantPreset(
					bank,
					preset,
					technique,
					bankOf(technique, take),
					SHAPING,
					muting.gain,
					(zone) =>
						shared(technique, preset, zone, SHAPING, () =>
							mutedInstrument(bank, preset, zone, muting, label)
						)
				);
				checkKeys(muted, keys);
				return muted.bankMSB;
			});
		}
		banks.legato = takes.map((preset, take) => {
			const slurred = variantPreset(
				bank,
				preset,
				'legato',
				bankOf('legato', take),
				COMING_IN,
				variants.legato.gain,
				(zone) =>
					shared('legato', preset, zone, COMING_IN, () =>
						legatoInstrument(bank, preset, zone, variants.legato)
					)
			);
			checkKeys(slurred, keys);
			return slurred.bankMSB;
		});
		if (!variants.harmonic.plain.includes(program)) {
			const preset = takes[0];
			const harmonic = variantPreset(
				bank,
				preset,
				'harmonic',
				bankOf('harmonic', 0),
				FILTERING,
				variants.harmonic.gain,
				(zone) =>
					shared('harmonic', preset, zone, FILTERING, () =>
						harmonicInstrument(bank, preset, zone, variants.harmonic)
					)
			);
			// Harmonics sound above the notes fretted: up to the top key.
			const top = Math.max(...harmonic.zones.map((zone) => zone.keyRange.max));
			for (const zone of harmonic.zones) {
				if (zone.keyRange.max === top) zone.keyRange = { min: zone.keyRange.min, max: 127 };
			}
			checkKeys(
				harmonic,
				Array.from({ length: 128 - keys[0] }, (_, i) => keys[0] + i)
			);
			banks.harmonic = [harmonic.bankMSB];
		}
	}
}

// --- Installing --------------------------------------------------------------

const SOUNDS = path.join(ROOT, 'static/sounds');
const SOUND_SET = path.join(ROOT, 'src/lib/player/sound-set.ts');

/** The sources a recipe takes sounds from, the base first. */
function usedSources(recipe: Recipe): string[] {
	const ids = [recipe.base, ...recipe.melodic.map((part) => part.source)];
	if (recipe.drums) ids.push(recipe.drums.source);
	return [...new Set(ids)];
}

/** The credits each bank's licence asks for: who made it, under which licence, what was changed. */
function credits(recipe: Recipe, names: string[]): string {
	const plays = new Map<string, string[]>([[recipe.base, ['every other instrument and drum']]]);
	for (const part of recipe.melodic) {
		plays.set(part.source, [...(plays.get(part.source) ?? []), part.name]);
	}
	if (recipe.drums) {
		const keys = Object.keys(recipe.drums.keys)
			.map(Number)
			.sort((a, b) => a - b);
		plays.set(recipe.drums.source, [
			...(plays.get(recipe.drums.source) ?? []),
			`the standard kit's keys ${keys.join(', ')}`
		]);
	}
	const entries = usedSources(recipe).map((id) => {
		const source = SOURCES[id];
		const lines = [
			source.name,
			`  By ${source.author}`,
			`  Licence: ${source.licence}, ${source.licenceUrl}`,
			...(source.licenceFile ? [`  The licence's text: ${licenceName(id)}`] : []),
			`  From ${source.homepage}`,
			`  Plays: ${(plays.get(id) ?? []).join('; ')}`,
			...(source.notice ? wrap(source.notice, 76).map((line) => `  ${line}`) : [])
		];
		return lines.join('\n');
	});
	const [core, ...packs] = names;
	const files =
		packs.length === 0
			? `${core} is Tabster's SoundFont.`
			: `Tabster's sounds are the SoundFont files here: ${core}, which every song loads, and ${packs.join(', ')}, each loaded for the songs that play its instruments.`;
	const changes = `scripts/sounds/build.ts builds ${packs.length === 0 ? 'it' : 'them'} from the sound banks below, following scripts/sounds/tabster.json. Every sample is re-encoded as Ogg Vorbis, and every instrument's level is changed. The first bank's samples are otherwise as published; what its modulators do to a forte note is written into its filter and envelope settings. The other banks' samples are cut shorter, mixed to mono and moved so that every note starts at the same point, and their filter and envelope settings are changed.`;
	return `Tabster's sounds
================

${wrap(`${files} ${changes}`, 78).join('\n')}

${entries.join('\n\n')}
`;
}

const licenceName = (id: string) => `LICENCE-${id}.txt`;

function wrap(text: string, width: number): string[] {
	const lines: string[] = [];
	let line = '';
	for (const word of text.split(/\s+/)) {
		if (line && line.length + 1 + word.length > width) {
			lines.push(line);
			line = word;
		} else {
			line = line ? `${line} ${word}` : word;
		}
	}
	if (line) lines.push(line);
	return lines;
}

/** Puts a built SoundFont's files where the app serves them, with their credits and licences, and points the app at them. */
async function install(
	recipe: Recipe,
	files: SoundFile[],
	sounds: Record<number, ProgramSounds>,
	trims: Record<number, number>
): Promise<void> {
	const named = files.map(({ pack, bytes }) => ({
		pack,
		bytes,
		name: `${pack ?? CORE}-${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}.sf3`
	}));
	rmSync(SOUNDS, { recursive: true, force: true });
	mkdirSync(SOUNDS, { recursive: true });
	for (const { name, bytes } of named) writeFileSync(path.join(SOUNDS, name), bytes);
	writeFileSync(
		path.join(SOUNDS, 'CREDITS.txt'),
		credits(
			recipe,
			named.map((file) => file.name)
		)
	);
	for (const id of usedSources(recipe)) {
		const licence = SOURCES[id].licenceFile;
		if (licence) copyFileSync(await sourceFile(id, licence), path.join(SOUNDS, licenceName(id)));
	}
	const packs = named.flatMap(({ pack, name }) =>
		pack === null ? [] : [{ file: `/sounds/${name}`, ...recipe.packs![pack] }]
	);
	const source = `// Written by scripts/sounds/build.ts: do not edit.

import type { SoundTable } from './realism';
import type { SoundPack } from './sound-files';

/** Tabster's SoundFont (static/sounds/). Its name changes with its content, so a stored copy never goes stale. */
export const SOUNDFONT = '/sounds/${named[0].name}';

/** The files of its other sounds, each loaded only for a song that plays one of its programs (sound-files.ts). */
export const PACKS: readonly SoundPack[] = ${JSON.stringify(packs)};

/** Decibels each program with an amp (effects/voicings.ts) is turned up after it, to the level of the others. */
export const TRIMS: Record<number, number> = ${JSON.stringify(trims)};

/** Each program's sounds beyond its own: the banks of its takes and technique sounds, which realism.ts switches to. */
export const SOUNDS: SoundTable = ${JSON.stringify(sounds)};
`;
	writeFileSync(
		SOUND_SET,
		await format(source, { ...(await resolveConfig(SOUND_SET)), filepath: SOUND_SET })
	);
	for (const { name, bytes } of named)
		console.log(`static/sounds/${name}: ${(bytes.length / 1e6).toFixed(1)} MB`);
}

/** How many presets, instruments, zones and generators a SoundFont file holds, of the 65535 its indices allow each. */
function records(bytes: Uint8Array): string {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const id = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
	const sizes: Record<string, number> = {
		phdr: 38,
		pbag: 4,
		pgen: 4,
		inst: 22,
		ibag: 4,
		igen: 4,
		shdr: 46
	};
	const counts: string[] = [];
	// RIFF, its size and "sfbk", then the lists: the last, "pdta", holds the records.
	for (let list = 12; list < bytes.length; list += 8 + view.getUint32(list + 4, true)) {
		if (id(list + 8) !== 'pdta') continue;
		const end = list + 8 + view.getUint32(list + 4, true);
		for (let chunk = list + 12; chunk < end; chunk += 8 + view.getUint32(chunk + 4, true)) {
			const size = sizes[id(chunk)];
			if (size) counts.push(`${id(chunk)} ${view.getUint32(chunk + 4, true) / size - 1}`);
		}
	}
	return `Records: ${counts.join(', ')}`;
}

/** node scripts/sounds/run.js build [<recipe.json> <out.sf3>] */
export async function main(args: string[]): Promise<void> {
	const [recipeFile, out] = args;
	if (recipeFile && !out) {
		throw new Error('usage: node scripts/sounds/run.js build [<recipe.json> <out.sf3>]');
	}
	const recipe = JSON.parse(
		readFileSync(recipeFile ?? path.join(import.meta.dirname, 'tabster.json'), 'utf8')
	) as Recipe;
	const { bank, sounds, trims } = await build(recipe);
	const files = filesOf(bank, recipe);
	for (const { pack, bytes } of files) console.log(`${pack ?? CORE}: ${records(bytes)}`);
	if (!out) return install(recipe, files, sounds, trims);
	for (const { pack, bytes } of files) {
		const file = pack === null ? out : out.replace(/\.sf3$/, `-${pack}.sf3`);
		writeFileSync(file, bytes);
		console.log(`${file}: ${(bytes.length / 1e6).toFixed(1)} MB`);
	}
	writeFileSync(out.replace(/\.sf3$/, '.json'), JSON.stringify({ sounds, trims }));
}
