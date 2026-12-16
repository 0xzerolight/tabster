// Builds Tabster's SoundFont from the banks in sources.json, following a
// recipe (tabster.json is the app's): a General MIDI base bank whose guitars,
// basses and drum kit are replaced by multisampled ones, trimmed to fit a
// browser's memory and written as one SF3.
//
//   node scripts/sounds/run.js build                       the app's sounds
//   node scripts/sounds/run.js build <recipe.json> <out.sf3>   a candidate
//
// The app's sounds go to static/sounds/ (the SoundFont, named after its
// content, with the credits and licences its banks ask for) and
// src/lib/player/sound-set.ts (its URL). The same recipe and tools give the
// same bytes, so a rebuild only changes the file when the sounds change.
//
// Run by hand, never by the build: it downloads to .sounds-cache/ and needs
// 7z, tar and ffmpeg (with libvorbis) on the PATH.
//
// alphaTab decodes every sample a song's programs use into Float32, so what a
// tab costs in memory is the samples of its programs; trimming here (one
// sample per velocity layer, mono, short tails) is what keeps that small.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { format, resolveConfig } from 'prettier';
import { renderAudio } from './listen.ts';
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
	sha256: string;
	/** The SoundFont inside the downloaded archive; absent when the download is the SoundFont. */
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
	/** Velocity layers kept, spread from the softest to the loudest. */
	layers: number;
}

/** A source drum key played at a General MIDI key. */
export interface DrumKey {
	from: number;
	/** Semitones up (or down) from the recorded pitch. */
	tune?: number;
	/** Overrides the part's tail for this key. */
	tail?: number;
}

/** A multisampled kit standing in for the base bank's standard kit (128:0), key by key. */
export interface DrumPart {
	source: string;
	tail: number;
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

/** Technique sounds for some programs, in banks of their own (VARIANT_BANKS) that realism.ts switches to. */
export interface Variants {
	programs: number[];
	palmMute: Muting;
	dead: Muting;
	harmonic: Harmonic;
}

/** The banks of the technique sounds: banks no General MIDI, GS or XG file uses for a melodic program. */
export const VARIANT_BANKS = { palmMute: 101, dead: 102, harmonic: 103 } as const;
export type Technique = keyof typeof VARIANT_BANKS;

export interface Recipe {
	base: string;
	melodic: MelodicPart[];
	drums?: DrumPart;
	/** Vorbis quality (ffmpeg's -q:a, 0 to 10). */
	quality: number;
	/** The loudness, in LUFS, every program and the standard kit are levelled to (see `level`). */
	loudness: number;
	variants?: Variants;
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

/**
 * Downloads (once, checked against its SHA-256) and unpacks a source; returns
 * the path of a file inside it, its SoundFont unless told otherwise.
 */
export async function sourceFile(id: string, inside = SOURCES[id]?.file): Promise<string> {
	const source = SOURCES[id];
	if (!source) throw new Error(`Unknown source "${id}"`);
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
	const hash = createHash('sha256').update(readFileSync(download)).digest('hex');
	if (hash !== source.sha256)
		throw new Error(`${download}: SHA-256 ${hash}, expected ${source.sha256}`);
	if (!inside) return download;

	const unpacked = path.join(
		CACHE,
		'unpacked',
		path.basename(download).replace(/\.(7z|tar\.xz)$/, '')
	);
	const file = path.join(unpacked, inside);
	if (!existsSync(file)) {
		mkdirSync(unpacked, { recursive: true });
		if (download.endsWith('.7z')) await run('7z', ['x', '-y', `-o${unpacked}`, download]);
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

/** A source's bank, downloaded if need be, with its modulators baked in. */
async function openSource(id: string): Promise<BasicSoundBank> {
	return bakeModulators(loadBank(await sourceFile(id)));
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

/** A voice kept, with the velocities it now answers. */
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

/**
 * Keeps `count` of a key range's samples, spread from the softest to the
 * loudest, and shares the velocities out between them. Round robins (samples
 * of the same strength) collapse to one: alphaTab plays the same velocity for
 * the same dynamic, so only one of them would ever sound anyway. A boundary
 * stays where the source put it when two kept samples did not overlap there.
 */
function keepLayers(voices: Voice[], count: number): Layer[] {
	const low = voices[0].center;
	const high = voices[voices.length - 1].center;
	const kept: Voice[] = [];
	for (let i = 0; i < Math.min(count, voices.length); i++) {
		const target = count === 1 ? high : low + ((high - low) * i) / (count - 1);
		const nearest = voices
			.filter((voice) => !kept.includes(voice))
			.reduce((best, voice) =>
				Math.abs(voice.center - target) < Math.abs(best.center - target) ? voice : best
			);
		kept.push(nearest);
	}
	kept.sort((a, b) => a.center - b.center);
	return kept.map((voice, i) => {
		const below = kept[i - 1];
		const above = kept[i + 1];
		const boundary = (a: Voice, b: Voice) =>
			a.max < b.min ? a.max : Math.floor((a.center + b.center) / 2);
		return {
			zone: voice.zone,
			min: below ? boundary(below, voice) + 1 : 0,
			max: above ? boundary(voice, above) : 127
		};
	});
}

/** Mono copies of the samples kept, cut to their tail: one per source sample and tail. */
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
		let audio = source.getAudioData();
		const partner = source.linkedSample;
		if (partner && partner.sampleLength === source.sampleLength) {
			const other = partner.getAudioData();
			audio = audio.map((value, i) => (value + other[i]) / 2);
		}
		const limit = Math.round(tail * source.sampleRate);
		let loopStart = source.loopStart;
		let loopEnd = source.loopEnd;
		if (audio.length > limit) {
			audio = fadeOut(audio.slice(0, limit), Math.round(0.25 * source.sampleRate));
			loopStart = Math.min(loopStart, limit - 1);
			loopEnd = Math.min(loopEnd, limit - 1);
		}
		const sample = new BasicSample(
			source.name.replace(/_[LR]$/, '').slice(0, 20),
			source.sampleRate,
			source.originalKey,
			source.pitchCorrection,
			SampleTypes.monoSample,
			loopStart,
			loopEnd
		);
		sample.setAudioData(audio, source.sampleRate);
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

/** Rebuilds a source bank's instrument into `bank`: layers kept, mono, tails cut. */
function trimmedInstrument(
	bank: BasicSoundBank,
	maker: SampleMaker,
	name: string,
	source: { zones: BasicInstrumentZone[]; global: BasicZone },
	layers: number,
	tail: (key: number) => number,
	place: (zone: BasicInstrumentZone) => { min: number; max: number; root?: number; tune?: number }[]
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
		for (const layer of keepLayers(voicesOf(zones), layers)) {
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

function melodicPart(
	bank: BasicSoundBank,
	maker: SampleMaker,
	part: MelodicPart,
	from: BasicSoundBank
) {
	const source = sourceZones(from);
	const instrument = trimmedInstrument(
		bank,
		maker,
		part.name,
		source,
		part.layers,
		() => part.tail,
		(zone) => [{ min: zone.keyRange.min, max: zone.keyRange.max }]
	);
	// The lowest and highest samples stretch to the keys the instrument must reach.
	const lowest = Math.min(...instrument.zones.map((zone) => zone.keyRange.min));
	const highest = Math.max(...instrument.zones.map((zone) => zone.keyRange.max));
	for (const zone of instrument.zones) {
		if (zone.keyRange.min === lowest)
			zone.keyRange = { min: Math.min(lowest, part.keys[0]), max: zone.keyRange.max };
		if (zone.keyRange.max === highest)
			zone.keyRange = { min: zone.keyRange.min, max: Math.max(highest, part.keys[1]) };
	}
	for (const program of part.programs) addPreset(bank, instrument, part.name, program, 0);
}

/**
 * The base bank's standard kit merged with the part's keys, which replace the
 * kit's own. Returns the new kit's zones that play the part's keys.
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
	const targets = new Map<number, { key: number; drum: DrumKey }[]>();
	for (const [key, drum] of Object.entries(part.keys)) {
		targets.set(drum.from, [...(targets.get(drum.from) ?? []), { key: Number(key), drum }]);
	}
	const tails = new Map(
		Object.entries(part.keys).map(([key, drum]) => [Number(key), drum.tail ?? part.tail])
	);
	const used = source.zones.filter((zone) => targets.has(zone.keyRange.min));
	const kit = trimmedInstrument(
		bank,
		maker,
		'Tabster Kit',
		{ zones: used, global: source.global },
		part.layers,
		(key) => tails.get(key) ?? part.tail,
		(zone) =>
			(targets.get(zone.keyRange.min) ?? []).map(({ key, drum }) => ({
				min: key,
				max: key,
				root: key - (drum.tune ?? 0)
			}))
	);
	part.chokes.forEach((keys, i) => {
		for (const zone of kit.zones)
			if (keys.includes(zone.keyRange.min)) zone.setGenerator(G.exclusiveClass, 100 + i);
	});

	const replaced = new Set(Object.keys(part.keys).map(Number));
	const preset = addPreset(bank, kit, 'Standard', 0, 0, true);
	const own = [...preset.zones];
	copyGenerators(standard.globalZone, preset.globalZone);
	// The base kit's zones play every other key.
	for (const zone of standard.zones) {
		for (const range of rangesWithout(zone.keyRange, replaced)) {
			const copy = preset.createZone(zone.instrument);
			copyGenerators(zone, copy);
			copy.keyRange = range;
			copy.velRange = { ...zone.velRange };
		}
	}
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

/** How loud alphaTab plays an alphaTex probe with a SoundFont, in LUFS. */
function measure(soundFont: Uint8Array, alphaTex: string, what: string): number {
	const audio = renderAudio(alphaTex, [soundFont]);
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
 * notes says nothing about how loud a helicopter is.
 */
function level(
	bank: BasicSoundBank,
	target: number,
	kitZones: BasicZone[],
	baseKit?: number
): void {
	const soundFont = new Uint8Array(
		bank.writeSF3({ software: 'Tabster', writeExtendedLimits: false })
	);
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
		} else if (preset.program < 120) {
			const program = measure(soundFont, phrase(preset.program), `Program ${preset.program}`);
			attenuate(preset, preset.zones, program - target);
			console.log(
				`  ${String(preset.program).padStart(3)} ${preset.name.padEnd(20)} ${program.toFixed(1)} LUFS`
			);
		}
	}
}

export async function build(
	recipe: Recipe
): Promise<{ bank: BasicSoundBank; variants: Record<number, Partial<Record<Technique, number>>> }> {
	await BasicSoundBank.ready;
	const bank = await openSource(recipe.base);
	const replaced = new Set(recipe.melodic.flatMap((part) => part.programs));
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
		melodicPart(bank, maker, part, await openSource(part.source));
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
	level(bank, recipe.loudness, kitZones, baseKit);
	const variants = recipe.variants ? addVariants(bank, recipe.variants) : {};
	bank.soundBankInfo.name = 'Tabster';
	// A fixed date, for the same bytes every time.
	bank.soundBankInfo.creationDate = new Date(0);
	return { bank, variants };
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
		copy.setGenerator(G.releaseVolEnv, timecents(muting.release));
	}
	bank.addInstruments(muted);
	return muted;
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
	bank.addInstruments(ringing);
	return ringing;
}

/** A preset's copy in a variant bank: other instruments, its generators but those its instruments took, some decibels louder. */
function variantPreset(
	bank: BasicSoundBank,
	from: BasicPreset,
	technique: Technique,
	moved: readonly GeneratorType[],
	gain: number,
	instrumentFor: (zone: PresetZone) => BasicInstrument
): BasicPreset {
	const preset = new BasicPreset(bank);
	preset.name = `${from.name.slice(0, 13)} ${technique}`.slice(0, 20);
	preset.program = from.program;
	preset.bankMSB = VARIANT_BANKS[technique];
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
 * real ones): palm-muted and dead notes muffled and short, harmonics filtered
 * down to their fundamental. Variants copy their program's levelled
 * attenuation. Returns the banks each program has, for realism.ts.
 */
function addVariants(
	bank: BasicSoundBank,
	variants: Variants
): Record<number, Partial<Record<Technique, number>>> {
	const melodic = new Map(
		bank.presets
			.filter((preset) => !preset.isGMGSDrum && preset.bankMSB === 0)
			.map((preset) => [preset.program, preset])
	);
	const table: Record<number, Partial<Record<Technique, number>>> = {};
	for (const program of variants.programs) {
		const preset = melodic.get(program);
		if (!preset) continue;
		const keys = Array.from({ length: 128 }, (_, key) => key).filter((key) => plays(preset, key));
		const banks: Partial<Record<Technique, number>> = {};
		for (const technique of ['palmMute', 'dead'] as const) {
			const muting = variants[technique];
			const label = technique === 'dead' ? 'dead' : 'pm';
			const muted = variantPreset(bank, preset, technique, SHAPING, muting.gain, (zone) =>
				mutedInstrument(bank, preset, zone, muting, label)
			);
			checkKeys(muted, keys);
			banks[technique] = VARIANT_BANKS[technique];
		}
		if (!variants.harmonic.plain.includes(program)) {
			const harmonic = variantPreset(
				bank,
				preset,
				'harmonic',
				FILTERING,
				variants.harmonic.gain,
				(zone) => harmonicInstrument(bank, preset, zone, variants.harmonic)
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
			banks.harmonic = VARIANT_BANKS.harmonic;
		}
		table[program] = banks;
	}
	return table;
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
function credits(recipe: Recipe, name: string): string {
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
	return `Tabster's sounds
================

${wrap(`${name} is Tabster's SoundFont. scripts/sounds/build.ts builds it from the sound banks below, following scripts/sounds/tabster.json: their samples are cut shorter, mixed to mono and re-encoded as Ogg Vorbis, and their levels and filter settings are changed.`, 78).join('\n')}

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

/** Puts a built SoundFont where the app serves it, with its credits and licences, and points the app at it. */
async function install(
	recipe: Recipe,
	bytes: Uint8Array,
	variants: Record<number, Partial<Record<Technique, number>>>
): Promise<void> {
	const name = `tabster-${createHash('sha256').update(bytes).digest('hex').slice(0, 8)}.sf3`;
	rmSync(SOUNDS, { recursive: true, force: true });
	mkdirSync(SOUNDS, { recursive: true });
	writeFileSync(path.join(SOUNDS, name), bytes);
	writeFileSync(path.join(SOUNDS, 'CREDITS.txt'), credits(recipe, name));
	for (const id of usedSources(recipe)) {
		const licence = SOURCES[id].licenceFile;
		if (licence) copyFileSync(await sourceFile(id, licence), path.join(SOUNDS, licenceName(id)));
	}
	const source = `// Written by scripts/sounds/build.ts: do not edit.

/** Tabster's SoundFont (static/sounds/). Its name changes with its content, so a stored copy never goes stale. */
export const SOUNDFONT = '/sounds/${name}';

/** The banks holding each program's technique sounds, which realism.ts switches to. */
export const VARIANTS: Readonly<Record<number, Readonly<Partial<Record<'palmMute' | 'dead' | 'harmonic', number>>>>> = ${JSON.stringify(variants)};
`;
	writeFileSync(
		SOUND_SET,
		await format(source, { ...(await resolveConfig(SOUND_SET)), filepath: SOUND_SET })
	);
	console.log(`static/sounds/${name}: ${(bytes.length / 1e6).toFixed(1)} MB`);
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
	const { bank, variants } = await build(recipe);
	const bytes = new Uint8Array(bank.writeSF3({ software: 'Tabster', writeExtendedLimits: false }));
	if (!out) return install(recipe, bytes, variants);
	writeFileSync(out, bytes);
	console.log(`${out}: ${(bytes.length / 1e6).toFixed(1)} MB`);
}
