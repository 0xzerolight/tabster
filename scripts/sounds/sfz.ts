// Reads the sample maps of an SFZ instrument, or a folder of recordings told
// apart by their names, as a SoundFont bank, for build.ts: some sources
// (Karoryfer's, Versilian's) publish no SoundFont. Only what a map
// says of each region is read: its sample (WAV or FLAC), its keys, its turn
// in a round robin, how much louder and sharper it is to play, its loop and
// how its level rises and falls. The recipe says which velocities each map
// answers, unless its regions do: what an SFZ program does with them (key
// switches, filters and crossfades on controllers) has no SoundFont
// counterpart.

import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
	BasicInstrument,
	BasicPreset,
	BasicSample,
	BasicSoundBank,
	SampleTypes,
	type GeneratorType
} from 'spessasynth_core';

/** One of an SFZ source's maps: a file of regions. */
export interface SfzMap {
	/** The file, inside the source. */
	file: string;
	/** The velocities its samples answer; each region's own (`lovel`, `hivel`) when absent. */
	velocities?: [number, number];
	/** Only its regions on these keys (as the file numbers them), from the first to the last. */
	keys?: [number, number];
	/** Only its regions whose sample's path holds this. */
	match?: string;
}

/** How an SFZ source is read. */
export interface Sfz {
	maps: SfzMap[];
	/** The folder inside the source its sample paths start from; the map's own when absent. */
	samples?: string;
	/** Semitones its keys are from its pitch: some sets are mapped an octave up. */
	transpose?: number;
	/** Keeps one key of every so many, from the lowest, played on the keys left out too. */
	every?: number;
	/**
	 * Its samples have no pitch of their own (muted hits): the keys each of
	 * its keys (as the file numbers them) plays, as recorded on every one. A
	 * key not named is left out.
	 */
	unpitched?: Record<string, [number, number]>;
}

/** How a source that is a folder of recordings is read: one file a note, named after it. */
export interface Files {
	/** The folder, inside the source. */
	folder: string;
	/**
	 * What a file of it is named, as a regular expression with named groups:
	 * `note` (C#4, Bb2, or a key's number) and, where the source recorded a note
	 * at several strengths or several times, `layer` and `take`.
	 */
	pattern: string;
	/** Semitones its note names are from its pitch: some sets name middle C C3. */
	transpose?: number;
	/**
	 * The one key all of its files play, and no other: they are not named after
	 * notes (a drum's hits), and the pattern needs no `note`.
	 */
	key?: number;
	/** Only its notes on these keys, from the first to the last: several folders may share an instrument's keys out. */
	keys?: [number, number];
	/**
	 * The strengths taken, softest first, as the pattern's `layer` finds them;
	 * all of them when absent, in the order of their names. A note recorded at
	 * fewer than another shares the velocities out between those it has.
	 */
	layers?: string[];
	/**
	 * Each sample's pitch is measured, and the sample tuned to it: to the
	 * nearest note, which for a file named wrongly is not the one it is named.
	 * For recordings of a steady pitch whose overtones are its multiples: not
	 * a bar's or a bell's.
	 */
	tuned?: boolean;
}

/** A sample to read, and where it plays. */
interface Found {
	file: string;
	low: number;
	high: number;
	centre: number;
	/** Its turn among the takes of its keys and strength. */
	turn: number;
	/** Decibels louder and cents sharper than recorded. */
	volume: number;
	tune: number;
	order: number;
	velocities: [number, number];
	/** Frames left out at its start. */
	offset: number;
	loops: boolean;
	loop?: [number, number];
	/** The opcodes that say how its level rises and falls. */
	envelope: Region;
	/** Its pitch is measured, and corrected to its key's. */
	tuned?: boolean;
}

/** The SoundFont generator for how far a key moves the pitch, in cents, */
const SCALE_TUNING = 56 as GeneratorType;
/** for a sample that goes round its loop while its note is held, */
const SAMPLE_MODES = 54 as GeneratorType;
/** and for how a note's level rises, holds, falls and where it comes to rest. */
const ENVELOPE = {
	ampeg_attack: 34 as GeneratorType,
	ampeg_hold: 35 as GeneratorType,
	ampeg_decay: 36 as GeneratorType
};
const SUSTAIN = 37 as GeneratorType;

/** A region of a map: the opcodes of its headers and its own. */
type Region = Record<string, string>;

/** The regions of an SFZ file, each with what its `<global>`, `<master>` and `<group>` say. */
export function regionsOf(text: string): Region[] {
	const levels = ['global', 'master', 'group', 'region'];
	const open: Region[] = [{}, {}, {}, {}];
	const regions: Region[] = [];
	let level = -1;
	const close = () => {
		if (level === 3) regions.push(Object.assign({}, ...open) as Region);
	};
	const lines = text.split(/\r?\n/).map((line) => line.replace(/\/\/.*$/, ''));
	for (const token of lines.join('\n').split(/(<\w+>)/)) {
		const header = /^<(\w+)>$/.exec(token)?.[1];
		if (header !== undefined) {
			close();
			level = levels.indexOf(header);
			// A header starts over what the ones under it said.
			for (let i = Math.max(level, 0); i < open.length; i++) open[i] = {};
			continue;
		}
		if (level < 0) continue;
		// A value runs to the next opcode or the end of its line (a sample's path may hold spaces).
		for (const [, name, value] of token.matchAll(/(\w+)=(.*?)(?=\s+\w+=|\s*$)/gm)) {
			open[level][name] = value.trim();
		}
	}
	close();
	return regions;
}

/** A sample file's first channel, its sample rate, and its loop if it names one: its first frame and the frame after its last. */
export interface Recording {
	audio: Float32Array;
	sampleRate: number;
	loop?: [number, number];
}

/** A WAV file's first channel and its sample rate: PCM of 16, 24 or 32 bits, or 32-bit float. */
export function readWav(file: string): Recording {
	return parseWav(readFileSync(file), file);
}

/** A WAV or FLAC file. */
export function readRecording(file: string): Recording {
	return /\.flac$/i.test(file) ? readFlac(file) : readWav(file);
}

/** The loop a RIFF `smpl` chunk's body names first, if any. */
function loopOf(chunk: Buffer): [number, number] | undefined {
	if (chunk.length < 60 || chunk.readUInt32LE(28) === 0) return undefined;
	// Its end is the last frame played.
	return [chunk.readUInt32LE(44), chunk.readUInt32LE(48) + 1];
}

/**
 * A FLAC file, decoded by ffmpeg. A loop is read from the RIFF chunks of the
 * WAV file it was made from, which FLAC keeps as application blocks.
 */
function readFlac(file: string): Recording {
	const bytes = readFileSync(file);
	if (bytes.toString('latin1', 0, 4) !== 'fLaC') throw new Error(`${file} is not a FLAC file`);
	let sampleRate = 0;
	let loop: [number, number] | undefined;
	for (let at = 4, last = false; !last && at + 4 <= bytes.length;) {
		last = (bytes[at] & 0x80) !== 0;
		const kind = bytes[at] & 0x7f;
		const size = bytes.readUIntBE(at + 1, 3);
		const body = bytes.subarray(at + 4, at + 4 + size);
		if (kind === 0) sampleRate = (body[10] << 12) | (body[11] << 4) | (body[12] >> 4);
		if (kind === 2 && body.toString('latin1', 0, 8) === 'riffsmpl')
			loop = loopOf(body.subarray(12));
		at += 4 + size;
	}
	const raw = execFileSync(
		'ffmpeg',
		['-v', 'error', '-i', file, '-af', 'pan=mono|c0=c0', '-f', 'f32le', '-'],
		{ maxBuffer: 1 << 30 }
	);
	const audio = new Float32Array(raw.length / 4);
	for (let i = 0; i < audio.length; i++) audio[i] = raw.readFloatLE(4 * i);
	return { audio, sampleRate, loop };
}

/** The same of a WAV file's bytes; `file` names it in errors. */
export function parseWav(bytes: Buffer, file: string): Recording {
	if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE')
		throw new Error(`${file} is not a WAV file`);
	let format: { tag: number; channels: number; sampleRate: number; bits: number } | null = null;
	let found: Recording | null = null;
	let loop: [number, number] | undefined;
	for (let at = 12; at + 8 <= bytes.length;) {
		const id = bytes.toString('latin1', at, at + 4);
		const size = bytes.readUInt32LE(at + 4);
		const body = at + 8;
		if (id === 'fmt ') {
			const tag = bytes.readUInt16LE(body);
			format = {
				// An extensible format says what it holds in its sub-format's first two bytes.
				tag: tag === 0xfffe ? bytes.readUInt16LE(body + 24) : tag,
				channels: bytes.readUInt16LE(body + 2),
				sampleRate: bytes.readUInt32LE(body + 4),
				bits: bytes.readUInt16LE(body + 14)
			};
		} else if (id === 'data') {
			if (!format) throw new Error(`${file} has its samples before its format`);
			const { tag, channels, sampleRate, bits } = format;
			const width = bits / 8;
			const frames = Math.floor(Math.min(size, bytes.length - body) / (width * channels));
			const audio = new Float32Array(frames);
			for (let i = 0; i < frames; i++) {
				const offset = body + i * width * channels;
				if (tag === 3 && bits === 32) audio[i] = bytes.readFloatLE(offset);
				else if (tag === 1 && bits === 16) audio[i] = bytes.readInt16LE(offset) / 0x8000;
				else if (tag === 1 && bits === 24) audio[i] = bytes.readIntLE(offset, 3) / 0x800000;
				else if (tag === 1 && bits === 32) audio[i] = bytes.readInt32LE(offset) / 0x80000000;
				else throw new Error(`${file}: format ${tag} of ${bits} bits is not read`);
			}
			found = { audio, sampleRate };
		} else if (id === 'smpl') {
			loop = loopOf(bytes.subarray(body, body + size));
		}
		at = body + size + (size % 2);
	}
	if (!found) throw new Error(`${file} has no samples`);
	return loop ? { ...found, loop } : found;
}

const NOTES: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** The key a note name stands for (c4 is 60), if it is one. */
function keyOf(name: string): number | undefined {
	const note = /^([a-g])([#b]?)(-?\d)$/i.exec(name);
	if (!note) return undefined;
	const sharp = note[2] === '#' ? 1 : note[2] === 'b' ? -1 : 0;
	return NOTES[note[1].toLowerCase()] + sharp + 12 * (Number(note[3]) + 1);
}

/** A whole number an opcode gives, or the key a note name stands for. */
function whole(region: Region, name: string, fallback?: number): number {
	const value = region[name];
	if (value === undefined && fallback !== undefined) return fallback;
	const key = keyOf(value ?? '');
	if (key !== undefined) return key;
	if (value === undefined || !/^-?\d+$/.test(value))
		throw new Error(`SFZ region of ${region.sample}: ${name}=${value} is not a number`);
	return Number(value);
}

/** A number an opcode gives, or 0. */
function decimal(region: Region, name: string): number {
	const value = Number(region[name] ?? 0);
	if (!Number.isFinite(value))
		throw new Error(`SFZ region of ${region.sample}: ${name}=${region[name]} is not a number`);
	return value;
}

/**
 * An SFZ source as a bank of one preset and one instrument, as build.ts reads
 * a SoundFont source: a zone per region, the takes of a key and strength named
 * in the order they take turns. `root` is the folder the source unpacked to.
 */
export function loadSfz(root: string, sfz: Sfz): BasicSoundBank {
	const found: Found[] = sfz.maps.flatMap((map) => {
		const file = path.join(root, map.file);
		const base = sfz.samples === undefined ? path.dirname(file) : path.join(root, sfz.samples);
		return (
			regionsOf(readFileSync(file, 'utf8'))
				// The sound of a key let go has no SoundFont counterpart.
				.filter((region) => region.trigger !== 'release')
				.map((region, order) => {
					const key = whole(region, 'key', -1);
					const low = whole(region, 'lokey', key);
					return {
						file: path.resolve(base, ...region.sample.split(/[\\/]/)),
						low,
						high: whole(region, 'hikey', key),
						centre: whole(region, 'pitch_keycenter', key < 0 ? low : key),
						turn: whole(region, 'seq_position', 1),
						// Decibels louder and cents sharper than recorded.
						volume: decimal(region, 'volume'),
						tune: Math.round(decimal(region, 'tune')),
						order,
						velocities:
							map.velocities ??
							([whole(region, 'lovel', 0), whole(region, 'hivel', 127)] as [number, number]),
						// Frames left out at its start.
						offset: whole(region, 'offset', 0),
						loops: /^loop_(continuous|sustain)$/.test(region.loop_mode ?? ''),
						loop:
							region.loop_start !== undefined && region.loop_end !== undefined
								? ([whole(region, 'loop_start'), whole(region, 'loop_end') + 1] as [number, number])
								: undefined,
						envelope: region
					};
				})
				.filter((region) => !map.keys || (region.low >= map.keys[0] && region.high <= map.keys[1]))
				.filter((region) => !map.match || region.file.includes(map.match))
		);
	});
	if (found.length === 0) throw new Error(`no SFZ regions in ${sfz.maps[0]?.file}`);
	return bankOf(found, sfz);
}

/**
 * Folders of recordings as a bank, as `loadSfz` makes one: each note's
 * samples play from halfway down to the note below to halfway up to the one
 * above, its strengths share the velocities out evenly, and its takes take
 * turns in the order of their names. `root` is the source's folder.
 */
export function loadFiles(root: string, sets: Files[]): BasicSoundBank {
	const numeric = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true });
	const named = sets.flatMap((files) => {
		const folder = path.join(root, files.folder);
		const pattern = new RegExp(files.pattern);
		const taken = readdirSync(folder)
			.sort(numeric)
			.flatMap((name) => {
				const match = pattern.exec(name);
				if (!match) return [];
				const groups = match.groups ?? {};
				const note =
					files.key ??
					keyOf(groups.note ?? '') ??
					(/^\d+$/.test(groups.note ?? '') ? Number(groups.note) : NaN);
				if (Number.isNaN(note)) throw new Error(`${name}: "${groups.note}" is not a note`);
				const key = note + (files.transpose ?? 0);
				if (files.keys && (key < files.keys[0] || key > files.keys[1])) return [];
				const layer = groups.layer ?? '';
				if (files.layers && !files.layers.includes(layer)) return [];
				// A strength's place among the others: where the recipe puts it, or by its name.
				const strength = `${String(files.layers?.indexOf(layer) ?? 0).padStart(3, '0')} ${layer}`;
				const alone = files.key !== undefined;
				return [{ file: path.join(folder, name), key, strength, tuned: files.tuned, alone }];
			});
		if (taken.length === 0) throw new Error(`no file of ${folder} is named as ${files.pattern}`);
		return taken;
	});
	const keys = [...new Set(named.filter((file) => !file.alone).map((file) => file.key))].sort(
		(a, b) => a - b
	);
	const turns = new Map<string, number>();
	const found = named.map(({ file, key, strength, tuned, alone }, order): Found => {
		const place = keys.indexOf(key);
		const strengths = [
			...new Set(named.filter((other) => other.key === key).map((other) => other.strength))
		].sort(numeric);
		const layer = strengths.indexOf(strength);
		const group = `${key}:${layer}`;
		const turn = (turns.get(group) ?? 0) + 1;
		turns.set(group, turn);
		return {
			file,
			low: alone || place === 0 ? key : Math.floor((keys[place - 1] + key) / 2) + 1,
			high: alone || place === keys.length - 1 ? key : Math.floor((key + keys[place + 1]) / 2),
			centre: key,
			turn,
			volume: 0,
			tune: 0,
			order,
			velocities: [
				Math.floor((128 * layer) / strengths.length),
				Math.floor((128 * (layer + 1)) / strengths.length) - 1
			],
			offset: 0,
			loops: false,
			envelope: {},
			tuned
		};
	});
	return bankOf(found, {});
}

/** The power at each frequency of a stretch of sound whose length is a power of two (a fast Fourier transform). */
export function spectrum(sound: Float64Array): Float64Array {
	const size = sound.length;
	const re = sound.slice();
	const im = new Float64Array(size);
	for (let i = 1, j = 0; i < size; i++) {
		let bit = size >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) [re[i], re[j]] = [re[j], re[i]];
	}
	for (let length = 2; length <= size; length *= 2) {
		const turn = (-2 * Math.PI) / length;
		for (let start = 0; start < size; start += length) {
			for (let k = 0; k < length / 2; k++) {
				const [cos, sin] = [Math.cos(turn * k), Math.sin(turn * k)];
				const [a, b] = [start + k, start + k + length / 2];
				const [x, y] = [re[b] * cos - im[b] * sin, re[b] * sin + im[b] * cos];
				[re[b], im[b]] = [re[a] - x, im[a] - y];
				[re[a], im[a]] = [re[a] + x, im[a] + y];
			}
		}
	}
	return re.subarray(0, size / 2).map((value, i) => value ** 2 + im[i] ** 2);
}

/** How far from its name a recording's pitch is looked for, in cents: two notes and a half. */
const REACH = 250;

/**
 * How many cents a recording is above a note, within `REACH` of it: where
 * the note's first six harmonics are strongest over three seconds from its
 * first, as the middle of their strength around that (the players of a
 * section, the singers of a choir are not at one pitch, and a vibrato goes
 * round one).
 */
function centsOff(audio: Float32Array, sampleRate: number, key: number): number {
	const size = 2 ** 17;
	const from = Math.max(0, Math.min(sampleRate, audio.length - size));
	const length = Math.min(size, audio.length - from);
	const sound = new Float64Array(size);
	for (let i = 0; i < length; i++)
		sound[i] = audio[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / length));
	const power = spectrum(sound);
	const note = (440 * 2 ** ((key - 69) / 12) * size) / sampleRate;
	const strengths: number[] = [];
	for (let cents = -REACH; cents <= REACH; cents += 2) {
		let strength = 0;
		for (let harmonic = 1; harmonic <= 6; harmonic++) {
			const centre = note * harmonic * 2 ** (cents / 1200);
			const width = Math.max(1, Math.floor(centre * (2 ** (8 / 1200) - 1)));
			for (let bin = Math.round(centre) - width; bin <= Math.round(centre) + width; bin++)
				strength += power[bin] ?? 0;
		}
		strengths.push(strength);
	}
	const peak = strengths.indexOf(Math.max(...strengths));
	let [sum, weight] = [0, 0];
	for (let i = Math.max(0, peak - 30); i <= Math.min(strengths.length - 1, peak + 30); i++) {
		sum += (2 * i - REACH) * strengths[i];
		weight += strengths[i];
	}
	return weight > 0 ? sum / weight : 0;
}

/** The samples found as a bank of one preset and one instrument. */
function bankOf(
	found: Found[],
	sfz: Pick<Sfz, 'transpose' | 'every' | 'unpitched'>
): BasicSoundBank {
	const shift = sfz.transpose ?? 0;
	const kept = found.filter((region) => !sfz.unpitched || sfz.unpitched[region.low]);
	const lows = [...new Set(kept.map((region) => region.low))].sort((a, b) => a - b);
	const top = Math.max(...kept.map((region) => region.high));
	const every = sfz.every ?? 1;

	const bank = new BasicSoundBank();
	const instrument = new BasicInstrument();
	instrument.name = 'SFZ';
	// The takes of a key and strength in their turn: build.ts tells them by their names' order.
	kept.sort(
		(a, b) =>
			a.low - b.low || a.velocities[0] - b.velocities[0] || a.turn - b.turn || a.order - b.order
	);
	const turns = new Map<string, number>();
	const read = new Set<string>();
	for (const region of kept) {
		const place = lows.indexOf(region.low);
		if (place % every !== 0) continue;
		const group = `${region.low}:${region.velocities[0]}`;
		// A map may give a sample several turns, to fill a longer round.
		if (read.has(`${group}:${region.file}`)) continue;
		read.add(`${group}:${region.file}`);
		const recording = readRecording(region.file);
		const { sampleRate } = recording;
		const audio = region.offset > 0 ? recording.audio.slice(region.offset) : recording.audio;
		const loop = (region.loop ?? recording.loop)?.map((frame) => frame - region.offset);
		if (region.loops && (!loop || loop[0] < 0 || loop[1] > audio.length || loop[1] <= loop[0]))
			throw new Error(`${region.file} is to loop, and has no loop within it`);
		if (region.volume !== 0) {
			const gain = 10 ** (region.volume / 20);
			for (let i = 0; i < audio.length; i++) audio[i] *= gain;
		}
		let tune = region.tune;
		let root = region.centre + shift;
		if (region.tuned) {
			const off = centsOff(audio, sampleRate, root);
			// A file a note or two from its name is named wrongly.
			const notes = Math.round(off / 100);
			root += notes;
			tune -= Math.round(off - 100 * notes);
		}
		const turn = (turns.get(group) ?? 0) + 1;
		turns.set(group, turn);
		// The keys left out are those up to the next one kept, or to the top.
		const next = lows[place + every];
		const high = every === 1 ? region.high : next === undefined ? top : next - 1;
		const band = sfz.unpitched?.[region.low];
		const keys = band
			? { min: band[0], max: band[1] }
			: { min: region.low + shift, max: high + shift };
		const sample = new BasicSample(
			`${path.parse(region.file).name.slice(0, 36)} #${String(turn).padStart(2, '0')}`,
			sampleRate,
			band ? band[0] : root,
			tune,
			SampleTypes.monoSample,
			region.loops ? loop![0] : 0,
			region.loops ? loop![1] : audio.length - 1
		);
		sample.setAudioData(audio, sampleRate);
		bank.addSamples(sample);
		const zone = instrument.createZone(sample);
		zone.keyRange = keys;
		zone.velRange = { min: region.velocities[0], max: region.velocities[1] };
		// Every key plays it at the pitch it was recorded at.
		if (band) zone.setGenerator(SCALE_TUNING, 0);
		if (region.loops) zone.setGenerator(SAMPLE_MODES, 1);
		for (const [opcode, generator] of Object.entries(ENVELOPE)) {
			const seconds = Number(region.envelope[opcode]);
			if (seconds > 0) zone.setGenerator(generator, Math.round(1200 * Math.log2(seconds)));
		}
		// A share of full level in percent, as the centibels it is under it.
		const sustain = Number(region.envelope.ampeg_sustain ?? 100);
		if (sustain < 100)
			zone.setGenerator(SUSTAIN, Math.min(1000, Math.round(-200 * Math.log10(sustain / 100))));
	}
	bank.addInstruments(instrument);
	const preset = new BasicPreset(bank);
	preset.name = 'SFZ';
	preset.program = 0;
	preset.bankMSB = 0;
	preset.bankLSB = 0;
	preset.createZone(instrument);
	bank.addPresets(preset);
	return bank;
}
